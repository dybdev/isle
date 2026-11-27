//! Dock backend: running apps, their icons, the user's taskbar pins, window actions, the
//! "hide Windows taskbar" switch and fullscreen detection.
//!
//! A poller thread lists top-level app windows (Alt+Tab rules) every 400 ms, groups them by
//! executable and emits `dock://apps` on change. It also emits `overlay://fullscreen` when a
//! game, video or presentation goes fullscreen, so both overlays can get out of the way.
//!
//! Shell work (icons, shortcuts, display names) runs on one STA worker thread, because shell
//! extensions expect a single-threaded apartment.

use std::collections::HashMap;
use std::sync::{mpsc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::events;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockWindow {
    /// Window handle as a number (safe in JS: handles are well below 2^53).
    pub hwnd: i64,
    pub title: String,
    pub minimized: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockApp {
    /// Lower-case executable path (or AppUserModelID when the exe can't be resolved).
    pub id: String,
    pub exe: String,
    pub aumid: Option<String>,
    pub name: String,
    /// What to hand to `dock_icon` / `dock_launch` for this app.
    pub icon: String,
    pub launch: String,
    /// Front-to-back z-order.
    pub windows: Vec<DockWindow>,
    /// One of its windows is in the foreground.
    pub active: bool,
}

/// A shortcut from the user's own Windows taskbar pins.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockPin {
    pub id: String,
    pub name: String,
    /// Lower-case target exe, empty for Store apps and other non-file targets.
    pub exe: String,
    pub aumid: Option<String>,
    pub icon: String,
    pub launch: String,
}

static LAST: Mutex<Vec<DockApp>> = Mutex::new(Vec::new());

#[tauri::command]
pub fn dock_apps() -> Vec<DockApp> {
    LAST.lock().unwrap().clone()
}

/// The user's pinned taskbar shortcuts, in folder order.
#[tauri::command]
pub async fn dock_pins() -> Vec<DockPin> {
    tauri::async_runtime::spawn_blocking(|| shell(imp::taskbar_pins).unwrap_or_default())
        .await
        .unwrap_or_default()
}

/// One entry of the launcher: every app in the Start menu's "All apps" list.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherApp {
    pub name: String,
    /// `shell:AppsFolder\…` path: use it for `dock_icon` and `dock_launch`.
    pub target: String,
}

/// All installed apps (the Start menu's "All apps"), alphabetically. Cached after the first call.
#[tauri::command]
pub async fn launcher_apps() -> Vec<LauncherApp> {
    static CACHE: OnceLock<Mutex<Option<Vec<LauncherApp>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(list) = cache.lock().unwrap().clone() {
        return list;
    }
    let list = tauri::async_runtime::spawn_blocking(|| shell(imp::launcher_apps).unwrap_or_default())
        .await
        .unwrap_or_default();
    if !list.is_empty() {
        *cache.lock().unwrap() = Some(list.clone());
    }
    list
}

/// PNG data URL for a file, shortcut, folder or `shell:AppsFolder\…` item. Cached.
#[tauri::command]
pub async fn dock_icon(source: String) -> Option<String> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(hit) = cache.lock().unwrap().get(&source) {
        return hit.clone();
    }
    let key = source.clone();
    let url = tauri::async_runtime::spawn_blocking(move || shell(move || imp::icon_data_url(&source, 128)).flatten())
        .await
        .ok()
        .flatten();
    cache.lock().unwrap().insert(key, url.clone());
    url
}

/// Dock click on a running app: bring its front window forward, cycle to the next one if it is
/// already in front, or minimise it when it is the only one.
#[tauri::command]
pub async fn dock_focus(hwnds: Vec<i64>) {
    let _ = tauri::async_runtime::spawn_blocking(move || imp::focus(&hwnds)).await;
}

/// Brings one specific window forward (from the window list in the context menu).
#[tauri::command]
pub async fn dock_focus_window(hwnd: i64) {
    let _ = tauri::async_runtime::spawn_blocking(move || imp::activate(hwnd)).await;
}

/// Opens an app, shortcut, folder or `shell:` location.
#[tauri::command]
pub async fn dock_launch(target: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || imp::launch(&target))
        .await
        .map_err(|e| e.to_string())?
}

/// Asks windows to close (same as clicking their X; apps can still prompt to save).
#[tauri::command]
pub fn dock_close(hwnds: Vec<i64>) {
    imp::close(&hwnds);
}

/// Opens the Windows Start menu.
#[tauri::command]
pub fn dock_start_menu() {
    imp::start_menu();
}

/// "Hide while gaming" from settings: on/off, plus extra exe names (lower-case, e.g. "osu!.exe").
static GAME_RULES: Mutex<(bool, Vec<String>)> = Mutex::new((true, Vec::new()));

