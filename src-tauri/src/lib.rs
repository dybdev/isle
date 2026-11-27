//! Isle: a Dynamic Island for Windows.
//!
//! Modules:
//! - `window`: overlay windows (island + dock): placement, Win32 styles, click-through.
//! - `media`:  Windows media session bridge (now playing, album art, transport controls).
//! - `system`: battery and master-volume poller plus volume commands.
//! - `apps`:   dock backend (running apps, icons, pins, window actions, taskbar, fullscreen).
//! - `tray`:   hosts other apps' notification-area icons for the dock.
//! - `com`:    per-thread COM/WinRT initialisation.

mod agents;
mod apps;
mod com;
mod controls;
mod glass;
mod media;
mod notifications;
mod system;
mod tray;
mod window;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

#[cfg(windows)]
const SHOW_SHORTCUT: &str = "Ctrl+Alt+I";

struct ShowShortcut(Option<&'static str>);

#[tauri::command]
fn show_shortcut(shortcut: State<'_, ShowShortcut>) -> Option<&'static str> {
    shortcut.inner().0
}

/// Shows the settings window, optionally on a section ("appearance", "taskbar", …).
#[tauri::command]
fn open_settings(app: AppHandle, section: Option<String>) {
    show_settings(&app, section);
}

/// Hides the settings window (its close button; the window is reused).
#[tauri::command]
fn hide_settings(app: AppHandle) {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.hide();
    }
}

fn show_settings(app: &AppHandle, section: Option<String>) {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        if let Some(s) = section {
            let _ = w.emit(events::SETTINGS_SECTION, s);
        }
    }
}

/// Closes the app (from the island's settings card).
#[tauri::command]
fn quit_app(app: AppHandle) {
    tray::shutdown();
    apps::restore_taskbar();
    app.exit(0);
}

#[tauri::command]
fn show_overlays(app: AppHandle, target: String) {
    reveal_overlays(&app, &target);
}

fn reveal_overlays(app: &AppHandle, target: &str) {
    let labels: &[&str] = match target {
        "island" => &["island"],
        "dock" => &["dock"],
        "all" => &["island", "dock"],
        _ => return,
    };
    for label in labels {
        if let Some(overlay) = app.get_webview_window(label) {
            window::reveal(&overlay);
        }
    }
    let _ = app.emit(events::REVEAL, target);
}

#[tauri::command]
fn restore_windows_taskbar(app: AppHandle) {
    tray::shutdown();
    apps::restore_taskbar();
    let _ = app.emit(events::RESTORE_TASKBAR, ());
}

#[cfg(windows)]
fn register_show_shortcut(app: &AppHandle) -> bool {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    let plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state() == ShortcutState::Pressed {
                reveal_overlays(app, "all");
            }
        })
        .build();

    app.plugin(plugin).is_ok() && app.global_shortcut().register(SHOW_SHORTCUT).is_ok()
}

/// Recovery actions stay available even when the overlays are hidden.
fn build_tray(app: &AppHandle, show_label: &str) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", show_label, true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Isle settings", true, None::<&str>)?;
    let restore = MenuItem::with_id(app, "restore", "Restore Windows taskbar", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Isle", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&show, &settings, &restore, &PredefinedMenuItem::separator(app)?, &quit],
    )?;

    let mut tray = TrayIconBuilder::with_id("isle")
        .tooltip("Isle")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => reveal_overlays(app, "all"),
            "settings" => show_settings(app, None),
            "restore" => restore_windows_taskbar(app.clone()),
            "quit" => quit_app(app.clone()),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Event names shared with the frontend (`src/lib/native.ts`).
