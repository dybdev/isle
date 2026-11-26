//! System tray host: shows other apps' notification-area icons (Discord, Steam, OneDrive…)
//! in the dock while it replaces the Windows taskbar.
//!
//! Windows 11 draws its tray in XAML, so the icons can't be read from Explorer. Instead Isle
//! becomes the tray, the way other taskbar replacements do: it registers its own hidden
//! `Shell_TrayWnd` window above Explorer's, so `Shell_NotifyIcon` calls reach Isle first, then
//! broadcasts `TaskbarCreated` so running apps re-register their icons. Every message is also
//! forwarded to Explorer's real tray window, so Windows keeps working exactly as before (and
//! nothing is lost when Isle quits).
//!
//! Emits `tray://icons` with the visible icons whenever they change.

use serde::Serialize;
use tauri::AppHandle;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayItem {
    pub id: String,
    pub tooltip: String,
    /// PNG data URL.
    pub icon: Option<String>,
}

#[tauri::command]
pub fn tray_items() -> Vec<TrayItem> {
    imp::items()
}

/// Forwards a click on a tray icon in the dock to the app that owns it.
/// `button`: "left", "right" or "double".
#[tauri::command]
pub fn tray_click(id: String, button: String) {
    imp::click(&id, &button);
}

/// Starts or stops hosting the tray (on while the dock replaces the taskbar).
#[tauri::command]
pub fn set_tray_host(app: AppHandle, enabled: bool) {
    imp::set_enabled(app, enabled);
}

