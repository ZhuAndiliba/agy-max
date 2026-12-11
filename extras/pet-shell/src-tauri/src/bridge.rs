//! Thin loopback HTTP/SSE bridge client and parent PID watcher.
//!
//! Zero business logic lives here: this module only discovers `pet-bridge.json`,
//! validates that the endpoint is strictly loopback (`127.0.0.1` / `localhost` / `[::1]`),
//! subscribes to `GET /api/events` SSE frames, forwards shell commands to
//! `POST /api/shell/command` / `POST /api/pet/visibility`, and watches the Sidecar PID
//! so the desktop shell exits cleanly when Antigravity shuts down.

use serde::Deserialize;
use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::{Duration, Instant};

const MAX_HTTP_BODY_BYTES: usize = 1024 * 1024;
const MAX_SSE_LINE_BYTES: usize = 256 * 1024;
const SSE_STALE_TIMEOUT: Duration = Duration::from_secs(90);

/// CLI launch overrides accepted by `agy-pet-shell`.
#[derive(Debug, Default, Clone)]
pub struct LaunchOptions {
    pub bridge_file: Option<PathBuf>,
    pub parent_pid: Option<u32>,
}

impl LaunchOptions {
    pub fn from_args() -> Self {
        Self::parse_from(env::args().skip(1))
    }

    pub fn parse_from<I>(args: I) -> Self
    where
        I: IntoIterator<Item = String>,
    {
        let mut opts = Self::default();
        let mut iter = args.into_iter();
        while let Some(arg) = iter.next() {
            if arg == "--bridge-file" {
                if let Some(val) = iter.next() {
                    if !val.trim().is_empty() {
                        opts.bridge_file = Some(PathBuf::from(val));
                    }
                }
            } else if let Some(val) = arg.strip_prefix("--bridge-file=") {
                if !val.trim().is_empty() {
                    opts.bridge_file = Some(PathBuf::from(val));
                }
            } else if arg == "--parent-pid" {
                if let Some(val) = iter.next() {
                    if let Ok(pid) = val.trim().parse::<u32>() {
                        if pid > 0 {
                            opts.parent_pid = Some(pid);
                        }
                    }
                }
            } else if let Some(val) = arg.strip_prefix("--parent-pid=") {
                if let Ok(pid) = val.trim().parse::<u32>() {
                    if pid > 0 {
                        opts.parent_pid = Some(pid);
                    }
                }
            }
        }
        opts
    }
}

#[derive(Debug, Deserialize)]
struct RawBridgeFile {
    url: Option<String>,
    port: Option<u16>,
    token: String,
    pid: Option<u32>,
    #[serde(rename = "startedAt")]
    _started_at: Option<String>,
}

/// Validated, strictly-loopback bridge connection metadata from `pet-bridge.json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BridgeInfo {
    pub host: String,
    pub port: u16,
    pub url: String,
    pub token: String,
    pub pid: Option<u32>,
}

impl BridgeInfo {
    pub fn socket_addr(&self) -> SocketAddr {
        let ip = if self.host == "::1" {
            IpAddr::V6(Ipv6Addr::LOCALHOST)
        } else {
            IpAddr::V4(Ipv4Addr::LOCALHOST)
        };
        SocketAddr::new(ip, self.port)
    }

    pub fn host_header(&self) -> String {
        if self.host == "::1" {
            format!("[::1]:{}", self.port)
        } else {
            format!("127.0.0.1:{}", self.port)
        }
    }

    /// Builds `<url><route>?token=<percent-encoded-token>` for a WebView window.
    pub fn window_url(&self, route: &str) -> Result<String, String> {
        if !route.starts_with('/') || route.bytes().any(|b| b <= 0x20 || b == 0x7f) {
            return Err(format!("invalid window route: {route:?}"));
        }
        Ok(format!(
            "{}{}?token={}",
            self.url,
            route,
            percent_encode_query(&self.token)
        ))
    }
}

/// Parsed Server-Sent Event frame from `GET /api/events`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SseEvent {
    pub event: String,
    pub data: String,
}

