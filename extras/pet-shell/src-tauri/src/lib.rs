//! Thin cross-platform (Windows + macOS) Tauri v2 desktop window host for `agy-max` pet-bot.
//!
//! Responsibilities:
//! 1. Discover `<home>/.gemini/antigravity/plugin_data/agy-max/pet-bridge.json` (or CLI/env override).
//! 2. Manage three decoupled native windows:
//!    - `pet`: transparent, frameless, click-through overlay (`set_pet_passthrough`), destroyed when
//!      hidden so WebView GPU usage drops to 0% and cleanly recreated on show.
//!    - `chat`: standalone resizable dialog (~420x620) toggled via tray, `CmdOrCtrl+Shift+B`, or SSE.
//!    - `notify`: transparent, frameless, non-focus-stealing overlay pinned to the bottom-right
//!      work area on both Windows and macOS; auto-shown on SSE `notify` even when `pet` is hidden.
//! 3. Host the system tray / menu bar icon, global shortcut, SSE event sync, and parent PID watcher.

pub mod bridge;
pub mod macos_panel;

use crate::bridge::{BridgeInfo, LaunchOptions, SseEvent};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread;
use std::time::Duration;
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{
    AppHandle, Manager, PhysicalPosition, Position, RunEvent, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

const PET_WINDOW_LABEL: &str = "pet";
const CHAT_WINDOW_LABEL: &str = "chat";
const NOTIFY_WINDOW_LABEL: &str = "notify";

const TRAY_ID: &str = "agy-pet-tray";
const MENU_TOGGLE_PET: &str = "toggle_pet";
const MENU_OPEN_CHAT: &str = "open_chat";
const MENU_TOGGLE_MUTE: &str = "toggle_mute";
const MENU_QUIT: &str = "quit";

const PET_WIDTH: f64 = 260.0;
const PET_HEIGHT: f64 = 300.0;
const CHAT_WIDTH: f64 = 420.0;
const CHAT_HEIGHT: f64 = 620.0;
const NOTIFY_WIDTH: f64 = 380.0;
const NOTIFY_HEIGHT: f64 = 340.0;

const GLOBAL_CHAT_SHORTCUT: &str = "CmdOrCtrl+Shift+B";

pub struct ShellState {
    pub bridge_path: PathBuf,
    pub bridge: Arc<RwLock<BridgeInfo>>,
    pub stop_flag: Arc<AtomicBool>,
    pub shutting_down: Arc<AtomicBool>,
    pub pet_visible: Arc<AtomicBool>,
    pub pet_passthrough: Arc<AtomicBool>,
    pub pet_watcher_running: Arc<AtomicBool>,
    pub notifications_muted: AtomicBool,
    pub saved_pet_pos: Mutex<Option<(i32, i32)>>,
    pub mute_menu_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

impl ShellState {
    fn current_bridge(&self) -> BridgeInfo {
        self.bridge
            .read()
            .unwrap_or_else(|poison| poison.into_inner())
            .clone()
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellStatus {
    pub pet_visible: bool,
    pub chat_visible: bool,
    pub notify_visible: bool,
    pub notifications_muted: bool,
    pub bridge_url: String,
    pub platform: &'static str,
}

fn current_platform() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "linux"
    }
}

/// Generates a crisp 32x32 RGBA tray/menu-bar icon in memory so the shell builds cleanly
/// without shipping binary icon assets inside the repository.
fn build_tray_icon() -> Image<'static> {
    const SIZE: usize = 32;
    let mut rgba = vec![0u8; SIZE * SIZE * 4];

    for y in 0..SIZE {
        for x in 0..SIZE {
            let fx = x as f32 + 0.5;
            let fy = y as f32 + 0.5;
            let dx = fx - 16.0;
            let dy = fy - 17.0;
            let dist = (dx * dx + dy * dy).sqrt();

            // Cute fox-ear triangles on top of the circular companion badge.
            let left_ear = fy >= 4.0 && fy <= 13.0 && fx >= 6.0 + (fy - 4.0) * 0.25 && fx <= 13.5 - (13.0 - fy) * 0.45;
            let right_ear = fy >= 4.0 && fy <= 13.0 && fx <= 26.0 - (fy - 4.0) * 0.25 && fx >= 18.5 + (13.0 - fy) * 0.45;
            let head = dist <= 10.5;

            let idx = (y * SIZE + x) * 4;
            if head || left_ear || right_ear {
                // Soft indigo-to-violet gradient fill.
                let t = ((fy - 4.0) / 24.0).clamp(0.0, 1.0);
                let mut r = (108.0 + t * 34.0) as u8;
                let mut g = (92.0 + (1.0 - t) * 46.0) as u8;
                let mut b = (242.0 - t * 18.0) as u8;
                let a = 255u8;

                // Bright cyan eyes.
                let left_eye = ((fx - 12.2).powi(2) + (fy - 16.8).powi(2)).sqrt() <= 1.85;
                let right_eye = ((fx - 19.8).powi(2) + (fy - 16.8).powi(2)).sqrt() <= 1.85;
                // Tiny glowing forehead crystal.
                let crystal = (fx - 16.0).abs() + (fy - 11.8).abs() <= 2.0;
                if left_eye || right_eye || crystal {
                    r = 125;
                    g = 249;
                    b = 255;
                }

                rgba[idx] = r;
                rgba[idx + 1] = g;
                rgba[idx + 2] = b;
                rgba[idx + 3] = a;
            }
        }
    }

    Image::new_owned(rgba, SIZE as u32, SIZE as u32)
}

fn parse_window_url(info: &BridgeInfo, route: &str) -> Result<Url, String> {
    let raw = info.window_url(route)?;
    Url::parse(&raw).map_err(|e| format!("failed to parse window url {route}: {e}"))
}

fn compute_bottom_right_position(
    app: &AppHandle,
    width_logical: f64,
    height_logical: f64,
    right_margin: f64,
    bottom_margin: f64,
) -> Option<PhysicalPosition<i32>> {
    let monitor = app.primary_monitor().ok().flatten()?;
    let work_area = monitor.work_area();
    let scale = monitor.scale_factor();

    let width_phys = (width_logical * scale).round() as i32;
    let height_phys = (height_logical * scale).round() as i32;
    let margin_x = (right_margin * scale).round() as i32;
    let margin_y = (bottom_margin * scale).round() as i32;

    let max_x = work_area.position.x + work_area.size.width as i32 - width_phys - margin_x;
    let max_y = work_area.position.y + work_area.size.height as i32 - height_phys - margin_y;

    Some(PhysicalPosition::new(
        max_x.max(work_area.position.x),
        max_y.max(work_area.position.y),
    ))
}

fn compute_chat_position(app: &AppHandle) -> Option<PhysicalPosition<i32>> {
    let monitor = app.primary_monitor().ok().flatten()?;
    let work_area = monitor.work_area();
    let scale = monitor.scale_factor();
    let chat_w = (CHAT_WIDTH * scale).round() as i32;
    let chat_h = (CHAT_HEIGHT * scale).round() as i32;
    let gap = (16.0 * scale).round() as i32;

    let pet_pos = app
        .get_webview_window(PET_WINDOW_LABEL)
        .and_then(|win| win.outer_position().ok())
        .map(|p| (p.x, p.y));

    if let Some((px, py)) = pet_pos {
        let min_x = work_area.position.x + gap;
        let min_y = work_area.position.y + gap;
        let max_x = work_area.position.x + work_area.size.width as i32 - chat_w - gap;
        let max_y = work_area.position.y + work_area.size.height as i32 - chat_h - gap;

        let candidate_x = if px - chat_w - gap >= min_x {
            px - chat_w - gap
        } else {
            (px + (PET_WIDTH * scale).round() as i32 + gap).min(max_x)
        };
        let candidate_y = py.clamp(min_y, max_y.max(min_y));
        return Some(PhysicalPosition::new(
            candidate_x.clamp(min_x, max_x.max(min_x)),
            candidate_y,
        ));
    }

    None
}

fn position_notify_window(app: &AppHandle, window: &WebviewWindow) {
    if let Some(pos) = compute_bottom_right_position(app, NOTIFY_WIDTH, NOTIFY_HEIGHT, 16.0, 16.0)
    {
        let _ = window.set_position(Position::Physical(pos));
    }
}

pub fn show_pet_window(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<ShellState>();
    state.pet_visible.store(true, Ordering::SeqCst);
    state.pet_passthrough.store(false, Ordering::SeqCst);

    if let Some(win) = app.get_webview_window(PET_WINDOW_LABEL) {
        let _ = win.set_ignore_cursor_events(false);
        let _ = macos_panel::configure_floating_panel(&win, true);
        macos_panel::order_front_without_activating(&win)?;
        return Ok(());
    }

    let info = state.current_bridge();
    let url = parse_window_url(&info, "/pet")?;

    let win = WebviewWindowBuilder::new(app, PET_WINDOW_LABEL, WebviewUrl::External(url))
        .title("Antigravity Pet")
        .inner_size(PET_WIDTH, PET_HEIGHT)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|e| format!("failed to build pet window: {e}"))?;

    let saved = state
        .saved_pet_pos
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .to_owned();
    if let Some((x, y)) = saved {
        let _ = win.set_position(Position::Physical(PhysicalPosition::new(x, y)));
    } else if let Some(pos) =
        compute_bottom_right_position(app, PET_WIDTH, PET_HEIGHT, 24.0, 24.0)
    {
        let _ = win.set_position(Position::Physical(pos));
    }

    let _ = macos_panel::configure_floating_panel(&win, true);
    macos_panel::order_front_without_activating(&win)?;
    Ok(())
}