pub mod events {
    // Per-overlay hover/edge events are `<label>://hover` and `<label>://edge` (see `window`).
    /// Settings window: jump to a section.
    pub const SETTINGS_SECTION: &str = "settings://section";
    pub const MEDIA: &str = "media://update";
    pub const ART: &str = "media://art";
    pub const SYSTEM: &str = "system://status";
    pub const DOCK_APPS: &str = "dock://apps";
    /// A new Windows toast notification.
    pub const WIN_TOAST: &str = "notify://toast";
    /// Coding agents' live state, and "finished" / "needs input" alerts.
    pub const AGENT_SESSIONS: &str = "agent://sessions";
    pub const AGENT_ALERT: &str = "agent://alert";
    /// Notification-area icons hosted for the dock.
    pub const TRAY: &str = "tray://icons";
    /// A fullscreen game, video or presentation started (true) or ended (false).
    pub const FULLSCREEN: &str = "overlay://fullscreen";
    /// Reveal the island, the dock, or both ("all").
    pub const REVEAL: &str = "overlay://reveal";
    /// Persist the native recovery action in the dock's settings.
    pub const RESTORE_TASKBAR: &str = "dock://restore-taskbar";
}

pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        show_settings(app, None);
    }));

    builder
        .manage(window::Overlays::default())
        .invoke_handler(tauri::generate_handler![
            window::report_bounds,
            window::set_grab,
            apps::dock_apps,
            apps::dock_pins,
            apps::dock_icon,
            apps::dock_focus,
            apps::dock_focus_window,
            apps::dock_launch,
            apps::dock_close,
            apps::dock_start_menu,
            apps::set_taskbar_hidden,
            apps::set_dock_reserve,
            apps::set_game_rules,
            apps::fullscreen_active,
            tray::tray_items,
            tray::tray_click,
            tray::set_tray_host,
            apps::dock_quick_settings,
            apps::dock_notifications,
            quit_app,
            open_settings,
            hide_settings,
            show_overlays,
            show_shortcut,
            restore_windows_taskbar,
            window::set_keyboard_focus,
            glass::set_glass,
            notifications::windows_notifications,
            agents::agent_sessions,
            agents::agent_usage,
            agents::claude_hook_status,
            agents::connect_claude_code,
            agents::disconnect_claude_code,
            apps::launcher_apps,
            controls::mic_muted,
            controls::toggle_mic,
            controls::dark_mode,
            controls::set_dark_mode,
            controls::system_action,
            controls::autostart,
            controls::set_autostart,
            media::play_pause,
            media::next_track,
            media::prev_track,
            media::seek_to,
            media::media_snapshot,
            system::set_volume,
            system::toggle_mute,
            system::system_snapshot,
        ])
        .setup(|app| {
            // A previous run may have crashed with the Windows taskbar hidden.
            apps::recover_taskbar();
            let overlays = app.state::<window::Overlays>();
            let island = app
                .get_webview_window("island")
                .expect("tauri.conf.json must define the `island` window");
            let dock = app
                .get_webview_window("dock")
                .expect("tauri.conf.json must define the `dock` window");
            window::install(island, window::ISLAND, &overlays)?;
            window::install(dock, window::DOCK, &overlays)?;

            #[cfg(windows)]
            let shortcut = register_show_shortcut(app.handle()).then_some(SHOW_SHORTCUT);
            #[cfg(not(windows))]
            let shortcut: Option<&'static str> = None;
            app.manage(ShowShortcut(shortcut));
            let show_label = shortcut
                .map(|key| format!("Show Isle ({key})"))
                .unwrap_or_else(|| "Show Isle".to_string());
            build_tray(app.handle(), &show_label)?;

            // The settings window is created hidden and reused: closing it just hides it.
            if let Some(settings) = app.get_webview_window("settings") {
                let _ = settings.hide();
                let s = settings.clone();
                settings.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = s.hide();
                    }
                });
            }
            media::spawn_watcher(app.handle().clone());
            system::spawn_poller(app.handle().clone());
            apps::spawn_poller(app.handle().clone());
            notifications::spawn_watcher(app.handle().clone());
            agents::spawn_server(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Isle")
        .run(|_app, event| {
            // Never leave the user without a taskbar.
            if let RunEvent::Exit = event {
                tray::shutdown();
                apps::restore_taskbar();
            }
        });
}