fn resolve_home_dir() -> Option<PathBuf> {
    if cfg!(windows) {
        if let Some(profile) = env::var_os("USERPROFILE") {
            if !profile.is_empty() {
                return Some(PathBuf::from(profile));
            }
        }
        if let (Some(drive), Some(path)) = (env::var_os("HOMEDRIVE"), env::var_os("HOMEPATH")) {
            let mut combined = drive;
            combined.push(path);
            if !combined.is_empty() {
                return Some(PathBuf::from(combined));
            }
        }
    }
    env::var_os("HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

/// Resolves the `pet-bridge.json` path from CLI override, `AGY_PET_BRIDGE_FILE`,
/// or the default `<home>/.gemini/antigravity/plugin_data/agy-max/pet-bridge.json`.
pub fn resolve_bridge_file_path(cli_override: Option<&Path>) -> Result<PathBuf, String> {
    if let Some(path) = cli_override {
        if !path.as_os_str().is_empty() {
            return Ok(path.to_path_buf());
        }
    }
    if let Ok(env_path) = env::var("AGY_PET_BRIDGE_FILE") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    let home = resolve_home_dir()
        .ok_or_else(|| "cannot resolve user home directory for pet-bridge.json".to_string())?;
    Ok(home
        .join(".gemini")
        .join("antigravity")
        .join("plugin_data")
        .join("agy-max")
        .join("pet-bridge.json"))
}

pub fn parse_loopback_url(
    raw_url: Option<&str>,
    port_fallback: Option<u16>,
) -> Result<(String, u16, String), String> {
    if let Some(url) = raw_url.map(str::trim).filter(|s| !s.is_empty()) {
        let rest = url
            .strip_prefix("http://")
            .ok_or_else(|| format!("bridge url must use http:// loopback, got: {url}"))?;
        let authority = rest.trim_end_matches('/');
        if authority.is_empty()
            || authority.contains('/')
            || authority.contains('?')
            || authority.contains('#')
            || authority.contains('@')
            || authority.bytes().any(|b| b <= 0x20 || b == 0x7f)
        {
            return Err(format!("invalid bridge url authority: {url}"));
        }
        if let Some(port_str) = authority.strip_prefix("[::1]:") {
            let port: u16 = port_str
                .parse()
                .map_err(|_| format!("invalid bridge port in url: {url}"))?;
            if port == 0 {
                return Err("bridge port must be non-zero".to_string());
            }
            return Ok(("::1".to_string(), port, format!("http://[::1]:{port}")));
        }
        let (host_raw, port_str) = authority
            .split_once(':')
            .ok_or_else(|| format!("bridge url must include explicit port: {url}"))?;
        let host_lower = host_raw.to_ascii_lowercase();
        if host_lower != "127.0.0.1" && host_lower != "localhost" {
            return Err(format!(
                "refusing non-loopback bridge host: {host_raw}"
            ));
        }
        let port: u16 = port_str
            .parse()
            .map_err(|_| format!("invalid bridge port in url: {url}"))?;
        if port == 0 {
            return Err("bridge port must be non-zero".to_string());
        }
        return Ok((
            "127.0.0.1".to_string(),
            port,
            format!("http://127.0.0.1:{port}"),
        ));
    }

    if let Some(port) = port_fallback {
        if port > 0 {
            return Ok((
                "127.0.0.1".to_string(),
                port,
                format!("http://127.0.0.1:{port}"),
            ));
        }
    }

    Err("pet-bridge.json is missing both valid loopback url and port".to_string())
}

pub fn validate_token(token: &str) -> Result<String, String> {
    if token.is_empty() || token.len() > 512 {
        return Err("bridge token must be 1..=512 characters".to_string());
    }
    if !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("bridge token contains invalid whitespace or control characters".to_string());
    }
    Ok(token.to_string())
}

pub fn load_bridge_info(path: &Path) -> Result<BridgeInfo, String> {
    let raw_text = fs::read_to_string(path)
        .map_err(|e| format!("failed to read bridge file {}: {e}", path.display()))?;
    let parsed: RawBridgeFile = serde_json::from_str(&raw_text)
        .map_err(|e| format!("failed to parse bridge file {}: {e}", path.display()))?;
    let (host, port, url) = parse_loopback_url(parsed.url.as_deref(), parsed.port)?;
    let token = validate_token(&parsed.token)?;
    Ok(BridgeInfo {
        host,
        port,
        url,
        token,
        pid: parsed.pid.filter(|&p| p > 0),
    })
}

/// Waits briefly for `pet-bridge.json` to appear and parse cleanly (handles Sidecar startup races).
pub fn wait_for_bridge_info(
    path: &Path,
    timeout: Duration,
    stop_flag: &AtomicBool,
) -> Result<BridgeInfo, String> {
    let deadline = Instant::now() + timeout;
    loop {
        let last_err = match load_bridge_info(path) {
            Ok(info) => return Ok(info),
            Err(err) => err,
        };
        if stop_flag.load(Ordering::Relaxed) {
            return Err("aborted while waiting for pet-bridge.json".to_string());
        }
        if Instant::now() >= deadline {
            return Err(last_err);
        }
        thread::sleep(Duration::from_millis(200));
    }
}

fn percent_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        let safe = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~');
        if safe {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push(hex_digit(byte >> 4));
            out.push(hex_digit(byte & 0x0f));
        }
    }
    out
}