/// Destroys the `pet` WebView completely when hidden so GPU usage drops to 0%.
/// Its last position is saved so `show_pet_window` recreates it in the exact same spot.
pub fn hide_pet_window(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<ShellState>();
    state.pet_visible.store(false, Ordering::SeqCst);
    state.pet_passthrough.store(false, Ordering::SeqCst);

    if let Some(win) = app.get_webview_window(PET_WINDOW_LABEL) {
        if let Ok(pos) = win.outer_position() {
            let mut guard = state
                .saved_pet_pos
                .lock()
                .unwrap_or_else(|poison| poison.into_inner());
            *guard = Some((pos.x, pos.y));
        }
        let _ = win.hide();
        let _ = win.destroy();
    }

    Ok(())
}

pub fn toggle_pet_window(app: &AppHandle, sync_bridge: bool) -> Result<bool, String> {
    let state = app.state::<ShellState>();
    let currently_visible = state.pet_visible.load(Ordering::SeqCst)
        && app.get_webview_window(PET_WINDOW_LABEL).is_some();

    let next_visible = !currently_visible;
    if next_visible {
        show_pet_window(app)?;
    } else {
        hide_pet_window(app)?;
    }

    if sync_bridge {
        let info = state.current_bridge();
        thread::spawn(move || {
            let _ = bridge::sync_pet_visibility(&info, next_visible);
        });
    }

    Ok(next_visible)
}

