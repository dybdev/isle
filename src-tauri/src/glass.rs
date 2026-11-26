//! Liquid glass: a live picture of what's behind an overlay, for the frontend to blur and lens.
//!
//! An overlay window can't ask Windows to blur just the shape it draws (only its whole
//! rectangle), so instead Isle copies the small patch of screen behind the island or dock about
//! 15 times a second and sends it to that window as a JPEG. To keep the copy from containing the
//! glass itself, the window is excluded from screen capture while glass is on (it stays visible
//! on the monitor, but not in screenshots, recordings or screen sharing).
//!
//! Emits `<label>://backdrop` with `{ url, x, y, w, h }` (CSS px within the window).

use std::collections::HashSet;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{Emitter, Manager, WebviewWindow};

use crate::window::{BackdropArea, Overlays};

/// Pixels (CSS) captured beyond the UI's edges, so the blur has something to pull in.
const MARGIN: f64 = 24.0;
/// Capture at this fraction of physical resolution: the glass is blurred anyway.
const SCALE: f64 = 0.5;
const FRAME: Duration = Duration::from_millis(66);

#[derive(Clone, Serialize)]
struct Backdrop {
    url: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

static ACTIVE: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn is_active(label: &str) -> bool {
    ACTIVE.lock().unwrap().as_ref().is_some_and(|s| s.contains(label))
}

/// Turns liquid glass on or off for the calling window.
#[tauri::command]
pub fn set_glass(window: WebviewWindow, enabled: bool) {
    let label = window.label().to_string();
    imp::exclude_from_capture(&window, enabled);

    let start = {
        let mut guard = ACTIVE.lock().unwrap();
        let set = guard.get_or_insert_with(HashSet::new);
        if enabled { set.insert(label.clone()) } else {
            set.remove(&label);
            false
        }
    };
    if !start {
        return;
    }

    thread::Builder::new()
        .name(format!("isle-glass-{label}"))
        .spawn(move || {
            let event = format!("{label}://backdrop");
            let mut last: Option<(BackdropArea, Instant)> = None;
            while is_active(&label) {
                let started = Instant::now();
                let area = window.app_handle().state::<Overlays>().get(&label).and_then(|h| h.backdrop_area(MARGIN));
                if let Some(a) = area {
                    // The screen behind changes constantly (video, scrolling): keep refreshing,
                    // but no faster than FRAME.
                    if let Some(url) = imp::capture_jpeg(a, SCALE) {
                        let _ = window.emit(&event, Backdrop { url, x: a.x, y: a.y, w: a.w, h: a.h });
                    }
                    last = Some((a, started));
                } else if last.is_some() {
                    last = None;
                }
                let spent = started.elapsed();
                thread::sleep(if area.is_some() { FRAME.saturating_sub(spent) } else { Duration::from_millis(120) });
            }
        })
        .expect("failed to start glass thread");
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;

    use base64::Engine;
    use tauri::WebviewWindow;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC,
        SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        HALFTONE, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};

    use crate::window::BackdropArea;

    pub fn exclude_from_capture(win: &WebviewWindow, on: bool) {
        if let Ok(raw) = win.hwnd() {
            unsafe {
                let _ = SetWindowDisplayAffinity(HWND(raw.0 as _), if on { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE });
            }
        }
    }

    /// Copies the screen area (scaled down) and encodes it as a JPEG data URL.
    pub fn capture_jpeg(a: BackdropArea, scale: f64) -> Option<String> {
        let dw = ((a.sw as f64 * scale).round() as i32).max(1);
        let dh = ((a.sh as f64 * scale).round() as i32).max(1);
        let mut pixels = vec![0u8; (dw * dh * 4) as usize];
        unsafe {
            let screen = GetDC(None);
            if screen.is_invalid() {
                return None;
            }
            let mem = CreateCompatibleDC(Some(screen));
            let bmp = CreateCompatibleBitmap(screen, dw, dh);
            let old = SelectObject(mem, bmp.into());
            SetStretchBltMode(mem, HALFTONE);
            let ok = StretchBlt(mem, 0, 0, dw, dh, Some(screen), a.sx, a.sy, a.sw, a.sh, SRCCOPY).as_bool();
            SelectObject(mem, old);

            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: dw,
                    biHeight: -dh,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let lines = if ok {
                GetDIBits(mem, bmp, 0, dh as u32, Some(pixels.as_mut_ptr() as *mut c_void), &mut info, DIB_RGB_COLORS)
            } else {
                0
            };
            let _ = DeleteObject(bmp.into());
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            if lines == 0 {
                return None;
            }
        }

        let mut out = Vec::with_capacity(16 * 1024);
        let enc = jpeg_encoder::Encoder::new(&mut out, 72);
        enc.encode(&pixels, dw as u16, dh as u16, jpeg_encoder::ColorType::Bgra).ok()?;
        Some(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(&out)))
    }
}

#[cfg(not(windows))]
mod imp {
    use crate::window::BackdropArea;
    use tauri::WebviewWindow;
    pub fn exclude_from_capture(_: &WebviewWindow, _: bool) {}
    pub fn capture_jpeg(_: BackdropArea, _: f64) -> Option<String> { None }
}