fn hex_digit(nibble: u8) -> char {
    match nibble {
        0..=9 => (b'0' + nibble) as char,
        10..=15 => (b'A' + (nibble - 10)) as char,
        _ => '0',
    }
}

fn validate_request_path(path: &str) -> Result<(), String> {
    if !path.starts_with('/') || path.bytes().any(|b| b <= 0x20 || b == 0x7f) {
        return Err(format!("invalid HTTP request path: {path:?}"));
    }
    Ok(())
}

struct HttpResponseHead {
    status: u16,
    chunked: bool,
    content_length: Option<usize>,
}

fn read_http_response_head<R: BufRead>(reader: &mut R) -> Result<HttpResponseHead, String> {
    let mut status_line = String::new();
    let bytes = reader
        .read_line(&mut status_line)
        .map_err(|e| format!("failed to read HTTP status line: {e}"))?;
    if bytes == 0 {
        return Err("bridge closed connection before HTTP status line".to_string());
    }
    let mut parts = status_line.split_whitespace();
    let _version = parts
        .next()
        .ok_or_else(|| format!("malformed HTTP status line: {status_line:?}"))?;
    let status: u16 = parts
        .next()
        .and_then(|code| code.parse().ok())
        .ok_or_else(|| format!("invalid HTTP status code in: {status_line:?}"))?;

    let mut chunked = false;
    let mut content_length = None;
    for _ in 0..128 {
        let mut line = String::new();
        let n = reader
            .read_line(&mut line)
            .map_err(|e| format!("failed to read HTTP header: {e}"))?;
        if n == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
        if trimmed.is_empty() {
            return Ok(HttpResponseHead {
                status,
                chunked,
                content_length,
            });
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            let name_lower = name.trim().to_ascii_lowercase();
            let value_trimmed = value.trim();
            if name_lower == "transfer-encoding"
                && value_trimmed.to_ascii_lowercase().contains("chunked")
            {
                chunked = true;
            } else if name_lower == "content-length" {
                if let Ok(len) = value_trimmed.parse::<usize>() {
                    content_length = Some(len);
                }
            }
        }
    }

    Err("HTTP response headers exceeded limit or were unterminated".to_string())
}

/// Streaming HTTP/1.1 `Transfer-Encoding: chunked` decoder over any `BufRead`.
pub struct ChunkedBodyReader<R> {
    inner: R,
    remaining: usize,
    eof: bool,
}

impl<R: BufRead> ChunkedBodyReader<R> {
    pub fn new(inner: R) -> Self {
        Self {
            inner,
            remaining: 0,
            eof: false,
        }
    }

    fn read_next_chunk_size(&mut self) -> io::Result<usize> {
        let mut line = String::new();
        let n = self.inner.read_line(&mut line)?;
        if n == 0 {
            self.eof = true;
            return Ok(0);
        }
        let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
        let size_hex = trimmed.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size_hex, 16).map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("invalid HTTP chunk size: {trimmed:?}"),
            )
        })?;
        if size == 0 {
            // Consume optional trailers through the terminating empty line.
            for _ in 0..32 {
                let mut trailer = String::new();
                let tn = self.inner.read_line(&mut trailer)?;
                if tn == 0 || trailer.trim_end_matches(&['\r', '\n'][..]).is_empty() {
                    break;
                }
            }
            self.eof = true;
        }
        Ok(size)
    }

    fn consume_chunk_crlf(&mut self) -> io::Result<()> {
        let mut crlf = String::new();
        let _ = self.inner.read_line(&mut crlf)?;
        Ok(())
    }
}