pub fn open_chat_window(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(CHAT_WINDOW_LABEL) {
        return macos_panel::focus_chat_window(&win);
    }

    let state = app.state::<ShellState>();
    let info = state.current_bridge();
    let url = parse_window_url(&info, "/chat")?;

    let win = WebviewWindowBuilder::new(app, CHAT_WINDOW_LABEL, WebviewUrl::External(url))
        .title("Antigravity Pet")
        .inner_size(CHAT_WIDTH, CHAT_HEIGHT)
        .min_inner_size(360.0, 460.0)
        .resizable(true)
        .decorations(true)
        .transparent(false)
        .always_on_top(false)
        .skip_taskbar(false)
        .focused(true)
        .visible(false)
        .build()
        .map_err(|e| format!("failed to build chat window: {e}"))?;

    if let Some(pos) = compute_chat_position(app) {
        let _ = win.set_position(Position::Physical(pos));
    } else {
        let _ = win.center();
    }

    macos_panel::focus_chat_window(&win)
}

pub fn hide_chat_window(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(CHAT_WINDOW_LABEL) {
        let _ = win.hide();
    }
    Ok(())
}

pub fn toggle_chat_window(app: &AppHandle) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window(CHAT_WINDOW_LABEL) {
        if win.is_visible().unwrap_or(false) {
            hide_chat_window(app)?;
            return Ok(false);
        }
    }
    open_chat_window(app)?;
    Ok(true)
}