#[tauri::command]
pub fn set_game_rules(enabled: bool, apps: Vec<String>) {
    let apps = apps
        .into_iter()
        .map(|a| a.trim().to_ascii_lowercase())
        .filter(|a| !a.is_empty())
        .map(|a| if a.ends_with(".exe") { a } else { format!("{a}.exe") })
        .collect();
    *GAME_RULES.lock().unwrap() = (enabled, apps);
}

/// Opens Windows Quick Settings (Wi-Fi, Bluetooth, volume, brightness).
#[tauri::command]
pub fn dock_quick_settings() {
    imp::win_hotkey(0x41); // Win+A
}

/// Opens the Windows notification centre and calendar.
#[tauri::command]
pub fn dock_notifications() {
    imp::win_hotkey(0x4E); // Win+N
}

/// Replaces (or gives back) the Windows taskbar: hides it and frees the strip it reserves.
/// Restored automatically on quit, and on the next launch if Isle ever crashes.
#[tauri::command]
pub fn set_taskbar_hidden(hidden: bool) {
    imp::set_taskbar_hidden(hidden);
}

/// Reserves a strip of `height` logical px at the bottom of the screen for the dock, so
/// maximised windows stop above it like they do for the Windows taskbar. 0 releases it.
#[tauri::command]
pub fn set_dock_reserve(window: tauri::WebviewWindow, height: f64) {
    let scale = window.scale_factor().unwrap_or(1.0);
    if let Ok(hwnd) = window.hwnd() {
        imp::set_reserve(hwnd.0 as isize, (height * scale).round() as i32);
    }
}

/// Whether Isle currently has the Windows taskbar hidden.
pub fn taskbar_hidden() -> bool {
    imp::taskbar_hidden()
}

/// Shows the Windows taskbar again and releases the dock's reserved strip. Called on exit.
pub fn restore_taskbar() {
    imp::set_reserve(0, 0);
    imp::set_taskbar_hidden(false);
}

/// If a previous run crashed while the taskbar was hidden, put it back the way it was.
pub fn recover_taskbar() {
    imp::recover();
}

pub fn spawn_poller(app: AppHandle) {
    thread::Builder::new()
        .name("isle-apps".into())
        .spawn(move || {
            crate::com::ensure_mta();
            let mut fullscreen = false;
            let mut tick: u32 = 0;
            loop {
                let apps = imp::running_apps();
                let changed = {
                    let mut last = LAST.lock().unwrap();
                    if *last != apps {
                        *last = apps.clone();
                        true
                    } else {
                        false
                    }
                };
                if changed {
                    let _ = app.emit(events::DOCK_APPS, &apps);
                }

                let fs = {
                    let (games, extra) = GAME_RULES.lock().unwrap().clone();
                    imp::fullscreen_active(games, &extra)
                };
                if fs != fullscreen {
                    fullscreen = fs;
                    if std::env::var_os("ISLE_LOG").is_some() {
                        let (games, extra) = GAME_RULES.lock().unwrap().clone();
                        eprintln!("[overlay] step aside = {fs} ({:?})", imp::step_aside_reason(games, &extra));
                    }
                    let _ = app.emit(events::FULLSCREEN, fs);
                }

                // Explorer re-shows its taskbar now and then (Start menu, explorer restart).
                if tick % 3 == 0 {
                    imp::keep_taskbar_hidden();
                }
                tick = tick.wrapping_add(1);
                thread::sleep(Duration::from_millis(400));
            }
        })
        .expect("failed to start apps poller");
}

/// Friendly name for an AppUserModelID (from the Start menu), e.g. "Discord". Cached.
pub fn app_display_name(aumid: &str) -> String {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(n) = cache.lock().unwrap().get(aumid) {
        return n.clone();
    }
    let item = format!("shell:AppsFolder\\{aumid}");
    let name = shell(move || imp::shell_display_name(&item))
        .flatten()
        .filter(|n| !n.is_empty() && !n.contains('\\'))
        .unwrap_or_else(|| fallback_name(aumid));
    cache.lock().unwrap().insert(aumid.to_string(), name.clone());
    name
}

/// "Discord.Discord_abc!App" → "Discord"; "C:\\…\\app.exe" → "app".
fn fallback_name(aumid: &str) -> String {
    let s = aumid.rsplit(['\\', '/']).next().unwrap_or(aumid);
    let s = s.split('!').next().unwrap_or(s);
    let s = s.split('_').next().unwrap_or(s);
    let s = s.trim_end_matches(".exe");
    s.rsplit('.').next().filter(|p| !p.is_empty()).unwrap_or(s).to_string()
}

type Job = Box<dyn FnOnce() + Send>;