impl<R: BufRead> Read for ChunkedBodyReader<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.eof || buf.is_empty() {
            return Ok(0);
        }
        if self.remaining == 0 {
            let size = self.read_next_chunk_size()?;
            if size == 0 {
                return Ok(0);
            }
            self.remaining = size;
        }
        let to_read = buf.len().min(self.remaining);
        let n = self.inner.read(&mut buf[..to_read])?;
        if n == 0 {
            self.eof = true;
            return Ok(0);
        }
        self.remaining -= n;
        if self.remaining == 0 {
            self.consume_chunk_crlf()?;
        }
        Ok(n)
    }
}

fn read_bounded_body<R: BufRead>(
    reader: &mut R,
    head: &HttpResponseHead,
    max_bytes: usize,
) -> Result<String, String> {
    let mut out = Vec::new();
    if head.chunked {
        let chunked = ChunkedBodyReader::new(reader);
        chunked
            .take((max_bytes + 1) as u64)
            .read_to_end(&mut out)
            .map_err(|e| format!("failed to read chunked HTTP body: {e}"))?;
    } else if let Some(len) = head.content_length {
        if len > max_bytes {
            return Err(format!("HTTP body exceeds {max_bytes} bytes"));
        }
        out.resize(len, 0);
        reader
            .read_exact(&mut out)
            .map_err(|e| format!("failed to read HTTP body: {e}"))?;
    } else {
        reader
            .take((max_bytes + 1) as u64)
            .read_to_end(&mut out)
            .map_err(|e| format!("failed to read HTTP body: {e}"))?;
    }
    if out.len() > max_bytes {
        return Err(format!("HTTP body exceeds {max_bytes} bytes"));
    }
    String::from_utf8(out).map_err(|e| format!("HTTP body is not valid UTF-8: {e}"))
}