fn ensure_notify_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(win) = app.get_webview_window(NOTIFY_WINDOW_LABEL) {
        return Ok(win);
    }

    let state = app.state::<ShellState>();
    let info = state.current_bridge();
    let url = parse_window_url(&info, "/notify")?;

    let win = WebviewWindowBuilder::new(app, NOTIFY_WINDOW_LABEL, WebviewUrl::External(url))
        .title("Antigravity Pet Notifications")
        .inner_size(NOTIFY_WIDTH, NOTIFY_HEIGHT)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|e| format!("failed to build notify window: {e}"))?;

    position_notify_window(app, &win);
    let _ = macos_panel::configure_floating_panel(&win, true);
    Ok(win)
}

pub fn show_notify_window(app: &AppHandle) -> Result<(), String> {
    let win = ensure_notify_window(app)?;
    position_notify_window(app, &win);
    let _ = macos_panel::configure_floating_panel(&win, true);
    macos_panel::order_front_without_activating(&win)
}

pub fn hide_notify_window(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(NOTIFY_WINDOW_LABEL) {
        let _ = win.hide();
    }
    Ok(())
}

fn set_notifications_muted(app: &AppHandle, muted: bool, sync_bridge: bool) {
    let state = app.state::<ShellState>();
    state.notifications_muted.store(muted, Ordering::SeqCst);

    if let Some(item) = state
        .mute_menu_item
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .as_ref()
    {
        let label = if muted {
            "取消静音通知"
        } else {
            "静音通知"
        };
        let _ = item.set_text(label);
    }

    if muted {
        let _ = hide_notify_window(app);
    }

    if sync_bridge {
        let info = state.current_bridge();
        thread::spawn(move || {
            let _ = bridge::send_shell_command(
                &info,
                "toggle_notify_mute",
                Some(json!({ "muted": muted })),
            );
        });
    }
}

fn toggle_notifications_muted(app: &AppHandle, sync_bridge: bool) -> bool {
    let state = app.state::<ShellState>();
    let next = !state.notifications_muted.load(Ordering::SeqCst);
    set_notifications_muted(app, next, sync_bridge);
    next
}

fn reload_open_windows(app: &AppHandle, info: &BridgeInfo) {
    for (label, route) in [
        (PET_WINDOW_LABEL, "/pet"),
        (CHAT_WINDOW_LABEL, "/chat"),
        (NOTIFY_WINDOW_LABEL, "/notify"),
    ] {
        if let Some(win) = app.get_webview_window(label) {
            if let Ok(url) = parse_window_url(info, route) {
                let _ = win.navigate(url);
            }
        }
    }
}

fn request_app_exit(app: &AppHandle) {
    let state = app.state::<ShellState>();
    state.stop_flag.store(true, Ordering::SeqCst);
    state.shutting_down.store(true, Ordering::SeqCst);
    bridge::remove_shell_pid_file(&state.bridge_path);
    app.exit(0);
}

