//! macOS-specific AppKit floating panel & activation helpers.
//!
//! On macOS (`#[cfg(target_os = "macos")]`):
//! - Runs the shell as `ActivationPolicy::Accessory` (menu bar icon only, no Dock icon).
//! - Configures `pet` and `notify` windows with `NSWindowCollectionBehavior`
//!   (`CanJoinAllSpaces | FullScreenAuxiliary | Stationary | IgnoresCycle`),
//!   `NSFloatingWindowLevel`, and non-activating panel style so they float smoothly
//!   across Spaces and fullscreen apps without stealing focus.
//! - Provides `activate_antigravity_app()` using `NSWorkspace` / `NSRunningApplication`
//!   (falling back safely to `/usr/bin/open -a Antigravity` with fixed literal arguments,
//!   never shell interpolation).
//!
//! On non-macOS platforms, clean cross-platform fallbacks are compiled instead.

use tauri::WebviewWindow;

/// Hides the Dock icon on macOS by setting `ActivationPolicy::Accessory`.
pub fn apply_accessory_policy(app: &mut tauri::App) {
    #[cfg(target_os = "macos")]
    {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
}

/// Configures a floating overlay window (`pet` or `notify`) for cross-Space,
/// fullscreen-auxiliary, non-focus-stealing display on macOS.
pub fn configure_floating_panel(window: &WebviewWindow, non_activating: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use objc2::runtime::NSObjectProtocol;
        use objc2::ClassType;
        use objc2_app_kit::{
            NSFloatingWindowLevel, NSPanel, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask,
        };

        let ns_win_ptr = window
            .ns_window()
            .map_err(|e| format!("failed to get NSWindow handle: {e}"))?;
        if ns_win_ptr.is_null() {
            return Err("NSWindow handle was null".to_string());
        }

        // SAFETY: Tauri returns a valid NSWindow pointer owned by the live WebviewWindow
        // on the main thread. We only call thread-safe / main-thread AppKit setters on it.
        let ns_window: &NSWindow = unsafe { &*(ns_win_ptr as *const NSWindow) };

        let mut behavior = ns_window.collectionBehavior();
        behavior |= NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::IgnoresCycle;
        ns_window.setCollectionBehavior(behavior);

        ns_window.setLevel(NSFloatingWindowLevel);
        ns_window.setHidesOnDeactivate(false);
        ns_window.setCanHide(false);
        ns_window.setOpaque(false);
        ns_window.setHasShadow(false);

        // `NSWindowStyleMask::NonactivatingPanel` is only valid on actual `NSPanel` instances;
        // applying it to a standard `NSWindow` triggers an AppKit assertion on macOS.
        if non_activating && ns_window.isKindOfClass(NSPanel::class()) {
            let mask = ns_window.styleMask() | NSWindowStyleMask::NonactivatingPanel;
            ns_window.setStyleMask(mask);
        }

        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, non_activating);
        Ok(())
    }
}

/// Shows an overlay window (`pet` or `notify`) without stealing keyboard focus or
/// activating the accessory app.
pub fn order_front_without_activating(window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWindow;

        let ns_win_ptr = window
            .ns_window()
            .map_err(|e| format!("failed to get NSWindow handle: {e}"))?;
        if ns_win_ptr.is_null() {
            return window.show().map_err(|e| e.to_string());
        }

        // SAFETY: `ns_win_ptr` is a live NSWindow belonging to `window`.
        let ns_window: &NSWindow = unsafe { &*(ns_win_ptr as *const NSWindow) };
        ns_window.orderFrontRegardless();
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        window.show().map_err(|e| e.to_string())
    }
}

/// Brings the standalone `chat` dialog cleanly into focus (activating the accessory
/// app on macOS only when the user explicitly opens/toggles the chat dialog).
pub fn focus_chat_window(window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSApplication;
        use objc2_foundation::MainThreadMarker;

        if let Some(mtm) = MainThreadMarker::new() {
            let ns_app = NSApplication::sharedApplication(mtm);
            #[allow(deprecated)]
            ns_app.activateIgnoringOtherApps(true);
        }
    }

    let _ = window.show();
    let _ = window.unminimize();
    window.set_focus().map_err(|e| e.to_string())
}

/// Activates the Antigravity IDE application on macOS (e.g. when the user clicks
/// "jump to window" from a notification card or the standalone chat drawer).
pub fn activate_antigravity_app() -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSApplicationActivationOptions, NSWorkspace};
        use std::process::Command;

        let self_pid = std::process::id() as i32;
        let workspace = NSWorkspace::sharedWorkspace();
        let running_apps = workspace.runningApplications();

        for app in running_apps.iter() {
            if app.processIdentifier() == self_pid {
                continue;
            }
            let bundle_id = app
                .bundleIdentifier()
                .map(|s| s.to_string().to_ascii_lowercase())
                .unwrap_or_default();
            let localized_name = app
                .localizedName()
                .map(|s| s.to_string().to_ascii_lowercase())
                .unwrap_or_default();

            if bundle_id.contains("pet-shell") || localized_name == "antigravity pet" {
                continue;
            }

            if bundle_id.contains("antigravity") || localized_name.contains("antigravity") {
                #[allow(deprecated)]
                let activated = app.activateWithOptions(
                    NSApplicationActivationOptions::ActivateAllWindows
                        | NSApplicationActivationOptions::ActivateIgnoringOtherApps,
                );
                if activated {
                    return Ok(true);
                }
            }
        }

        // Safe fallback using fixed literal arguments (no shell invocation).
        let status = Command::new("/usr/bin/open")
            .args(["-a", "Antigravity"])
            .status()
            .map_err(|e| format!("failed to launch /usr/bin/open for Antigravity: {e}"))?;
        Ok(status.success())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(false)
    }
}
