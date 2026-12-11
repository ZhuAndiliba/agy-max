# Antigravity Pet Desktop Shell (`extras/pet-shell`)

A thin, cross-platform (**Windows + macOS**) **Tauri v2** native window host for the optional `agy-max` `pet-bot` module.

> **Bundle isolation**: This directory lives strictly under `extras/pet-shell/` and is excluded from the pure-JS `agy-max` 16 MiB release package (`lib/package.mjs`). All pet logic, LLM integration, multi-window orchestration, and web UI remain in Node (`packages/pet-bot/`).

## Architecture

Zero business logic lives in Rust. The shell is purely a lightweight native window & tray host that connects to the local loopback bridge created by the `agy-max` Sidecar:

1. **Loopback Bridge Discovery (`src-tauri/src/bridge.rs`)**
   - Reads `<home>/.gemini/antigravity/plugin_data/agy-max/pet-bridge.json` (override with `--bridge-file <path>` or `AGY_PET_BRIDGE_FILE`).
   - Strictly enforces `http://127.0.0.1:<port>` (or `localhost` / `[::1]`) loopback URLs and validates the Bearer token against control/whitespace characters.
   - Subscribes to `GET /api/events` (SSE `command`, `state`, and `notify` frames, with HTTP/1.1 chunked decoding and automatic reconnect/token reload) so tray actions, chat toggling, and bottom-right notification cards keep working even when the 3D pet window is completely hidden/destroyed.
   - Syncs user toggles back via `POST /api/pet/visibility` and `POST /api/shell/command`.
   - Watches the parent Sidecar PID (`--parent-pid` or `bridge.pid`) via native Win32 (`OpenProcess`/`GetExitCodeProcess`) or POSIX `kill(pid, 0)` so the shell exits automatically when Antigravity shuts down.

2. **Three Decoupled Native Windows (`src-tauri/src/lib.rs`)**
   - **`pet`** (`<url>/pet?token=<token>`): transparent, frameless, `alwaysOnTop`, `skipTaskbar`, non-focus-stealing.
     - Exposes `set_pet_passthrough(passthrough: bool)` calling `window.set_ignore_cursor_events(passthrough)` so transparent regions pass mouse clicks through to apps behind the pet.
     - **0% GPU when hidden**: `hide_pet` saves the window position and **destroys** the WebView completely; `show_pet` recreates it cleanly at the saved position.
   - **`chat`** (`<url>/chat?token=<token>`): standalone resizable dialog (`420x620`), toggled independently of pet visibility via system tray, global shortcut (`Ctrl+Shift+B` on Windows / `Cmd+Shift+B` on macOS), pet click, or notification click.
   - **`notify`** (`<url>/notify?token=<token>`): transparent, frameless, `alwaysOnTop`, `skipTaskbar`, non-focus-stealing (`focused: false`), anchored to the **bottom-right monitor work area** on both Windows and macOS; auto-shown on SSE `notify` events even when `pet` is destroyed.

3. **Platform Specifics**
   - **Windows**: WebView2 transparent windows, `skipTaskbar: true` for `pet` & `notify`, system tray icon with menu (`显示/隐藏 3D 宠物`, `打开独立对话框`, `静音通知`, `退出`), left-click tray toggles chat dialog.
   - **macOS (`src-tauri/src/macos_panel.rs`)**:
     - `ActivationPolicy::Accessory` (+ `LSUIElement = true` in `Info.plist`) keeps the shell in the menu bar with no Dock icon.
     - `macOSPrivateApi: true` (`tauri` feature `macos-private-api`) enables true WKWebView transparency.
     - Configures `pet` and `notify` with `NSWindowCollectionBehavior` (`CanJoinAllSpaces | FullScreenAuxiliary | Stationary | IgnoresCycle`), `NSFloatingWindowLevel`, `setHidesOnDeactivate(false)`, `NSWindowStyleMask::NonactivatingPanel`, and `orderFrontRegardless()` so overlays float cleanly across Spaces and fullscreen apps without stealing focus.
     - Exposes `activate_antigravity_app()` (via `NSWorkspace` / `NSRunningApplication`, excluding self PID, with a safe fixed-arg `/usr/bin/open -a Antigravity` fallback) for "jump to window".

## Exposed Tauri IPC Commands

All commands are scoped strictly to `http://127.0.0.1:*/*` via `src-tauri/capabilities/default.json`:

| Command | Arguments | Purpose |
| --- | --- | --- |
| `set_pet_passthrough` | `{ passthrough: bool }` | Toggle click-through on the `pet` window |
| `set_notify_passthrough` | `{ passthrough: bool }` | Toggle click-through on the `notify` window |
| `show_pet` / `hide_pet` / `toggle_pet` | — | Show/destroy/toggle the 3D `pet` WebView |
| `open_chat` / `toggle_chat` | — | Open or toggle the standalone `chat` dialog |
| `show_notify` / `hide_notify` | — | Show (non-activating) or hide the `notify` overlay |
| `activate_antigravity_app` | — | Bring Antigravity IDE to the foreground on macOS |
| `get_shell_state` | — | Return current window visibility, mute state, and platform |

## Local Build & Verification

Prerequisites:
- Rust stable toolchain (`>= 1.77.2`)
- Windows: WebView2 Runtime (preinstalled on Windows 10/11) + MSVC Build Tools
- macOS: Xcode Command Line Tools (`xcode-select --install`)

```bash
# 1. Validate configs, Cargo.toml, workflow YAML, and Rust sources via Node (no Rust required)
node --test extras/pet-shell/validate-shell.test.mjs

# 2. Type-check and run Rust unit tests
cd extras/pet-shell/src-tauri
cargo check
cargo test

# 3. Build release binary
cargo build --release
```

### Running Manually

```bash
# Default bridge discovery (~/.gemini/antigravity/plugin_data/agy-max/pet-bridge.json)
./target/release/agy-pet-shell

# Explicit bridge file & parent Sidecar PID
./target/release/agy-pet-shell --bridge-file /path/to/pet-bridge.json --parent-pid 12345
```

## CI Release Workflow (Free Ad-Hoc Signing)

Copy `extras/pet-shell/workflow.yml` to `.github/workflows/pet-shell-release.yml` to build Windows x64, macOS arm64, and macOS x64 artifacts with SHA-256 checksums and free ad-hoc macOS signing (`codesign --force --deep --sign -`).

> **macOS first launch note**: Because the release template uses free ad-hoc signing instead of a paid Apple Developer notarization certificate, macOS Gatekeeper may quarantine downloaded zips. Users can clear quarantine after verifying `SHA256SUMS.txt`:
> ```bash
> xattr -dr com.apple.quarantine /Applications/AgyPetShell.app
> ```