fn handle_sse_event(app: &AppHandle, ev: SseEvent) {
    match ev.event.as_str() {
        "notify" => {
            let muted = app
                .state::<ShellState>()
                .notifications_muted
                .load(Ordering::SeqCst);
            if !muted {
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    let _ = show_notify_window(&handle);
                });
            }
        }
        "state" => {
            if let Ok(val) = serde_json::from_str::<Value>(&ev.data) {
                if let Some(visible) = val.pointer("/pet/visible").and_then(Value::as_bool) {
                    let current = app
                        .state::<ShellState>()
                        .pet_visible
                        .load(Ordering::SeqCst);
                    if visible != current {
                        let handle = app.clone();
                        let _ = app.run_on_main_thread(move || {
                            if visible {
                                let _ = show_pet_window(&handle);
                            } else {
                                let _ = hide_pet_window(&handle);
                            }
                        });
                    }
                }
                if let Some(mode) = val
                    .pointer("/pet/settings/petNotifyMode")
                    .and_then(Value::as_str)
                {
                    let muted = matches!(mode, "off" | "mute" | "none");
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        set_notifications_muted(&handle, muted, false);
                    });
                }
            }
        }
        "command" => {
            if let Ok(val) = serde_json::from_str::<Value>(&ev.data) {
                let action = val
                    .get("action")
                    .or_else(|| val.get("command"))
                    .or_else(|| val.get("type"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let payload_muted = val
                    .get("muted")
                    .or_else(|| val.get("paused"))
                    .and_then(Value::as_bool);
                let payload_remaining = val.get("remaining").and_then(Value::as_u64);
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || match action.as_str() {
                    "show_pet" => {
                        let _ = show_pet_window(&handle);
                    }
                    "hide_pet" => {
                        let _ = hide_pet_window(&handle);
                    }
                    "toggle_pet" => {
                        let _ = toggle_pet_window(&handle, false);
                    }
                    "open_chat" | "show_chat" => {
                        let _ = open_chat_window(&handle);
                    }
                    "hide_chat" | "close_chat" => {
                        let _ = hide_chat_window(&handle);
                    }
                    "toggle_chat" => {
                        let _ = toggle_chat_window(&handle);
                    }
                    "show_notify" => {
                        let _ = show_notify_window(&handle);
                    }
                    "hide_notify" => {
                        let _ = hide_notify_window(&handle);
                    }
                    "dismiss_notify" => {
                        if payload_remaining == Some(0) {
                            let _ = hide_notify_window(&handle);
                        }
                    }
                    "pause_notify" | "mute_notify" | "mute_notifications" => {
                        set_notifications_muted(&handle, true, false);
                    }
                    "resume_notify" | "unmute_notify" | "unmute_notifications" => {
                        set_notifications_muted(&handle, false, false);
                    }
                    "toggle_notify_mute" | "toggle_mute" => {
                        if let Some(m) = payload_muted {
                            set_notifications_muted(&handle, m, false);
                        } else {
                            toggle_notifications_muted(&handle, false);
                        }
                    }
                    "set_mute" => {
                        if let Some(m) = payload_muted {
                            set_notifications_muted(&handle, m, false);
                        }
                    }
                    "activate_antigravity" | "focus_antigravity" | "activate_app" => {
                        let _ = macos_panel::activate_antigravity_app();
                    }
                    "quit" | "exit" => {
                        request_app_exit(&handle);
                    }
                    _ => {}
                });
            }
        }
        _ => {}
    }
}

struct AtomicFlagGuard(Arc<AtomicBool>);

impl Drop for AtomicFlagGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Checks whether a physical desktop cursor position lies inside the 3D pet's
/// interactive silhouette (central mascot ellipse or upper speech-bubble strip).
fn is_cursor_in_pet_interactive_region(
    cursor_x: f64,
    cursor_y: f64,
    win_x: i32,
    win_y: i32,
    win_w: u32,
    win_h: u32,
) -> bool {
    if win_w == 0 || win_h == 0 {
        return false;
    }
    let nx = (cursor_x - win_x as f64) / (win_w as f64);
    let ny = (cursor_y - win_y as f64) / (win_h as f64);
    if !(0.0..=1.0).contains(&nx) || !(0.0..=1.0).contains(&ny) {
        return false;
    }
    let dx = (nx - 0.50) / 0.34;
    let dy = (ny - 0.55) / 0.36;
    if dx * dx + dy * dy <= 1.0 {
        return true;
    }
    (0.12..=0.88).contains(&nx) && (0.06..=0.24).contains(&ny)
}