/// Sends an authenticated JSON POST request to the local loopback bridge.
pub fn post_json(info: &BridgeInfo, path: &str, payload: &Value) -> Result<String, String> {
    validate_request_path(path)?;
    let body = serde_json::to_vec(payload).map_err(|e| format!("JSON encode error: {e}"))?;
    let mut stream = TcpStream::connect_timeout(&info.socket_addr(), Duration::from_secs(2))
        .map_err(|e| format!("bridge connect failed: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        info.host_header(),
        info.token,
        body.len()
    );
    stream
        .write_all(request.as_bytes())
        .and_then(|_| stream.write_all(&body))
        .and_then(|_| stream.flush())
        .map_err(|e| format!("bridge POST write failed: {e}"))?;

    let mut reader = BufReader::new(stream);
    let head = read_http_response_head(&mut reader)?;
    let text = read_bounded_body(&mut reader, &head, MAX_HTTP_BODY_BYTES)?;
    if !(200..300).contains(&head.status) {
        return Err(format!("bridge POST {path} returned HTTP {}: {text}", head.status));
    }
    Ok(text)
}

/// Fetches an authenticated JSON GET endpoint from the local loopback bridge.
pub fn get_json(info: &BridgeInfo, path: &str) -> Result<Value, String> {
    validate_request_path(path)?;
    let mut stream = TcpStream::connect_timeout(&info.socket_addr(), Duration::from_secs(2))
        .map_err(|e| format!("bridge connect failed: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}\r\nAccept: application/json\r\nConnection: close\r\n\r\n",
        info.host_header(),
        info.token
    );
    stream
        .write_all(request.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|e| format!("bridge GET write failed: {e}"))?;

    let mut reader = BufReader::new(stream);
    let head = read_http_response_head(&mut reader)?;
    let text = read_bounded_body(&mut reader, &head, MAX_HTTP_BODY_BYTES)?;
    if !(200..300).contains(&head.status) {
        return Err(format!("bridge GET {path} returned HTTP {}: {text}", head.status));
    }
    serde_json::from_str(&text).map_err(|e| format!("invalid JSON from {path}: {e}"))
}

/// Forwards a shell action to `POST /api/shell/command`.
pub fn send_shell_command(
    info: &BridgeInfo,
    action: &str,
    extra: Option<Value>,
) -> Result<(), String> {
    let mut obj = serde_json::Map::new();
    obj.insert("action".to_string(), Value::String(action.to_string()));
    if let Some(Value::Object(map)) = extra {
        for (k, v) in map {
            obj.insert(k, v);
        }
    }
    post_json(info, "/api/shell/command", &Value::Object(obj)).map(|_| ())
}

/// Syncs 3D pet visibility with `POST /api/pet/visibility`.
pub fn sync_pet_visibility(info: &BridgeInfo, visible: bool) -> Result<(), String> {
    post_json(info, "/api/pet/visibility", &json!({ "visible": visible })).map(|_| ())
}

/// Incremental SSE frame parser following the EventSource line grammar.
#[derive(Debug, Default)]
pub struct SseFrameParser {
    event_name: String,
    data_lines: Vec<String>,
}

impl SseFrameParser {
    pub fn push_line(&mut self, raw_line: &str) -> Option<SseEvent> {
        let line = raw_line.trim_end_matches(&['\r', '\n'][..]);
        if line.is_empty() {
            if self.data_lines.is_empty() {
                self.event_name.clear();
                return None;
            }
            let event = if self.event_name.is_empty() {
                "message".to_string()
            } else {
                std::mem::take(&mut self.event_name)
            };
            let data = std::mem::take(&mut self.data_lines).join("\n");
            return Some(SseEvent { event, data });
        }
        if line.starts_with(':') {
            return None;
        }
        let (field, rest) = match line.split_once(':') {
            Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
            None => (line, ""),
        };
        match field {
            "event" => self.event_name = rest.to_string(),
            "data" => self.data_lines.push(rest.to_string()),
            _ => {}
        }
        None
    }
}

fn read_sse_stream<R: BufRead, F>(
    reader: &mut R,
    stop_flag: &AtomicBool,
    on_event: &F,
) -> Result<(), String>
where
    F: Fn(SseEvent),
{
    let mut parser = SseFrameParser::default();
    let mut last_activity = Instant::now();
    let mut line = String::new();

    while !stop_flag.load(Ordering::Relaxed) {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => return Ok(()),
            Ok(n) => {
                if n > MAX_SSE_LINE_BYTES {
                    return Err("SSE line exceeded safety limit".to_string());
                }
                last_activity = Instant::now();
                if let Some(ev) = parser.push_line(&line) {
                    on_event(ev);
                }
            }
            Err(err)
                if matches!(
                    err.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) =>
            {
                if last_activity.elapsed() >= SSE_STALE_TIMEOUT {
                    return Err("SSE connection timed out without heartbeat".to_string());
                }
            }
            Err(err) => return Err(format!("SSE read error: {err}")),
        }
    }
    Ok(())
}

fn sleep_interruptible(duration: Duration, stop_flag: &AtomicBool) {
    let deadline = Instant::now() + duration;
    while !stop_flag.load(Ordering::Relaxed) && Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        thread::sleep(remaining.min(Duration::from_millis(200)));
    }
}

/// Spawns a background thread subscribed to `GET /api/events` with automatic reconnect
/// and `pet-bridge.json` reload so the shell keeps reacting to `command`, `state`, and
/// `notify` events even while the 3D `pet` window is completely hidden/destroyed.
pub fn spawn_sse_listener<F, G>(
    bridge_path: PathBuf,
    current_info: Arc<RwLock<BridgeInfo>>,
    stop_flag: Arc<AtomicBool>,
    on_event: F,
    on_bridge_updated: G,
) where
    F: Fn(SseEvent) + Send + 'static,
    G: Fn(BridgeInfo) + Send + 'static,
{
    thread::spawn(move || {
        let mut backoff_ms: u64 = 500;

        while !stop_flag.load(Ordering::Relaxed) {
            // Re-read pet-bridge.json in case Sidecar restarted on a new port/token.
            if let Ok(fresh) = load_bridge_info(&bridge_path) {
                let changed = {
                    let mut guard = current_info
                        .write()
                        .unwrap_or_else(|poison| poison.into_inner());
                    if guard.url != fresh.url || guard.token != fresh.token {
                        *guard = fresh.clone();
                        true
                    } else {
                        false
                    }
                };
                if changed {
                    on_bridge_updated(fresh);
                }
            }

            let info = current_info
                .read()
                .unwrap_or_else(|poison| poison.into_inner())
                .clone();

            match connect_and_stream_sse(&info, &stop_flag, &on_event) {
                Ok(()) => {
                    backoff_ms = 500;
                }
                Err(err) => {
                    if !stop_flag.load(Ordering::Relaxed) {
                        eprintln!("[agy-pet-shell] SSE listener reconnecting: {err}");
                    }
                }
            }

            if stop_flag.load(Ordering::Relaxed) {
                break;
            }
            sleep_interruptible(Duration::from_millis(backoff_ms), &stop_flag);
            backoff_ms = (backoff_ms * 2).min(4000);
        }
    });
}