/// Stops hosting; called on exit so apps talk to Explorer directly again.
pub fn shutdown() {
    imp::stop();
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Mutex, OnceLock};
    use std::thread;

    use base64::Engine;
    use tauri::{AppHandle, Emitter};
    use windows::core::{w, GUID, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER,
        BI_RGB, DIB_RGB_COLORS, HBITMAP,
    };
    use windows::Win32::System::DataExchange::COPYDATASTRUCT;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        AllowSetForegroundWindow, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW,
        FindWindowExW, GetCursorPos, GetIconInfo, GetMessageW, GetWindowThreadProcessId, IsWindow,
        KillTimer, PostMessageW, PostQuitMessage, RegisterClassW, RegisterWindowMessageW, SendMessageTimeoutW,
        SetTimer, SetWindowPos, TranslateMessage, HICON, HWND_MESSAGE,
        HWND_TOPMOST, ICONINFO, MSG, SMTO_ABORTIFHUNG, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        WM_CLOSE, WM_CONTEXTMENU, WM_COPYDATA, WM_DESTROY, WM_LBUTTONDBLCLK, WM_LBUTTONDOWN,
        WM_LBUTTONUP, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_TIMER, WM_USER, WNDCLASSW, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST, WS_POPUP,
    };

    use super::TrayItem;
    use crate::events;

    const SIGNATURE: u32 = 0x3475_3423;
    const NIM_ADD: u32 = 0;
    const NIM_MODIFY: u32 = 1;
    const NIM_DELETE: u32 = 2;
    const NIM_SETVERSION: u32 = 4;
    const NIF_MESSAGE: u32 = 0x01;
    const NIF_ICON: u32 = 0x02;
    const NIF_TIP: u32 = 0x04;
    const NIF_STATE: u32 = 0x08;
    const NIF_GUID: u32 = 0x20;
    const NIS_HIDDEN: u32 = 0x01;
    /// NIN_SELECT: sent after a left click to version-4 icons.
    const NIN_SELECT: u32 = WM_USER;
    const TIMER_ID: usize = 1;
    /// Re-asks apps to register a couple of times after start-up: when Explorer happens to raise
    /// its tray window mid-reply, that app's icon lands there instead, and the next round gets it.
    const RENOTIFY_TIMER: usize = 2;
    static RENOTIFY_LEFT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

    /// Shell's cross-bitness NOTIFYICONDATAW: handles are 32-bit on the wire.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NotifyIconData32 {
        cb_size: u32,
        hwnd: u32,
        uid: u32,
        flags: u32,
        callback: u32,
        hicon: u32,
        tip: [u16; 128],
        state: u32,
        state_mask: u32,
        info: [u16; 256],
        version: u32,
        info_title: [u16; 64],
        info_flags: u32,
        guid: GUID,
        balloon_icon: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct ShellTrayData {
        signature: u32,
        message: u32,
        nid: NotifyIconData32,
    }

    struct Icon {
        owner: u32,
        uid: u32,
        guid: Option<GUID>,
        callback: u32,
        version: u32,
        tip: String,
        hicon: u32,
        png: Option<String>,
        hidden: bool,
    }

    impl Icon {
        fn id(&self) -> String {
            match self.guid {
                Some(g) => format!("{g:?}"),
                None => format!("{:x}-{}", self.owner, self.uid),
            }
        }
    }

    struct Host {
        app: AppHandle,
        hwnd: isize,
        icons: Vec<Icon>,
        last: Vec<TrayItem>,
    }

    static HOST: Mutex<Option<Host>> = Mutex::new(None);
    /// True from `start` until the host thread exits.
    static RUNNING: AtomicBool = AtomicBool::new(false);
    static CLASS: OnceLock<u16> = OnceLock::new();

    pub fn items() -> Vec<TrayItem> {
        HOST.lock().unwrap().as_ref().map(|h| h.last.clone()).unwrap_or_default()
    }

    pub fn set_enabled(app: AppHandle, enabled: bool) {
        if enabled {
            start(app);
        } else {
            stop();
        }
    }

    fn start(app: AppHandle) {
        if RUNNING.swap(true, Ordering::SeqCst) {
            return;
        }
        thread::Builder::new()
            .name("isle-tray".into())
            .spawn(move || unsafe { run(app) })
            .expect("failed to start tray thread");
    }

    pub fn stop() {
        let hwnd = HOST.lock().unwrap().as_ref().map(|h| h.hwnd);
        if let Some(h) = hwnd {
            unsafe {
                let _ = PostMessageW(Some(HWND(h as *mut c_void)), WM_CLOSE, WPARAM(0), LPARAM(0));
            }
        }
    }

    unsafe fn run(app: AppHandle) {
        host_thread(app);
        RUNNING.store(false, Ordering::SeqCst);
    }

    unsafe fn host_thread(app: AppHandle) {
        let Ok(module) = GetModuleHandleW(None) else { return };
        let class = *CLASS.get_or_init(|| {
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wndproc),
                hInstance: module.into(),
                lpszClassName: w!("Shell_TrayWnd"),
                ..Default::default()
            };
            RegisterClassW(&wc)
        });
        if class == 0 {
            return;
        }
        let Ok(hwnd) = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
            w!("Shell_TrayWnd"),
            w!(""),
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(module.into()),
            None,
        ) else {
            return;
        };
        *HOST.lock().unwrap() = Some(Host { app, hwnd: hwnd.0 as isize, icons: Vec::new(), last: Vec::new() });
        keep_on_top(hwnd);
        SetTimer(Some(hwnd), TIMER_ID, 200, None);

        // Ask every running app to (re-)add its icons; they now reach this window first.
        // Not a broadcast: Explorer would get it too, re-raise its own tray window above ours and
        // catch the apps' replies. Message-only windows (common for tray icons) get it as well.
        let created = RegisterWindowMessageW(w!("TaskbarCreated"));
        notify_apps(created, hwnd);
        RENOTIFY_LEFT.store(2, Ordering::SeqCst);
        SetTimer(Some(hwnd), RENOTIFY_TIMER, 2500, None);

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        let host = HOST.lock().unwrap().take();
        if let Some(h) = host {
            let _ = h.app.emit(events::TRAY, Vec::<TrayItem>::new());
        }
    }

    /// Posts `TaskbarCreated` to every top-level and message-only window except Explorer's and
    /// this host window (Isle's own tray icon re-registers too).
    unsafe fn notify_apps(created: u32, host: HWND) {
        let mut skip = Vec::new();
        if let Some(tray) = explorer_tray() {
            let mut pid = 0u32;
            GetWindowThreadProcessId(tray, Some(&mut pid));
            skip.push(pid);
        }
        for parent in [None, Some(HWND_MESSAGE)] {
            let mut after: Option<HWND> = None;
            let mut count = 0usize;
            while let Ok(h) = FindWindowExW(parent, after, PCWSTR::null(), PCWSTR::null()) {
                if h.is_invalid() || count > 20_000 {
                    break;
                }
                let mut pid = 0u32;
                GetWindowThreadProcessId(h, Some(&mut pid));
                if h != host && !skip.contains(&pid) {
                    let _ = PostMessageW(Some(h), created, WPARAM(0), LPARAM(0));
                }
                after = Some(h);
                count += 1;
            }
        }
    }

    fn own_pid() -> u32 {
        std::process::id()
    }

    /// Explorer's real tray window (skipping ours).
    unsafe fn explorer_tray() -> Option<HWND> {
        let mut after: Option<HWND> = None;
        while let Ok(h) = FindWindowExW(None, after, w!("Shell_TrayWnd"), PCWSTR::null()) {
            if h.is_invalid() {
                break;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, Some(&mut pid));
            if pid != own_pid() {
                return Some(h);
            }
            after = Some(h);
        }
        None
    }

    unsafe fn keep_on_top(hwnd: HWND) {
        let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    unsafe fn forward(msg: u32, wparam: WPARAM, lparam: LPARAM) -> Option<LRESULT> {
        let target = explorer_tray()?;
        let mut result = 0usize;
        let ok = SendMessageTimeoutW(target, msg, wparam, lparam, SMTO_ABORTIFHUNG, 3000, Some(&mut result));
        (ok.0 != 0).then_some(LRESULT(result as isize))
    }

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_COPYDATA => {
                let cds = &*(lparam.0 as *const COPYDATASTRUCT);
                if log_enabled() {
                    let sig = if cds.cbData >= 8 && !cds.lpData.is_null() { *(cds.lpData as *const u32) } else { 0 };
                    let msg = if cds.cbData >= 8 && !cds.lpData.is_null() { *(cds.lpData as *const u32).add(1) } else { 0 };
                    eprintln!("[tray] COPYDATA from={} dwData={} cb={} sig={sig:#x} msg={msg}", owner_exe(wparam.0 as u32), cds.dwData, cds.cbData);
                }
                let ours = if cds.dwData == 1 { Some(handle_notify(cds)) } else { None };
                // Always let Explorer see it too (app bars, icon rects, its own copy of the icons).
                let theirs = forward(msg, wparam, lparam);
                // Explorer re-raises its own tray window while handling some of these, which would
                // send the app's very next call (e.g. the re-add after a remove) past Isle.
                keep_on_top(hwnd);
                match ours {
                    Some(ok) => LRESULT(ok as isize),
                    None => theirs.unwrap_or(LRESULT(0)),
                }
            }
            WM_TIMER if wparam.0 == RENOTIFY_TIMER => {
                keep_on_top(hwnd);
                notify_apps(RegisterWindowMessageW(w!("TaskbarCreated")), hwnd);
                if RENOTIFY_LEFT.fetch_sub(1, Ordering::SeqCst) <= 1 {
                    let _ = KillTimer(Some(hwnd), RENOTIFY_TIMER);
                } else {
                    SetTimer(Some(hwnd), RENOTIFY_TIMER, 3500, None);
                }
                LRESULT(0)
            }
            WM_TIMER => {
                keep_on_top(hwnd);
                prune_dead();
                LRESULT(0)
            }
            WM_CLOSE => {
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                LRESULT(0)
            }
            m if m >= WM_USER => {
                let r = forward(msg, wparam, lparam).unwrap_or(LRESULT(0));
                keep_on_top(hwnd);
                r
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    fn wide(buf: &[u16]) -> String {
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..end])
    }

    unsafe fn handle_notify(cds: &COPYDATASTRUCT) -> bool {
        if cds.lpData.is_null() || (cds.cbData as usize) < 8 {
            return false;
        }
        // Copy what was sent into a zeroed full-size struct (older apps send less).
        let mut data: ShellTrayData = std::mem::zeroed();
        let n = (cds.cbData as usize).min(std::mem::size_of::<ShellTrayData>());
        std::ptr::copy_nonoverlapping(cds.lpData as *const u8, &mut data as *mut ShellTrayData as *mut u8, n);
        if data.signature != SIGNATURE {
            return false;
        }
        let nid = data.nid;
        if log_enabled() {
            eprintln!(
                "[tray] msg={} app={} hwnd={:#x} uid={} flags={:#x} hicon={:#x} ver={} state={:#x}/{:#x} tip={:?}",
                data.message, owner_exe(nid.hwnd), nid.hwnd, nid.uid, nid.flags, nid.hicon, nid.version,
                nid.state, nid.state_mask, wide(&nid.tip)
            );
        }

        let mut guard = HOST.lock().unwrap();
        let Some(host) = guard.as_mut() else { return false };
        let by_guid = nid.flags & NIF_GUID != 0;
        let pos = host.icons.iter().position(|i| {
            if by_guid {
                i.guid == Some(nid.guid)
            } else {
                i.guid.is_none() && i.owner == nid.hwnd && i.uid == nid.uid
            }
        });

        let ok = match data.message {
            NIM_ADD | NIM_MODIFY => {
                let index = match (pos, data.message) {
                    (Some(i), _) => i,
                    // Not seen yet: an add, or an update for an icon registered before Isle started
                    // hosting (adopted when it carries an icon handle).
                    (None, m) if m == NIM_ADD || nid.flags & NIF_ICON != 0 || nid.hicon != 0 => {
                        host.icons.push(Icon {
                            owner: nid.hwnd,
                            uid: nid.uid,
                            guid: by_guid.then_some(nid.guid),
                            callback: 0,
                            version: 0,
                            tip: String::new(),
                            hicon: 0,
                            png: None,
                            hidden: false,
                        });
                        host.icons.len() - 1
                    }
                    (None, _) => return false,
                };
                let adopted = pos.is_none() && data.message == NIM_MODIFY;
                let icon = &mut host.icons[index];
                if adopted {
                    icon.callback = nid.callback;
                    icon.tip = wide(&nid.tip);
                    if nid.hicon != 0 {
                        icon.hicon = nid.hicon;
                        icon.png = icon_png(nid.hicon);
                    }
                }
                icon.owner = nid.hwnd;
                icon.uid = nid.uid;
                if nid.flags & NIF_MESSAGE != 0 {
                    icon.callback = nid.callback;
                }
                if nid.flags & NIF_TIP != 0 {
                    icon.tip = wide(&nid.tip);
                }
                if nid.flags & NIF_ICON != 0 && nid.hicon != icon.hicon {
                    icon.hicon = nid.hicon;
                    icon.png = icon_png(nid.hicon);
                } else if nid.flags & NIF_ICON != 0 && icon.png.is_none() {
                    icon.png = icon_png(nid.hicon);
                }
                if nid.flags & NIF_STATE != 0 && nid.state_mask & NIS_HIDDEN != 0 {
                    icon.hidden = nid.state & NIS_HIDDEN != 0;
                }
                true
            }
            NIM_DELETE => match pos {
                Some(i) => {
                    host.icons.remove(i);
                    true
                }
                // Explorer still knows this icon (it was added before Isle started hosting), so
                // the removal succeeds there; report success, or apps skip their re-add.
                None => true,
            },
            NIM_SETVERSION => match pos {
                Some(i) => {
                    host.icons[i].version = nid.version;
                    true
                }
                None => false,
            },
            _ => true,
        };
        publish(host);
        ok
    }

    /// Set ISLE_TRAY_LOG=1 to print every tray message to stderr (diagnostics).
    fn log_enabled() -> bool {
        static ON: OnceLock<bool> = OnceLock::new();
        *ON.get_or_init(|| std::env::var_os("ISLE_TRAY_LOG").is_some())
    }

    fn owner_exe(hwnd: u32) -> String {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
        unsafe {
            let mut pid = 0u32;
            GetWindowThreadProcessId(HWND(hwnd as usize as *mut c_void), Some(&mut pid));
            let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return format!("pid {pid}") };
            let mut buf = [0u16; 512];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, windows::core::PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(h);
            if !ok {
                return format!("pid {pid}");
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            path.rsplit(['\\', '/']).next().unwrap_or(&path).to_string()
        }
    }

    fn publish(host: &mut Host) {
        if log_enabled() {
            eprintln!("[tray] icons={} shown={}", host.icons.len(), host.icons.iter().filter(|i| !i.hidden && i.png.is_some()).count());
        }
        let items: Vec<TrayItem> = host
            .icons
            .iter()
            .filter(|i| !i.hidden && i.png.is_some())
            .map(|i| TrayItem { id: i.id(), tooltip: i.tip.clone(), icon: i.png.clone() })
            .collect();
        if items != host.last {
            host.last = items.clone();
            let _ = host.app.emit(events::TRAY, items);
        }
    }

    /// Drops icons whose owner window is gone (app crashed without removing them).
    fn prune_dead() {
        let mut guard = HOST.lock().unwrap();
        let Some(host) = guard.as_mut() else { return };
        let before = host.icons.len();
        host.icons.retain(|i| unsafe { IsWindow(Some(HWND(i.owner as usize as *mut c_void))).as_bool() });
        if host.icons.len() != before {
            publish(host);
        }
    }

    pub fn click(id: &str, button: &str) {
        let (owner, uid, callback, version) = {
            let guard = HOST.lock().unwrap();
            let Some(icon) = guard.as_ref().and_then(|h| h.icons.iter().find(|i| i.id() == id)) else {
                return;
            };
            (icon.owner, icon.uid, icon.callback, icon.version)
        };
        if callback == 0 {
            return;
        }
        unsafe {
            let hwnd = HWND(owner as usize as *mut c_void);
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            // Let the app bring its menu or window to the front.
            let _ = AllowSetForegroundWindow(pid);

            let mut pt = POINT::default();
            let _ = GetCursorPos(&mut pt);
            let send = |m: u32| {
                let (wp, lp) = if version >= 4 {
                    let xy = ((pt.y as u16 as u32) << 16) | (pt.x as u16 as u32);
                    (WPARAM(xy as usize), LPARAM((((uid & 0xFFFF) << 16) | (m & 0xFFFF)) as isize))
                } else {
                    (WPARAM(uid as usize), LPARAM(m as isize))
                };
                let _ = PostMessageW(Some(hwnd), callback, wp, lp);
            };
            match button {
                "right" => {
                    send(WM_RBUTTONDOWN);
                    send(WM_RBUTTONUP);
                    if version >= 4 {
                        send(WM_CONTEXTMENU);
                    }
                }
                "double" => {
                    send(WM_LBUTTONDBLCLK);
                    send(WM_LBUTTONUP);
                }
                _ => {
                    send(WM_LBUTTONDOWN);
                    send(WM_LBUTTONUP);
                    if version >= 4 {
                        send(NIN_SELECT);
                    }
                }
            }
        }
    }

    /// Renders a tray HICON (owned by another process, but USER handles are global) to PNG.
    unsafe fn icon_png(handle: u32) -> Option<String> {
        if handle == 0 {
            return None;
        }
        let mut info = ICONINFO::default();
        GetIconInfo(HICON(handle as usize as *mut c_void), &mut info).ok()?;
        let color = info.hbmColor;
        let mask = info.hbmMask;
        let result = if color.is_invalid() { None } else { render(color, mask) };
        if !color.is_invalid() {
            let _ = DeleteObject(color.into());
        }
        if !mask.is_invalid() {
            let _ = DeleteObject(mask.into());
        }
        result
    }

    unsafe fn bits(bmp: HBITMAP, w: i32, h: i32) -> Option<Vec<u8>> {
        let mut bi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (w * h * 4) as usize];
        let hdc = GetDC(None);
        let lines = GetDIBits(hdc, bmp, 0, h as u32, Some(buf.as_mut_ptr() as *mut c_void), &mut bi, DIB_RGB_COLORS);
        ReleaseDC(None, hdc);
        (lines != 0).then_some(buf)
    }

    unsafe fn render(color: HBITMAP, mask: HBITMAP) -> Option<String> {
        let mut bm = BITMAP::default();
        if GetObjectW(color.into(), std::mem::size_of::<BITMAP>() as i32, Some(&mut bm as *mut BITMAP as *mut c_void)) == 0 {
            return None;
        }
        let (w, h) = (bm.bmWidth, bm.bmHeight);
        if w <= 0 || h <= 0 || w > 256 || h > 256 {
            return None;
        }
        let mut px = bits(color, w, h)?;
        let has_alpha = px.chunks_exact(4).any(|p| p[3] != 0);
        let mask_px = if has_alpha || mask.is_invalid() { None } else { bits(mask, w, h) };

        for (i, p) in px.chunks_exact_mut(4).enumerate() {
            let a = if has_alpha {
                p[3]
            } else if let Some(m) = &mask_px {
                // Mask: white = transparent.
                if m[i * 4] > 127 { 0 } else { 255 }
            } else {
                255
            };
            let (b, g, r) = (p[0], p[1], p[2]);
            p[0] = r;
            p[1] = g;
            p[2] = b;
            p[3] = a;
        }

        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, w as u32, h as u32);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut writer = enc.write_header().ok()?;
            writer.write_image_data(&px).ok()?;
        }
        Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&out)))
    }
}

#[cfg(not(windows))]
mod imp {
    use super::TrayItem;
    use tauri::AppHandle;
    pub fn items() -> Vec<TrayItem> { Vec::new() }
    pub fn set_enabled(_: AppHandle, _: bool) {}
    pub fn stop() {}
    pub fn click(_: &str, _: &str) {}
}