/// Runs a lightweight ~50ms cursor poll ONLY while `pet` exists and `pet_passthrough == true`,
/// so transparent pixels pass clicks through without permanently locking the pet out of mouse
/// input. Exits immediately when `pet_passthrough` flips `false` or when `pet` is destroyed
/// (keeping hidden mode strictly 0-CPU and 0-GPU).
fn spawn_pet_passthrough_watcher(app: &AppHandle) {
    let state = app.state::<ShellState>();
    if state
        .pet_watcher_running
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    let app_handle = app.clone();
    let stop_flag = Arc::clone(&state.stop_flag);
    let pet_visible = Arc::clone(&state.pet_visible);
    let pet_passthrough = Arc::clone(&state.pet_passthrough);
    let watcher_flag = Arc::clone(&state.pet_watcher_running);

    thread::spawn(move || {
        let _guard = AtomicFlagGuard(watcher_flag);
        let mut initial_cursor: Option<(i32, i32)> = app_handle
            .cursor_position()
            .ok()
            .map(|p| (p.x.round() as i32, p.y.round() as i32));

        while !stop_flag.load(Ordering::Relaxed)
            && pet_visible.load(Ordering::SeqCst)
            && pet_passthrough.load(Ordering::SeqCst)
        {
            let Some(win) = app_handle.get_webview_window(PET_WINDOW_LABEL) else {
                break;
            };

            if let (Ok(cursor), Ok(pos), Ok(size)) = (
                app_handle.cursor_position(),
                win.outer_position(),
                win.outer_size(),
            ) {
                let in_region = is_cursor_in_pet_interactive_region(
                    cursor.x,
                    cursor.y,
                    pos.x,
                    pos.y,
                    size.width,
                    size.height,
                );
                if !in_region {
                    // Cursor left the interactive area; any future entry should wake immediately.
                    initial_cursor = None;
                } else {
                    let moved = initial_cursor.map_or(true, |(ix, iy)| {
                        (cursor.x.round() as i32 - ix).abs()
                            + (cursor.y.round() as i32 - iy).abs()
                            >= 3
                    });
                    if moved {
                        pet_passthrough.store(false, Ordering::SeqCst);
                        let handle = app_handle.clone();
                        let _ = app_handle.run_on_main_thread(move || {
                            if let Some(pet_win) = handle.get_webview_window(PET_WINDOW_LABEL) {
                                let _ = pet_win.set_ignore_cursor_events(false);
                            }
                        });
                        break;
                    }
                }
            }

            thread::sleep(Duration::from_millis(50));
        }
    });
}