/// Runs `f` on the shell STA thread and waits for its result.
fn shell<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    static TX: OnceLock<Mutex<mpsc::Sender<Job>>> = OnceLock::new();
    let tx = TX.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<Job>();
        thread::Builder::new()
            .name("isle-shell".into())
            .spawn(move || {
                imp::init_sta();
                for job in rx {
                    job();
                }
            })
            .expect("failed to start shell thread");
        Mutex::new(tx)
    });
    let (rtx, rrx) = mpsc::channel();
    tx.lock().unwrap().send(Box::new(move || {
        let _ = rtx.send(f());
    })).ok()?;
    rrx.recv().ok()
}

#[cfg(windows)]
mod imp {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::path::Path;
    use std::sync::{Mutex, OnceLock};

    use base64::Engine;
    use windows::core::{w, Interface, BOOL, GUID, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, PROPERTYKEY, RECT, SIZE, WPARAM};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, WIN32_FIND_DATAW};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, STGM_READ,
    };
    use windows::Win32::System::Threading::{
        AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_LWIN, VK_MENU,
    };
    use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
    use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
    use windows::Win32::UI::Shell::{
        IShellItem, IShellItemImageFactory, IShellLinkW, SHAppBarMessage, SHCreateItemFromParsingName,
        SHQueryUserNotificationState, ShellExecuteW, ShellLink, ABE_BOTTOM, ABM_GETSTATE, ABM_NEW,
        ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS, ABM_SETSTATE, ABS_AUTOHIDE, APPBARDATA, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
        SIGDN_NORMALDISPLAY, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, EnumWindows, FindWindowExW, GetClassNameW, GetForegroundWindow,
        GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN, WM_APP,
        GetWindow, GetWindowLongPtrW, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
        IsIconic, IsWindowVisible, IsZoomed, PostMessageW, SetForegroundWindow, ShowWindow, GWL_EXSTYLE, GWL_STYLE, WS_CAPTION,
        GW_OWNER, SW_HIDE, SW_MINIMIZE, SW_RESTORE, SW_SHOW, SW_SHOWNORMAL, WM_CLOSE,
        WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    use super::{DockApp, DockPin, DockWindow, LauncherApp};

    /// System.AppUserModel.ID
    const PKEY_APP_USER_MODEL_ID: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3),
        pid: 5,
    };

    pub fn init_sta() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        }
    }

    fn hwnd_of(h: i64) -> HWND {
        HWND(h as isize as *mut c_void)
    }

    fn wide_to_string(buf: &[u16]) -> String {
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..end])
    }

    fn class_name(hwnd: HWND) -> String {
        let mut buf = [0u16; 256];
        let n = unsafe { GetClassNameW(hwnd, &mut buf) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn window_title(hwnd: HWND) -> String {
        let len = unsafe { GetWindowTextLengthW(hwnd) };
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; len as usize + 1];
        let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn window_pid(hwnd: HWND) -> u32 {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        pid
    }

    fn process_path(pid: u32) -> Option<String> {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
            let _ = CloseHandle(handle);
            ok.ok()?;
            Some(String::from_utf16_lossy(&buf[..len as usize]))
        }
    }

    fn is_cloaked(hwnd: HWND) -> bool {
        let mut cloaked = 0u32;
        unsafe {
            DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut c_void, 4).is_ok() && cloaked != 0
        }
    }

    fn window_aumid(hwnd: HWND) -> Option<String> {
        unsafe {
            let store: IPropertyStore = SHGetPropertyStoreForWindow(hwnd).ok()?;
            prop_string(&store, &PKEY_APP_USER_MODEL_ID)
        }
    }

    unsafe fn prop_string(store: &IPropertyStore, key: &PROPERTYKEY) -> Option<String> {
        let value = store.GetValue(key).ok()?;
        let p = PropVariantToStringAlloc(&value).ok()?;
        let s = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const c_void));
        s.filter(|s| !s.is_empty())
    }

    /// Alt+Tab-style filter: visible, unowned, not a tool window, titled and not cloaked.
    fn is_app_window(hwnd: HWND, own_pid: u32) -> bool {
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() {
                return false;
            }
            if GetWindow(hwnd, GW_OWNER).map(|o| !o.is_invalid()).unwrap_or(false) {
                return false;
            }
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            let app_window = ex & WS_EX_APPWINDOW.0 != 0;
            if !app_window && (ex & WS_EX_TOOLWINDOW.0 != 0 || ex & WS_EX_NOACTIVATE.0 != 0) {
                return false;
            }
        }
        if unsafe { GetWindowTextLengthW(hwnd) } == 0 || is_cloaked(hwnd) || window_pid(hwnd) == own_pid {
            return false;
        }
        !matches!(class_name(hwnd).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
    }

    /// Store apps live inside ApplicationFrameHost; the real process owns a child CoreWindow.
    fn frame_host_child_pid(frame: HWND) -> Option<u32> {
        struct Search {
            host: u32,
            found: Option<u32>,
        }
        unsafe extern "system" fn cb(child: HWND, lp: LPARAM) -> BOOL {
            let s = &mut *(lp.0 as *mut Search);
            let pid = window_pid(child);
            if pid != s.host {
                s.found = Some(pid);
                return BOOL(0);
            }
            BOOL(1)
        }
        let mut s = Search { host: window_pid(frame), found: None };
        unsafe {
            let _ = EnumChildWindows(Some(frame), Some(cb), LPARAM(&mut s as *mut Search as isize));
        }
        s.found
    }

    fn top_level_windows() -> Vec<HWND> {
        unsafe extern "system" fn cb(hwnd: HWND, lp: LPARAM) -> BOOL {
            (*(lp.0 as *mut Vec<HWND>)).push(hwnd);
            BOOL(1)
        }
        let mut out: Vec<HWND> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(cb), LPARAM(&mut out as *mut Vec<HWND> as isize));
        }
        out
    }

    fn names() -> &'static Mutex<HashMap<String, String>> {
        static NAMES: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
        NAMES.get_or_init(Default::default)
    }

    /// Friendly app name: the exe's FileDescription, else its file name.
    fn exe_display_name(path: &str) -> String {
        if let Some(n) = names().lock().unwrap().get(path) {
            return n.clone();
        }
        let name = file_description(path).unwrap_or_else(|| {
            Path::new(path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string())
        });
        names().lock().unwrap().insert(path.to_string(), name.clone());
        name
    }

    fn file_description(path: &str) -> Option<String> {
        let wpath = HSTRING::from(path);
        unsafe {
            let size = GetFileVersionInfoSizeW(&wpath, None);
            if size == 0 {
                return None;
            }
            let mut data = vec![0u8; size as usize];
            GetFileVersionInfoW(&wpath, None, size, data.as_mut_ptr() as *mut c_void).ok()?;

            let mut ptr: *mut c_void = std::ptr::null_mut();
            let mut len = 0u32;
            if !VerQueryValueW(data.as_ptr() as *const c_void, w!("\\VarFileInfo\\Translation"), &mut ptr, &mut len).as_bool() || len < 4 {
                return None;
            }
            let lang = *(ptr as *const u16);
            let cp = *(ptr as *const u16).add(1);
            let query = HSTRING::from(format!("\\StringFileInfo\\{lang:04x}{cp:04x}\\FileDescription"));
            if !VerQueryValueW(data.as_ptr() as *const c_void, &query, &mut ptr, &mut len).as_bool() || len == 0 {
                return None;
            }
            let text = std::slice::from_raw_parts(ptr as *const u16, len as usize);
            let s = wide_to_string(text).trim().to_string();
            (!s.is_empty()).then_some(s)
        }
    }

    pub fn shell_display_name(parse_name: &str) -> Option<String> {
        unsafe {
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(parse_name), None).ok()?;
            let p = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?;
            let s = p.to_string().ok();
            CoTaskMemFree(Some(p.0 as *const c_void));
            s
        }
    }

    pub fn running_apps() -> Vec<DockApp> {
        let own_pid = std::process::id();
        let fg = unsafe { GetForegroundWindow() };
        let mut apps: Vec<DockApp> = Vec::new();
        let mut index: HashMap<String, usize> = HashMap::new();

        for hwnd in top_level_windows() {
            if !is_app_window(hwnd, own_pid) {
                continue;
            }
            let mut pid = window_pid(hwnd);
            let mut exe = process_path(pid).unwrap_or_default();
            let aumid = window_aumid(hwnd);
            if exe.to_ascii_lowercase().ends_with("\\applicationframehost.exe") {
                if let Some(child) = frame_host_child_pid(hwnd) {
                    pid = child;
                    exe = process_path(pid).unwrap_or(exe);
                }
            }
            if exe.is_empty() && aumid.is_none() {
                continue;
            }

            let exe_lower = exe.to_ascii_lowercase();
            let packaged = exe_lower.contains("\\windowsapps\\") || exe_lower.ends_with("\\applicationframehost.exe");
            let id = if packaged { aumid.clone().map(|a| a.to_ascii_lowercase()).unwrap_or(exe_lower.clone()) } else { exe_lower.clone() };

            let window = DockWindow {
                hwnd: hwnd.0 as isize as i64,
                title: window_title(hwnd),
                minimized: unsafe { IsIconic(hwnd).as_bool() },
            };
            let is_fg = hwnd == fg;

            if let Some(&i) = index.get(&id) {
                apps[i].windows.push(window);
                apps[i].active |= is_fg;
                continue;
            }

            let apps_folder = aumid.as_ref().map(|a| format!("shell:AppsFolder\\{a}"));
            let (name, icon, launch) = match (&apps_folder, packaged) {
                (Some(item), true) => {
                    let cached = names().lock().unwrap().get(item).cloned();
                    let name = cached.unwrap_or_else(|| {
                        let item2 = item.clone();
                        let n = super::shell(move || shell_display_name(&item2)).flatten().unwrap_or_else(|| exe_display_name(&exe));
                        names().lock().unwrap().insert(item.clone(), n.clone());
                        n
                    });
                    (name, item.clone(), item.clone())
                }
                _ => (exe_display_name(&exe), exe.clone(), exe.clone()),
            };

            index.insert(id.clone(), apps.len());
            apps.push(DockApp {
                id,
                exe: exe_lower,
                aumid,
                name,
                icon,
                launch,
                windows: vec![window],
                active: is_fg,
            });
        }
        apps
    }

    pub fn launcher_apps() -> Vec<LauncherApp> {
        use windows::Win32::UI::Shell::{IEnumShellItems, BHID_EnumItems, SIGDN_PARENTRELATIVEPARSING};
        let mut out = Vec::new();
        unsafe {
            let Ok(folder) = SHCreateItemFromParsingName::<_, _, IShellItem>(w!("shell:AppsFolder"), None) else {
                return out;
            };
            let Ok(items) = folder.BindToHandler::<_, IEnumShellItems>(None, &BHID_EnumItems) else {
                return out;
            };
            loop {
                let mut batch: [Option<IShellItem>; 32] = Default::default();
                let mut fetched = 0u32;
                let _ = items.Next(&mut batch, Some(&mut fetched));
                if fetched == 0 {
                    break;
                }
                for item in batch.iter().take(fetched as usize).flatten() {
                    let name = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok().and_then(|p| {
                        let s = p.to_string().ok();
                        CoTaskMemFree(Some(p.0 as *const c_void));
                        s
                    });
                    let id = item.GetDisplayName(SIGDN_PARENTRELATIVEPARSING).ok().and_then(|p| {
                        let s = p.to_string().ok();
                        CoTaskMemFree(Some(p.0 as *const c_void));
                        s
                    });
                    let (Some(name), Some(id)) = (name, id) else { continue };
                    let lower = name.to_ascii_lowercase();
                    // Skip uninstallers, readmes and web links that clutter "All apps".
                    if lower.contains("uninstall") || lower.contains("readme") || id.starts_with("http") {
                        continue;
                    }
                    out.push(LauncherApp { name, target: format!("shell:AppsFolder\\{id}") });
                }
            }
        }
        out.sort_by_key(|a| a.name.to_lowercase());
        out.dedup_by(|a, b| a.name == b.name);
        out
    }

    pub fn taskbar_pins() -> Vec<DockPin> {
        let Ok(appdata) = std::env::var("APPDATA") else {
            return Vec::new();
        };
        let dir = Path::new(&appdata).join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar");
        let Ok(entries) = std::fs::read_dir(&dir) else {
            return Vec::new();
        };
        let mut lnks: Vec<_> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("lnk")))
            .collect();
        lnks.sort();

        lnks.into_iter()
            .map(|path| {
                let lnk = path.to_string_lossy().into_owned();
                let (target, aumid) = resolve_shortcut(&lnk);
                let name = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                DockPin {
                    id: lnk.to_ascii_lowercase(),
                    name,
                    exe: target.to_ascii_lowercase(),
                    aumid,
                    icon: lnk.clone(),
                    launch: lnk,
                }
            })
            .collect()
    }

    /// Target exe and AppUserModelID of a `.lnk` (either may be missing).
    fn resolve_shortcut(lnk: &str) -> (String, Option<String>) {
        unsafe {
            let Ok(link) = CoCreateInstance::<_, IShellLinkW>(&ShellLink, None, CLSCTX_INPROC_SERVER) else {
                return (String::new(), None);
            };
            let Ok(file) = link.cast::<IPersistFile>() else {
                return (String::new(), None);
            };
            if file.Load(&HSTRING::from(lnk), STGM_READ).is_err() {
                return (String::new(), None);
            }
            let mut buf = [0u16; 1024];
            let mut fd = WIN32_FIND_DATAW::default();
            let target = if link.GetPath(&mut buf, &mut fd, 0).is_ok() { wide_to_string(&buf) } else { String::new() };
            let aumid = link.cast::<IPropertyStore>().ok().and_then(|s| prop_string(&s, &PKEY_APP_USER_MODEL_ID));
            (target, aumid)
        }
    }

    /// Renders a shell item's icon to a PNG data URL.
    pub fn icon_data_url(source: &str, size: i32) -> Option<String> {
        unsafe {
            let factory: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(source), None).ok()?;
            let hbmp = factory.GetImage(SIZE { cx: size, cy: size }, SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK).ok()?;

            let mut bm = BITMAP::default();
            let got = GetObjectW(hbmp.into(), std::mem::size_of::<BITMAP>() as i32, Some(&mut bm as *mut BITMAP as *mut c_void));
            if got == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
                let _ = DeleteObject(hbmp.into());
                return None;
            }
            let (w, h) = (bm.bmWidth, bm.bmHeight);
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h, // top-down
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut pixels = vec![0u8; (w * h * 4) as usize];
            let hdc = GetDC(None);
            let lines = GetDIBits(hdc, hbmp, 0, h as u32, Some(pixels.as_mut_ptr() as *mut c_void), &mut info, DIB_RGB_COLORS);
            ReleaseDC(None, hdc);
            let _ = DeleteObject(hbmp.into());
            if lines == 0 {
                return None;
            }

            // BGRA, premultiplied → straight RGBA. Some icons have no alpha at all: treat as opaque.
            let has_alpha = pixels.chunks_exact(4).any(|p| p[3] != 0);
            for p in pixels.chunks_exact_mut(4) {
                let (b, g, r, a) = (p[0], p[1], p[2], if has_alpha { p[3] } else { 255 });
                let un = |c: u8| if a == 0 || a == 255 { c } else { ((c as u32 * 255 + a as u32 / 2) / a as u32).min(255) as u8 };
                p[0] = un(r);
                p[1] = un(g);
                p[2] = un(b);
                p[3] = a;
            }

            let mut png_bytes = Vec::new();
            {
                let mut enc = png::Encoder::new(&mut png_bytes, w as u32, h as u32);
                enc.set_color(png::ColorType::Rgba);
                enc.set_depth(png::BitDepth::Eight);
                let mut writer = enc.write_header().ok()?;
                writer.write_image_data(&pixels).ok()?;
            }
            Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png_bytes)))
        }
    }

    pub fn activate(h: i64) {
        let hwnd = hwnd_of(h);
        unsafe {
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            } else {
                let _ = ShowWindow(hwnd, SW_SHOW);
            }
            if SetForegroundWindow(hwnd).as_bool() && GetForegroundWindow() == hwnd {
                return;
            }
            // Borrow the foreground thread's input state, the usual way around the focus lock.
            let fg = GetForegroundWindow();
            let fg_thread = GetWindowThreadProcessId(fg, None);
            let me = GetCurrentThreadId();
            let attached = fg_thread != 0 && fg_thread != me && AttachThreadInput(me, fg_thread, true).as_bool();
            let _ = SetForegroundWindow(hwnd);
            if attached {
                let _ = AttachThreadInput(me, fg_thread, false);
            }
            if GetForegroundWindow() != hwnd {
                // Last resort: a bare Alt tap unlocks SetForegroundWindow.
                tap_key(VK_MENU.0);
                let _ = SetForegroundWindow(hwnd);
            }
        }
    }

    pub fn focus(hwnds: &[i64]) {
        let Some(&first) = hwnds.first() else { return };
        let fg = unsafe { GetForegroundWindow() }.0 as isize as i64;
        match hwnds.iter().position(|&h| h == fg) {
            Some(i) if hwnds.len() > 1 => activate(hwnds[(i + 1) % hwnds.len()]),
            Some(_) => unsafe {
                let _ = ShowWindow(hwnd_of(fg), SW_MINIMIZE);
            },
            None => activate(first),
        }
    }

    pub fn launch(target: &str) -> Result<(), String> {
        let (file, params) = if target.to_ascii_lowercase().starts_with("shell:") {
            (HSTRING::from("explorer.exe"), Some(HSTRING::from(target)))
        } else {
            (HSTRING::from(target), None)
        };
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                &file,
                params.as_ref().map(|p| PCWSTR(p.as_ptr())).unwrap_or(PCWSTR::null()),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        // ShellExecute returns a value > 32 on success.
        if result.0 as isize > 32 {
            Ok(())
        } else {
            Err(format!("Couldn't open {target}"))
        }
    }

    pub fn close(hwnds: &[i64]) {
        for &h in hwnds {
            unsafe {
                let _ = PostMessageW(Some(hwnd_of(h)), WM_CLOSE, WPARAM(0), LPARAM(0));
            }
        }
    }

    fn tap_key(vk: u16) {
        let key = |flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT { wVk: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY(vk), dwFlags: flags, ..Default::default() },
            },
        };
        let inputs = [key(Default::default()), key(KEYEVENTF_KEYUP)];
        unsafe {
            SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
    }

    pub fn start_menu() {
        tap_key(VK_LWIN.0);
    }

    /// Presses Win + `vk` (e.g. Win+A for Quick Settings).
    pub fn win_hotkey(vk: u16) {
        use windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY;
        let key = |k: u16, flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(k), dwFlags: flags, ..Default::default() } },
        };
        let inputs = [
            key(VK_LWIN.0, Default::default()),
            key(vk, Default::default()),
            key(vk, KEYEVENTF_KEYUP),
            key(VK_LWIN.0, KEYEVENTF_KEYUP),
        ];
        unsafe {
            SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
    }

    /// Folders games are installed in. Launchers that live beside them are excluded below.
    const GAME_DIRS: [&str; 8] = [
        "\\steamapps\\common\\",
        "\\epic games\\",
        "\\riot games\\",
        "\\xboxgames\\",
        "\\gog galaxy\\games\\",
        "\\ubisoft game launcher\\games\\",
        "\\ea games\\",
        "\\battle.net\\games\\",
    ];
    const LAUNCHERS: [&str; 3] = ["\\epic games\\launcher\\", "\\riot client\\", "\\riotclientservices"];

    /// Should the island and dock step aside? True for exclusive fullscreen and presentations
    /// (Windows says so), borderless-fullscreen windows (Windows doesn't), and, with `games` on,
    /// any game in front even when windowed, so edge-scrolling the camera never pops the dock up.
    pub fn fullscreen_active(games: bool, extra: &[String]) -> bool {
        step_aside_reason(games, extra).is_some()
    }

    /// Why the overlays should step aside right now, if they should (also used for the log).
    pub fn step_aside_reason(games: bool, extra: &[String]) -> Option<String> {
        unsafe {
            if matches!(
                SHQueryUserNotificationState(),
                Ok(s) if s == QUNS_BUSY || s == QUNS_RUNNING_D3D_FULL_SCREEN || s == QUNS_PRESENTATION_MODE
            ) {
                return Some("Windows reports fullscreen or presentation".into());
            }
            let fg = GetForegroundWindow();
            if fg.is_invalid() {
                return None;
            }
            let pid = window_pid(fg);
            if pid == std::process::id()
                || matches!(class_name(fg).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
            {
                return None;
            }
            let exe = process_path(pid).map(|p| p.to_ascii_lowercase()).unwrap_or_default();
            let name = exe.rsplit('\\').next().unwrap_or(&exe).to_string();
            // The Windows shell draws full-screen, frameless surfaces of its own (desktop, Start,
            // search, lock screen, Alt+Tab); none of them is a game.
            if matches!(
                name.as_str(),
                "explorer.exe" | "shellexperiencehost.exe" | "startmenuexperiencehost.exe" | "searchhost.exe"
                    | "lockapp.exe" | "textinputhost.exe" | "applicationframehost.exe"
            ) {
                return None;
            }

            if covers_monitor(fg) && !IsZoomed(fg).as_bool() {
                let style = GetWindowLongPtrW(fg, GWL_STYLE) as u32;
                if style & WS_CAPTION.0 != WS_CAPTION.0 {
                    // Borderless fullscreen: games, video players, browser F11.
                    return Some(format!("borderless fullscreen: {name}"));
                }
            }

            if games && !exe.is_empty() {
                let in_games = GAME_DIRS.iter().any(|d| exe.contains(d)) && !LAUNCHERS.iter().any(|l| exe.contains(l));
                if in_games || extra.iter().any(|e| *e == name) {
                    return Some(format!("game: {name}"));
                }
            }
            None
        }
    }

    unsafe fn covers_monitor(hwnd: HWND) -> bool {
        use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
        use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return false;
        }
        let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoW(mon, &mut info).as_bool() {
            return false;
        }
        let m = info.rcMonitor;
        r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
    }

    /// `Some(previous appbar state)` while Isle has the taskbar hidden.
    static HIDDEN: Mutex<Option<u32>> = Mutex::new(None);

    fn taskbar_windows() -> Vec<HWND> {
        let mut out = Vec::new();
        unsafe {
            let own = std::process::id();
            let mut after: Option<HWND> = None;
            while let Ok(h) = FindWindowExW(None, after, w!("Shell_TrayWnd"), PCWSTR::null()) {
                if h.is_invalid() {
                    break;
                }
                if window_pid(h) != own {
                    out.push(h);
                    break;
                }
                after = Some(h);
            }
            let mut after: Option<HWND> = None;
            while let Ok(h) = FindWindowExW(None, after, w!("Shell_SecondaryTrayWnd"), PCWSTR::null()) {
                if h.is_invalid() {
                    break;
                }
                out.push(h);
                after = Some(h);
            }
        }
        out
    }

    fn appbar(tray: HWND) -> APPBARDATA {
        APPBARDATA { cbSize: std::mem::size_of::<APPBARDATA>() as u32, hWnd: tray, ..Default::default() }
    }

    /// While the taskbar is hidden, its previous appbar state is also written here, so a crash
    /// can't leave it hidden: the next launch reads it back and restores the taskbar.
    fn state_file() -> Option<std::path::PathBuf> {
        let base = std::env::var("LOCALAPPDATA").ok()?;
        Some(Path::new(&base).join("Isle").join("taskbar-state"))
    }

    fn apply_taskbar(bars: &[HWND], tray: HWND, appbar_state: u32, visible: bool) {
        unsafe {
            let mut abd = appbar(tray);
            abd.lParam = LPARAM(appbar_state as isize);
            SHAppBarMessage(ABM_SETSTATE, &mut abd);
            for &b in bars {
                let _ = ShowWindow(b, if visible { SW_SHOW } else { SW_HIDE });
            }
        }
    }

    pub fn set_taskbar_hidden(hidden: bool) {
        let mut state = HIDDEN.lock().unwrap();
        let bars = taskbar_windows();
        let Some(&tray) = bars.first() else { return };
        if hidden && state.is_none() {
            let prev = unsafe { SHAppBarMessage(ABM_GETSTATE, &mut appbar(tray)) as u32 };
            if let Some(file) = state_file() {
                if let Some(dir) = file.parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                let _ = std::fs::write(&file, prev.to_string());
            }
            // Auto-hide frees the strip the taskbar reserves; then hide the bar itself.
            apply_taskbar(&bars, tray, ABS_AUTOHIDE, false);
            *state = Some(prev);
        } else if !hidden {
            if let Some(prev) = state.take() {
                apply_taskbar(&bars, tray, prev, true);
                if let Some(file) = state_file() {
                    let _ = std::fs::remove_file(file);
                }
            }
        }
    }

    pub fn taskbar_hidden() -> bool {
        HIDDEN.lock().unwrap().is_some()
    }

    pub fn recover() {
        let Some(file) = state_file() else { return };
        let Ok(text) = std::fs::read_to_string(&file) else { return };
        let bars = taskbar_windows();
        if let (Ok(prev), Some(&tray)) = (text.trim().parse::<u32>(), bars.first()) {
            apply_taskbar(&bars, tray, prev, true);
        }
        let _ = std::fs::remove_file(file);
    }

    /// The dock's own appbar registration: (window, reserved height in px).
    static RESERVE: Mutex<Option<(isize, i32)>> = Mutex::new(None);
    const APPBAR_CALLBACK: u32 = WM_APP + 0x1A5;

    pub fn set_reserve(hwnd: isize, height: i32) {
        let mut reg = RESERVE.lock().unwrap();
        unsafe {
            if height <= 0 {
                if let Some((h, _)) = reg.take() {
                    let mut abd = appbar(HWND(h as *mut c_void));
                    SHAppBarMessage(ABM_REMOVE, &mut abd);
                }
                return;
            }
            if *reg == Some((hwnd, height)) {
                return;
            }
            let win = HWND(hwnd as *mut c_void);
            if reg.map(|(h, _)| h) != Some(hwnd) {
                let mut abd = appbar(win);
                abd.uCallbackMessage = APPBAR_CALLBACK;
                SHAppBarMessage(ABM_NEW, &mut abd);
            }
            // Bottom strip of the primary monitor (whose origin is 0,0).
            let (cx, cy) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
            let mut abd = appbar(win);
            abd.uEdge = ABE_BOTTOM;
            abd.rc = RECT { left: 0, top: cy - height, right: cx, bottom: cy };
            SHAppBarMessage(ABM_QUERYPOS, &mut abd);
            abd.rc.top = abd.rc.bottom - height;
            SHAppBarMessage(ABM_SETPOS, &mut abd);
            *reg = Some((hwnd, height));
        }
    }

    pub fn keep_taskbar_hidden() {
        if HIDDEN.lock().unwrap().is_none() {
            return;
        }
        for b in taskbar_windows() {
            unsafe {
                if IsWindowVisible(b).as_bool() {
                    let _ = ShowWindow(b, SW_HIDE);
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::{DockApp, DockPin};
    pub fn init_sta() {}
    pub fn running_apps() -> Vec<DockApp> { Vec::new() }
    pub fn taskbar_pins() -> Vec<DockPin> { Vec::new() }
    pub fn launcher_apps() -> Vec<super::LauncherApp> { Vec::new() }
    pub fn shell_display_name(_: &str) -> Option<String> { None }
    pub fn icon_data_url(_: &str, _: i32) -> Option<String> { None }
    pub fn activate(_: i64) {}
    pub fn focus(_: &[i64]) {}
    pub fn launch(_: &str) -> Result<(), String> { Err("unsupported".into()) }
    pub fn close(_: &[i64]) {}
    pub fn start_menu() {}
    pub fn fullscreen_active(_: bool, _: &[String]) -> bool { false }
    pub fn step_aside_reason(_: bool, _: &[String]) -> Option<String> { None }
    pub fn set_taskbar_hidden(_: bool) {}
    pub fn keep_taskbar_hidden() {}
    pub fn taskbar_hidden() -> bool { false }
    pub fn recover() {}
    pub fn set_reserve(_: isize, _: i32) {}
    pub fn win_hotkey(_: u16) {}
}