fn connect_and_stream_sse<F>(
    info: &BridgeInfo,
    stop_flag: &AtomicBool,
    on_event: &F,
) -> Result<(), String>
where
    F: Fn(SseEvent),
{
    let mut stream = TcpStream::connect_timeout(&info.socket_addr(), Duration::from_secs(2))
        .map_err(|e| format!("SSE connect failed: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

    let request = format!(
        "GET /api/events?client=shell HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}\r\nX-Pet-Shell: 1\r\nAccept: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n",
        info.host_header(),
        info.token
    );
    stream
        .write_all(request.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|e| format!("SSE handshake write failed: {e}"))?;

    let mut reader = BufReader::new(stream);
    let head = read_http_response_head(&mut reader)?;
    if head.status != 200 {
        return Err(format!("GET /api/events returned HTTP {}", head.status));
    }

    if head.chunked {
        let mut chunked_reader = BufReader::new(ChunkedBodyReader::new(reader));
        read_sse_stream(&mut chunked_reader, stop_flag, on_event)
    } else {
        read_sse_stream(&mut reader, stop_flag, on_event)
    }
}

#[cfg(windows)]
mod pid_check {
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const STILL_ACTIVE: u32 = 259;
    const ERROR_ACCESS_DENIED: u32 = 5;
    const ERROR_ALREADY_EXISTS: u32 = 183;

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(
            desired_access: u32,
            inherit_handle: i32,
            process_id: u32,
        ) -> *mut std::ffi::c_void;
        fn GetExitCodeProcess(process: *mut std::ffi::c_void, exit_code: *mut u32) -> i32;
        fn CloseHandle(object: *mut std::ffi::c_void) -> i32;
        fn GetLastError() -> u32;
        fn CreateMutexW(
            mutex_attributes: *mut std::ffi::c_void,
            initial_owner: i32,
            name: *const u16,
        ) -> *mut std::ffi::c_void;
    }

    pub fn is_pid_alive(pid: u32) -> bool {
        if pid == 0 {
            return false;
        }
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return GetLastError() == ERROR_ACCESS_DENIED;
            }
            let mut exit_code: u32 = 0;
            let ok = GetExitCodeProcess(handle, &mut exit_code);
            CloseHandle(handle);
            ok != 0 && exit_code == STILL_ACTIVE
        }
    }

    pub struct NativeMutexHandle(*mut std::ffi::c_void);

    impl Drop for NativeMutexHandle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CloseHandle(self.0);
                }
                self.0 = std::ptr::null_mut();
            }
        }
    }

    /// Acquires a per-session Windows kernel named mutex so duplicate shell launches exit cleanly
    /// and OS crashes release the lock automatically with zero stale files.
    pub fn try_acquire_mutex() -> Option<NativeMutexHandle> {
        let wide: Vec<u16> = "Local\\AgyMaxPetShellSingleton\0".encode_utf16().collect();
        unsafe {
            let handle = CreateMutexW(std::ptr::null_mut(), 0, wide.as_ptr());
            if handle.is_null() {
                return Some(NativeMutexHandle(std::ptr::null_mut()));
            }
            if GetLastError() == ERROR_ALREADY_EXISTS {
                CloseHandle(handle);
                return None;
            }
            Some(NativeMutexHandle(handle))
        }
    }
}

#[cfg(unix)]
mod pid_check {
    extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }

    pub fn is_pid_alive(pid: u32) -> bool {
        if pid == 0 || pid > i32::MAX as u32 {
            return false;
        }
        let res = unsafe { kill(pid as i32, 0) };
        if res == 0 {
            return true;
        }
        // EPERM (1 on macOS & Linux) means process exists but is owned by another user.
        std::io::Error::last_os_error().raw_os_error() == Some(1)
    }
}

#[cfg(not(any(windows, unix)))]
mod pid_check {
    pub fn is_pid_alive(_pid: u32) -> bool {
        true
    }
}