#[tauri::command]
fn set_pet_passthrough(app: AppHandle, passthrough: bool) -> Result<(), String> {
    let state = app.state::<ShellState>();
    state.pet_passthrough.store(passthrough, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window(PET_WINDOW_LABEL) {
        win.set_ignore_cursor_events(passthrough)
            .map_err(|e| format!("failed to set pet passthrough: {e}"))?;
        if passthrough {
            spawn_pet_passthrough_watcher(&app);
        }
    }
    Ok(())
}

#[tauri::command]
fn set_notify_passthrough(app: AppHandle, passthrough: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(NOTIFY_WINDOW_LABEL) {
        win.set_ignore_cursor_events(passthrough)
            .map_err(|e| format!("failed to set notify passthrough: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn show_pet(app: AppHandle) -> Result<(), String> {
    show_pet_window(&app)
}

#[tauri::command]
fn hide_pet(app: AppHandle) -> Result<(), String> {
    hide_pet_window(&app)
}

#[tauri::command]
fn toggle_pet(app: AppHandle) -> Result<bool, String> {
    toggle_pet_window(&app, true)
}

#[tauri::command]
fn open_chat(app: AppHandle) -> Result<(), String> {
    open_chat_window(&app)
}

#[tauri::command]
fn toggle_chat(app: AppHandle) -> Result<bool, String> {
    toggle_chat_window(&app)
}

#[tauri::command]
fn show_notify(app: AppHandle) -> Result<(), String> {
    show_notify_window(&app)
}

#[tauri::command]
fn hide_notify(app: AppHandle) -> Result<(), String> {
    hide_notify_window(&app)
}

#[tauri::command]
fn activate_antigravity_app() -> Result<bool, String> {
    macos_panel::activate_antigravity_app()
}

#[tauri::command]
fn get_shell_state(app: AppHandle) -> Result<ShellStatus, String> {
    let state = app.state::<ShellState>();
    let info = state.current_bridge();
    let chat_visible = app
        .get_webview_window(CHAT_WINDOW_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let notify_visible = app
        .get_webview_window(NOTIFY_WINDOW_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);

    Ok(ShellStatus {
        pet_visible: state.pet_visible.load(Ordering::SeqCst)
            && app.get_webview_window(PET_WINDOW_LABEL).is_some(),
        chat_visible,
        notify_visible,
        notifications_muted: state.notifications_muted.load(Ordering::SeqCst),
        bridge_url: info.url,
        platform: current_platform(),
    })
}

fn setup_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let toggle_pet_item =
        MenuItem::with_id(app, MENU_TOGGLE_PET, "显示/隐藏 3D 宠物", true, None::<&str>)?;
    let open_chat_item =
        MenuItem::with_id(app, MENU_OPEN_CHAT, "打开独立对话框", true, None::<&str>)?;
    let toggle_mute_item =
        MenuItem::with_id(app, MENU_TOGGLE_MUTE, "静音通知", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "退出", true, None::<&str>)?;

    {
        let state = app.state::<ShellState>();
        let mut guard = state
            .mute_menu_item
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        *guard = Some(toggle_mute_item.clone());
    }

    let menu = MenuBuilder::new(app)
        .items(&[&toggle_pet_item, &open_chat_item, &toggle_mute_item])
        .separator()
        .items(&[&quit_item])
        .build()?;

    let _tray = TrayIconBuilder::with_id(TRAY_ID)
        .icon(build_tray_icon())
        .tooltip("Antigravity Pet")
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app_handle, event| match event.id().as_ref() {
            MENU_TOGGLE_PET => {
                let _ = toggle_pet_window(app_handle, true);
            }
            MENU_OPEN_CHAT => {
                let _ = open_chat_window(app_handle);
            }
            MENU_TOGGLE_MUTE => {
                toggle_notifications_muted(app_handle, true);
            }
            MENU_QUIT => {
                request_app_exit(app_handle);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            #[cfg(not(target_os = "macos"))]
            {
                use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    let _ = toggle_chat_window(tray.app_handle());
                }
            }
            #[cfg(target_os = "macos")]
            let _ = (tray, event);
        })
        .build(app)?;

    Ok(())
}

#[cfg(desktop)]
fn setup_global_shortcut(app: &tauri::App) {
    use tauri_plugin_global_shortcut::ShortcutState;

    let plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_shortcuts([GLOBAL_CHAT_SHORTCUT])
        .map(|builder| {
            builder
                .with_handler(|app_handle, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        let handle = app_handle.clone();
                        let _ = app_handle.run_on_main_thread(move || {
                            let _ = toggle_chat_window(&handle);
                        });
                    }
                })
                .build()
        });

    match plugin {
        Ok(p) => {
            if let Err(err) = app.handle().plugin(p) {
                eprintln!("[agy-pet-shell] global shortcut plugin registration skipped: {err}");
            }
        }
        Err(err) => {
            eprintln!(
                "[agy-pet-shell] failed to bind shortcut {GLOBAL_CHAT_SHORTCUT}: {err}"
            );
        }
    }
}

pub fn run() {
    let launch_opts = LaunchOptions::from_args();
    let bridge_path = match bridge::resolve_bridge_file_path(launch_opts.bridge_file.as_deref()) {
        Ok(p) => p,
        Err(err) => {
            eprintln!("[agy-pet-shell] {err}");
            return;
        }
    };

    let _single_instance_guard = match bridge::acquire_single_instance(&bridge_path) {
        Some(guard) => guard,
        None => {
            eprintln!("[agy-pet-shell] another instance is already running; exiting.");
            return;
        }
    };

    let stop_flag = Arc::new(AtomicBool::new(false));
    let initial_bridge =
        match bridge::wait_for_bridge_info(&bridge_path, Duration::from_secs(15), &stop_flag) {
            Ok(info) => info,
            Err(err) => {
                eprintln!("[agy-pet-shell] bridge discovery failed: {err}");
                return;
            }
        };

    let parent_pid = launch_opts.parent_pid.or(initial_bridge.pid);

    // Best-effort initial state sync before building windows.
    let mut initial_pet_visible = true;
    let mut initial_muted = false;
    if let Ok(state_json) = bridge::get_json(&initial_bridge, "/api/state") {
        if let Some(vis) = state_json.pointer("/pet/visible").and_then(Value::as_bool) {
            initial_pet_visible = vis;
        }
        if let Some(mode) = state_json
            .pointer("/pet/settings/petNotifyMode")
            .and_then(Value::as_str)
        {
            initial_muted = matches!(mode, "off" | "mute" | "none");
        }
    }

    let bridge_arc = Arc::new(RwLock::new(initial_bridge));
    let shutting_down = Arc::new(AtomicBool::new(false));

    let shell_state = ShellState {
        bridge_path: bridge_path.clone(),
        bridge: Arc::clone(&bridge_arc),
        stop_flag: Arc::clone(&stop_flag),
        shutting_down: Arc::clone(&shutting_down),
        pet_visible: Arc::new(AtomicBool::new(initial_pet_visible)),
        pet_passthrough: Arc::new(AtomicBool::new(false)),
        pet_watcher_running: Arc::new(AtomicBool::new(false)),
        notifications_muted: AtomicBool::new(initial_muted),
        saved_pet_pos: Mutex::new(None),
        mute_menu_item: Mutex::new(None),
    };

    let app = tauri::Builder::default()
        .manage(shell_state)
        .invoke_handler(tauri::generate_handler![
            set_pet_passthrough,
            set_notify_passthrough,
            show_pet,
            hide_pet,
            toggle_pet,
            open_chat,
            toggle_chat,
            show_notify,
            hide_notify,
            activate_antigravity_app,
            get_shell_state,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                match window.label() {
                    CHAT_WINDOW_LABEL => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    NOTIFY_WINDOW_LABEL => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    PET_WINDOW_LABEL => {
                        api.prevent_close();
                        let handle = window.app_handle().clone();
                        let _ = window.app_handle().run_on_main_thread(move || {
                            let _ = hide_pet_window(&handle);
                        });
                    }
                    _ => {}
                }
            }
        })
        .setup(move |app| {
            macos_panel::apply_accessory_policy(app);
            setup_tray(app)?;

            #[cfg(desktop)]
            setup_global_shortcut(app);

            if initial_muted {
                set_notifications_muted(app.handle(), true, false);
            }

            // Pre-create the lightweight hidden notify overlay so it is ready to display
            // bottom-right cards on SSE `notify` events even while `pet` is hidden/destroyed.
            let _ = ensure_notify_window(app.handle());

            if initial_pet_visible {
                if let Err(err) = show_pet_window(app.handle()) {
                    eprintln!("[agy-pet-shell] failed to create initial pet window: {err}");
                }
            }

            let sse_app = app.handle().clone();
            let reload_app = app.handle().clone();
            bridge::spawn_sse_listener(
                bridge_path.clone(),
                Arc::clone(&bridge_arc),
                Arc::clone(&stop_flag),
                move |ev| handle_sse_event(&sse_app, ev),
                move |updated| {
                    let handle = reload_app.clone();
                    let _ = reload_app.run_on_main_thread(move || {
                        reload_open_windows(&handle, &updated);
                    });
                },
            );

            if let Some(pid) = parent_pid {
                let exit_app = app.handle().clone();
                bridge::spawn_parent_pid_watcher(
                    pid,
                    bridge_path.clone(),
                    Arc::clone(&stop_flag),
                    move || {
                        let handle = exit_app.clone();
                        let _ = exit_app.run_on_main_thread(move || {
                            request_app_exit(&handle);
                        });
                    },
                );
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Antigravity Pet desktop shell");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { api, code, .. } = event {
            let shutting_down = app_handle
                .state::<ShellState>()
                .shutting_down
                .load(Ordering::SeqCst);
            if code.is_none() && !shutting_down {
                // Keep the tray + SSE listener alive even when all windows (including the
                // destroyed 3D pet WebView) are hidden/closed.
                api.prevent_exit();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pet_interactive_region_hits_center_and_ignores_transparent_corners() {
        assert!(is_cursor_in_pet_interactive_region(230.0, 265.0, 100, 100, 260, 300));
        assert!(is_cursor_in_pet_interactive_region(230.0, 145.0, 100, 100, 260, 300));
        // Transparent corners & outside window should pass through
        assert!(!is_cursor_in_pet_interactive_region(105.0, 105.0, 100, 100, 260, 300));
        assert!(!is_cursor_in_pet_interactive_region(355.0, 395.0, 100, 100, 260, 300));
        assert!(!is_cursor_in_pet_interactive_region(50.0, 250.0, 100, 100, 260, 300));
        assert!(!is_cursor_in_pet_interactive_region(200.0, 200.0, 100, 100, 0, 300));
    }
}