pub fn is_pid_alive(pid: u32) -> bool {
    pid_check::is_pid_alive(pid)
}

/// Returns `<dataDir>/pet-shell.pid` adjacent to `pet-bridge.json`.
pub fn shell_pid_file_path(bridge_path: &Path) -> PathBuf {
    bridge_path
        .parent()
        .map(|dir| dir.join("pet-shell.pid"))
        .unwrap_or_else(|| PathBuf::from("pet-shell.pid"))
}

pub fn remove_shell_pid_file(bridge_path: &Path) {
    let pid_file = shell_pid_file_path(bridge_path);
    if let Ok(raw) = fs::read_to_string(&pid_file) {
        if raw.trim().parse::<u32>().ok() == Some(std::process::id()) {
            let _ = fs::remove_file(&pid_file);
        }
    }
}

pub struct SingleInstanceGuard {
    pid_file: PathBuf,
    #[cfg(windows)]
    _mutex: pid_check::NativeMutexHandle,
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        if let Ok(raw) = fs::read_to_string(&self.pid_file) {
            if raw.trim().parse::<u32>().ok() == Some(std::process::id()) {
                let _ = fs::remove_file(&self.pid_file);
            }
        }
    }
}

/// Ensures only one desktop pet shell runs per user session and writes `pet-shell.pid`
/// next to `pet-bridge.json` so the Antigravity Sidecar avoids spawning duplicates.
pub fn acquire_single_instance(bridge_path: &Path) -> Option<SingleInstanceGuard> {
    let pid_file = shell_pid_file_path(bridge_path);

    #[cfg(windows)]
    let mutex = pid_check::try_acquire_mutex()?;

    #[cfg(not(windows))]
    {
        if let Ok(raw) = fs::read_to_string(&pid_file) {
            if let Ok(existing_pid) = raw.trim().parse::<u32>() {
                if existing_pid > 0 && existing_pid != std::process::id() && is_pid_alive(existing_pid)
                {
                    return None;
                }
            }
        }
    }

    if let Some(parent) = pid_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(&pid_file, format!("{}\n", std::process::id()));

    Some(SingleInstanceGuard {
        pid_file,
        #[cfg(windows)]
        _mutex: mutex,
    })
}

/// Evaluates whether the Sidecar is still alive or has restarted under a new live PID
/// recorded in `pet-bridge.json`.
pub fn resolve_next_parent_pid<F>(current_pid: u32, bridge_path: &Path, is_alive: F) -> Option<u32>
where
    F: Fn(u32) -> bool,
{
    if let Ok(fresh) = load_bridge_info(bridge_path) {
        if let Some(new_pid) = fresh.pid {
            if new_pid != current_pid && is_alive(new_pid) {
                return Some(new_pid);
            }
        }
    }
    if is_alive(current_pid) {
        return Some(current_pid);
    }
    None
}

/// Watches the parent Antigravity Sidecar PID and seamlessly adopts newly restarted Sidecar
/// PIDs from `pet-bridge.json`. Only exits when no live Sidecar remains after a ~9s grace window.
pub fn spawn_parent_pid_watcher<F>(
    initial_pid: u32,
    bridge_path: PathBuf,
    stop_flag: Arc<AtomicBool>,
    on_parent_exit: F,
) where
    F: FnOnce() + Send + 'static,
{
    thread::spawn(move || {
        let mut watched_pid = initial_pid;
        let mut missed_checks: u8 = 0;
        while !stop_flag.load(Ordering::Relaxed) {
            sleep_interruptible(Duration::from_millis(1500), &stop_flag);
            if stop_flag.load(Ordering::Relaxed) {
                return;
            }
            if let Some(live_pid) =
                resolve_next_parent_pid(watched_pid, &bridge_path, is_pid_alive)
            {
                if live_pid != watched_pid {
                    eprintln!(
                        "[agy-pet-shell] Sidecar restarted: adopting PID {live_pid} (was {watched_pid})"
                    );
                    watched_pid = live_pid;
                }
                missed_checks = 0;
            } else {
                missed_checks = missed_checks.saturating_add(1);
                if missed_checks >= 6 {
                    on_parent_exit();
                    return;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn accepts_loopback_urls_and_rejects_remote_hosts() {
        let (host, port, url) = parse_loopback_url(Some("http://127.0.0.1:51234/"), None).unwrap();
        assert_eq!(host, "127.0.0.1");
        assert_eq!(port, 51234);
        assert_eq!(url, "http://127.0.0.1:51234");

        let (host2, port2, url2) = parse_loopback_url(Some("http://localhost:4123"), None).unwrap();
        assert_eq!(host2, "127.0.0.1");
        assert_eq!(port2, 4123);
        assert_eq!(url2, "http://127.0.0.1:4123");

        assert!(parse_loopback_url(Some("https://127.0.0.1:51234"), None).is_err());
        assert!(parse_loopback_url(Some("http://192.168.1.2:51234"), None).is_err());
        assert!(parse_loopback_url(Some("http://evil.example:51234"), None).is_err());
        assert!(parse_loopback_url(Some("http://user@127.0.0.1:51234"), None).is_err());
        assert!(parse_loopback_url(Some("http://127.0.0.1:0"), None).is_err());
    }

    #[test]
    fn rejects_invalid_tokens_and_encodes_window_url() {
        assert!(validate_token("").is_err());
        assert!(validate_token("abc\r\nX-Injected: 1").is_err());
        assert!(validate_token("abc def").is_err());

        let info = BridgeInfo {
            host: "127.0.0.1".to_string(),
            port: 50000,
            url: "http://127.0.0.1:50000".to_string(),
            token: "abc+123/=".to_string(),
            pid: Some(42),
        };
        assert_eq!(
            info.window_url("/pet").unwrap(),
            "http://127.0.0.1:50000/pet?token=abc%2B123%2F%3D"
        );
    }

    #[test]
    fn decodes_chunked_sse_stream_frames() {
        let chunk1 = "event: notify\ndata: {\"title\":\"Done\"}\n\n";
        let chunk2 = ": heartbeat\nevent: command\ndata: {\"action\":\"open_chat\"}\n\n";
        let wire = format!(
            "{:x}\r\n{}\r\n{:x}\r\n{}\r\n0\r\n\r\n",
            chunk1.len(),
            chunk1,
            chunk2.len(),
            chunk2
        );

        let mut reader = BufReader::new(ChunkedBodyReader::new(BufReader::new(Cursor::new(wire))));
        let stop = AtomicBool::new(false);
        let mut events = Vec::new();
        let mut parser = SseFrameParser::default();
        let mut line = String::new();
        while !stop.load(Ordering::Relaxed) {
            line.clear();
            if reader.read_line(&mut line).unwrap() == 0 {
                break;
            }
            if let Some(ev) = parser.push_line(&line) {
                events.push(ev);
            }
        }
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].event, "notify");
        assert_eq!(events[0].data, "{\"title\":\"Done\"}");
        assert_eq!(events[1].event, "command");
        assert_eq!(events[1].data, "{\"action\":\"open_chat\"}");
    }

    #[test]
    fn parses_cli_flags() {
        let opts = LaunchOptions::parse_from(vec![
            "--bridge-file".to_string(),
            "/tmp/pet-bridge.json".to_string(),
            "--parent-pid=9876".to_string(),
        ]);
        assert_eq!(opts.bridge_file, Some(PathBuf::from("/tmp/pet-bridge.json")));
        assert_eq!(opts.parent_pid, Some(9876));
    }

    #[test]
    fn adopts_restarted_sidecar_pid_from_bridge_file() {
        let dir = env::temp_dir().join(format!("agy-pet-shell-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let bridge_file = dir.join("pet-bridge.json");
        assert_eq!(shell_pid_file_path(&bridge_file), dir.join("pet-shell.pid"));

        fs::write(
            &bridge_file,
            r#"{"url":"http://127.0.0.1:45123","port":45123,"token":"tok123","pid":22222}"#,
        )
        .unwrap();

        // Old PID 11111 died, new Sidecar PID 22222 is alive -> adopts 22222
        let adopted = resolve_next_parent_pid(11111, &bridge_file, |pid| pid == 22222);
        assert_eq!(adopted, Some(22222));

        // Current PID 22222 is alive -> stays on 22222
        let same = resolve_next_parent_pid(22222, &bridge_file, |pid| pid == 22222);
        assert_eq!(same, Some(22222));

        // Both dead -> returns None so grace counter advances
        let dead = resolve_next_parent_pid(22222, &bridge_file, |_| false);
        assert_eq!(dead, None);

        let _ = fs::remove_dir_all(&dir);
    }
}
