//! Overlay windows (the island at the top, the dock at the bottom): placement, Win32 extended
//! styles and click-through hit-testing.
//!
//! Each overlay is a fixed transparent canvas pinned to an edge of the primary monitor. The UI
//! inside it grows and shrinks in CSS, so the OS window never resizes. The frontend reports the
//! interactive rect; a background thread compares it with the cursor and turns click-through off
//! only while the cursor is over it. An empty rect (hidden UI) makes the whole window
//! click-through. The same thread watches the screen edge the overlay is pinned to and tells the
//! frontend when the cursor touches it, so a hidden overlay can slide back in.
//!
//! Per-window events: `<label>://hover` and `<label>://edge` (bool payloads).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Deserialize;
use tauri::{Emitter, PhysicalPosition, PhysicalSize, State, WebviewWindow, WindowEvent};

/// Extra margin (logical px) around the reported rect that still counts as "over" it, so the
/// cursor doesn't flicker in and out on the anti-aliased edge.
const HIT_SLOP: f64 = 4.0;

/// Depth of the reveal strip in logical pixels. Entering it never intercepts a click.
const EDGE_DEPTH: f64 = 8.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Anchor {
    Top,
    Bottom,
}

/// Static description of an overlay window.
#[derive(Debug, Clone, Copy)]
pub struct Spec {
    /// Logical width, or `None` to span the whole monitor.
    pub width: Option<f64>,
    /// Logical height.
    pub height: f64,
    pub anchor: Anchor,
    /// Half-width (logical px) of the reveal strip on the screen edge, centred on the window.
    pub edge_half_width: f64,
}

pub const ISLAND: Spec = Spec { width: Some(780.0), height: 340.0, anchor: Anchor::Top, edge_half_width: 190.0 };
pub const DOCK: Spec = Spec { width: None, height: 620.0, anchor: Anchor::Bottom, edge_half_width: 400.0 };

/// Interactive rect in CSS pixels, relative to the webview viewport.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct IslandRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Copy)]
struct Geometry {
    origin_x: f64,
    origin_y: f64,
    height_px: f64,
    width_px: f64,
    scale: f64,
    monitor_bottom: f64,
}

#[derive(Debug, Default)]
struct HitInner {
    rect: Option<IslandRect>,
    geometry: Option<Geometry>,
    /// A slider is being dragged: keep hover and clicks even if the cursor strays outside the
    /// rect until the button is released.
    grab: bool,
}

/// One cursor sample, classified against the reported rect and the reveal strip.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
struct Sample {
    /// Cursor is over the UI itself: drives hover.
    over: bool,
    /// Cursor is over the UI or the gap between it and its screen edge: the window takes clicks.
    capture: bool,
    /// Cursor is pressed against the screen edge next to the overlay.
    edge: bool,
}

/// Shared between the commands, window events and the hit-test thread of one overlay.
#[derive(Debug, Clone)]
pub struct HitTest {
    inner: Arc<Mutex<HitInner>>,
    spec: Spec,
}

impl HitTest {
    fn new(spec: Spec) -> Self {
        Self { inner: Arc::default(), spec }
    }

    fn set_geometry(&self, win: &WebviewWindow) {
        let (Ok(pos), Ok(size), Ok(scale)) = (win.outer_position(), win.outer_size(), win.scale_factor()) else {
            return;
        };
        let monitor_bottom = match win.primary_monitor() {
            Ok(Some(m)) => f64::from(m.position().y) + f64::from(m.size().height),
            _ => f64::from(pos.y) + f64::from(size.height),
        };
        self.inner.lock().unwrap().geometry = Some(Geometry {
            origin_x: pos.x as f64,
            origin_y: pos.y as f64,
            width_px: size.width as f64,
            height_px: size.height as f64,
            scale,
            monitor_bottom,
        });
    }

    fn sample(&self, cx: f64, cy: f64) -> Sample {
        let inner = self.inner.lock().unwrap();
        let Some(g) = inner.geometry else {
            return Sample::default();
        };
        if inner.grab {
            return Sample { over: true, capture: true, edge: false };
        }

        let center_x = g.origin_x + g.width_px / 2.0;
        let near_center = cx >= g.origin_x
            && cx < g.origin_x + g.width_px
            && (cx - center_x).abs() <= self.spec.edge_half_width * g.scale;
        let depth = 0.0..EDGE_DEPTH * g.scale;
        let edge = near_center
            && match self.spec.anchor {
                Anchor::Top => depth.contains(&(cy - g.origin_y)),
                Anchor::Bottom => {
                    let work_bottom = g.origin_y + g.height_px;
                    depth.contains(&(work_bottom - 1.0 - cy))
                        || depth.contains(&(g.monitor_bottom - 1.0 - cy))
                }
            };

        let Some(r) = inner.rect.filter(|r| r.width > 0.0 && r.height > 0.0) else {
            return Sample { edge, ..Sample::default() };
        };
        let left = g.origin_x + (r.x - HIT_SLOP) * g.scale;
        let right = g.origin_x + (r.x + r.width + HIT_SLOP) * g.scale;
        let top = g.origin_y + (r.y - HIT_SLOP) * g.scale;
        let bottom = g.origin_y + (r.y + r.height + HIT_SLOP) * g.scale;
        let in_x = cx >= left && cx <= right;

        // Include the strip between the screen edge and the UI so the cursor can travel from the
        // edge into it without falling through to the window below.
        let (cap_top, cap_bottom) = match self.spec.anchor {
            Anchor::Top => (g.origin_y, bottom),
            Anchor::Bottom => (top, g.origin_y + g.height_px),
        };

        Sample {
            over: in_x && cy >= top && cy <= bottom,
            capture: in_x && cy >= cap_top && cy <= cap_bottom,
            edge,
        }
    }
}

#[cfg(test)]
mod edge_tests {
    use super::{Geometry, HitTest, DOCK, ISLAND};

    #[test]
    fn island_reveal_is_click_through_and_bounded_by_its_display() {
        let hit = HitTest::new(ISLAND);
        hit.inner.lock().unwrap().geometry = Some(Geometry {
            origin_x: 570.0,
            origin_y: 0.0,
            width_px: 780.0,
            height_px: 340.0,
            scale: 1.0,
            monitor_bottom: 1080.0,
        });

        let edge = hit.sample(960.0, 7.0);
        assert!(edge.edge);
        assert!(!edge.capture);
        assert!(!hit.sample(960.0, -1.0).edge);
        assert!(!hit.sample(750.0, 0.0).edge);
    }

    #[test]
    fn dock_reveal_includes_the_edge_above_a_visible_taskbar() {
        let hit = HitTest::new(DOCK);
        hit.inner.lock().unwrap().geometry = Some(Geometry {
            origin_x: 0.0,
            origin_y: 412.0,
            width_px: 1920.0,
            height_px: 620.0,
            scale: 1.0,
            monitor_bottom: 1080.0,
        });

        assert!(hit.sample(960.0, 1030.0).edge);
        assert!(hit.sample(960.0, 1079.0).edge);
        assert!(!hit.sample(960.0, 1080.0).edge);
    }
}

/// Screen area behind an overlay's UI, for the liquid-glass backdrop: `s*` in physical screen
/// pixels to capture, `x/y/w/h` where that lands in the webview (CSS px).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BackdropArea {
    pub sx: i32,
    pub sy: i32,
    pub sw: i32,
    pub sh: i32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl HitTest {
    /// The reported rect grown by `margin` CSS px (blur needs pixels from just outside the
    /// shape), clamped to the window. `None` while the UI is hidden.
    pub fn backdrop_area(&self, margin: f64) -> Option<BackdropArea> {
        let inner = self.inner.lock().unwrap();
        let g = inner.geometry?;
        let r = inner.rect.filter(|r| r.width > 0.0 && r.height > 0.0)?;
        let max_w = g.width_px / g.scale;
        let max_h = g.height_px / g.scale;
        let x = (r.x - margin).max(0.0);
        let y = (r.y - margin).max(0.0);
        let w = (r.x + r.width + margin).min(max_w) - x;
        let h = (r.y + r.height + margin).min(max_h) - y;
        if w < 2.0 || h < 2.0 {
            return None;
        }
        Some(BackdropArea {
            sx: (g.origin_x + x * g.scale).round() as i32,
            sy: (g.origin_y + y * g.scale).round() as i32,
            sw: (w * g.scale).round() as i32,
            sh: (h * g.scale).round() as i32,
            x,
            y,
            w,
            h,
        })
    }
}

/// All overlays by window label.
#[derive(Debug, Default)]
pub struct Overlays(Mutex<HashMap<String, HitTest>>);

impl Overlays {
    pub fn get(&self, label: &str) -> Option<HitTest> {
        self.0.lock().unwrap().get(label).cloned()
    }
}

/// Called by the frontend whenever its interactive rect changes (including every animation
/// frame while it morphs).
#[tauri::command]
pub fn report_bounds(window: WebviewWindow, rect: IslandRect, overlays: State<'_, Overlays>) {
    if let Some(hit) = overlays.get(window.label()) {
        hit.inner.lock().unwrap().rect = Some(rect);
    }
}

/// Called by the frontend when a drag starts (true) and ends (false).
#[tauri::command]
pub fn set_grab(window: WebviewWindow, active: bool, overlays: State<'_, Overlays>) {
    if let Some(hit) = overlays.get(window.label()) {
        hit.inner.lock().unwrap().grab = active;
    }
}

/// Lets the overlay take keyboard focus (true) while a text field in it is in use, e.g. the
/// launcher search or a new reminder; false gives focus back to whatever you were using.
#[tauri::command]
pub fn set_keyboard_focus(window: WebviewWindow, enable: bool) {
    #[cfg(windows)]
    set_no_activate(&window, !enable);
    if enable {
        let _ = window.set_focus();
    }
}

#[cfg(windows)]
fn set_no_activate(win: &WebviewWindow, on: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE};
    let Ok(raw) = win.hwnd() else { return };
    let hwnd = HWND(raw.0 as _);
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let ex = if on { ex | WS_EX_NOACTIVATE.0 as isize } else { ex & !(WS_EX_NOACTIVATE.0 as isize) };
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex);
    }
}

/// Places the window, applies Win32 styles, enables click-through, shows it and starts its
/// hit-test thread.
pub fn install(win: WebviewWindow, spec: Spec, overlays: &Overlays) -> tauri::Result<()> {
    let hit = HitTest::new(spec);
    overlays.0.lock().unwrap().insert(win.label().to_string(), hit.clone());

    place(&win, spec)?;
    #[cfg(windows)]
    apply_win32_styles(&win);
    win.set_ignore_cursor_events(true)?;
    win.show()?;
    hit.set_geometry(&win);

    // Keep the cached geometry current if the window moves or DPI changes.
    let win_for_events = win.clone();
    let hit_for_events = hit.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => hit_for_events.set_geometry(&win_for_events),
        WindowEvent::ScaleFactorChanged { .. } => {
            let _ = place(&win_for_events, spec);
            hit_for_events.set_geometry(&win_for_events);
        }
        _ => {}
    });

    spawn_hit_test(win, hit);
    Ok(())
}

/// Top overlays sit on the monitor's top edge; bottom overlays sit on the bottom of the work
/// area, i.e. just above the Windows taskbar when it is showing and on the screen edge otherwise.
fn place(win: &WebviewWindow, spec: Spec) -> tauri::Result<()> {
    let Some(monitor) = win.primary_monitor()? else {
        return Ok(());
    };
    let scale = monitor.scale_factor();
    let mpos = monitor.position();
    let msize = monitor.size();
    let width = spec
        .width
        .map(|w| ((w * scale).round() as u32).min(msize.width))
        .unwrap_or(msize.width);
    let height = (spec.height * scale).round() as u32;
    let x = mpos.x + (msize.width as i32 - width as i32) / 2;
    let y = match spec.anchor {
        Anchor::Top => mpos.y,
        // Replacing the taskbar: sit on the screen edge (the dock reserves its own strip).
        // Otherwise sit just above the Windows taskbar.
        Anchor::Bottom if crate::apps::taskbar_hidden() => mpos.y + msize.height as i32 - height as i32,
        Anchor::Bottom => work_area_bottom().unwrap_or(mpos.y + msize.height as i32) - height as i32,
    };
    win.set_size(PhysicalSize::new(width, height))?;
    win.set_position(PhysicalPosition::new(x, y))?;
    Ok(())
}

/// Bottom of the primary monitor's work area in physical pixels.
#[cfg(windows)]
pub fn work_area_bottom() -> Option<i32> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPI_GETWORKAREA, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS};
    let mut r = RECT::default();
    unsafe {
        SystemParametersInfoW(SPI_GETWORKAREA, 0, Some(&mut r as *mut RECT as *mut _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)).ok()?;
    }
    Some(r.bottom)
}

#[cfg(not(windows))]
pub fn work_area_bottom() -> Option<i32> {
    None
}

/// `WS_EX_TOOLWINDOW` hides the window from Alt+Tab; `WS_EX_NOACTIVATE` stops a click on the
/// overlay from stealing focus from games and the app you're using.
#[cfg(windows)]
fn apply_win32_styles(win: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, HWND_TOPMOST,
        SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_EX_APPWINDOW,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    let Ok(raw) = win.hwnd() else { return };
    // Tauri may link a different `windows` crate version, so rebuild the handle from the raw pointer.
    let hwnd = HWND(raw.0 as _);
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let ex = (ex | WS_EX_TOOLWINDOW.0 as isize | WS_EX_NOACTIVATE.0 as isize)
            & !(WS_EX_APPWINDOW.0 as isize);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex);
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

#[cfg(windows)]
fn cursor_position() -> Option<(f64, f64)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut p = POINT::default();
    unsafe { GetCursorPos(&mut p).ok()? };
    Some((p.x as f64, p.y as f64))
}

#[cfg(not(windows))]
fn cursor_position() -> Option<(f64, f64)> {
    None
}

#[cfg(windows)]
fn reassert_topmost(win: &WebviewWindow, show: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
    };
    if let Ok(raw) = win.hwnd() {
        let mut flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
        if show {
            flags |= SWP_SHOWWINDOW;
        }
        unsafe {
            let _ = SetWindowPos(
                HWND(raw.0 as _),
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                flags,
            );
        }
    }
}

#[cfg(not(windows))]
fn reassert_topmost(_win: &WebviewWindow, _show: bool) {}

/// Shows an explicitly requested overlay without moving keyboard focus from the current app.
pub fn reveal(win: &WebviewWindow) {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};

        if let Ok(raw) = win.hwnd() {
            unsafe {
                let _ = ShowWindow(HWND(raw.0 as _), SW_SHOWNOACTIVATE);
            }
        }
        reassert_topmost(win, true);
    }
    #[cfg(not(windows))]
    let _ = win.show();
}

/// ~60 Hz cursor check. Toggles click-through and tells the frontend when hover or the edge
/// reveal strip changes. Bottom overlays also follow the work area (taskbar shown/hidden).
fn spawn_hit_test(win: WebviewWindow, hit: HitTest) {
    let hover_event = format!("{}://hover", win.label());
    let edge_event = format!("{}://edge", win.label());
    thread::Builder::new()
        .name(format!("isle-hit-{}", win.label()))
        .spawn(move || {
            let mut last = Sample::default();
            let mut tick: u32 = 0;
            let mut work_bottom = (work_area_bottom(), crate::apps::taskbar_hidden());
            loop {
                thread::sleep(Duration::from_millis(16));
                tick = tick.wrapping_add(1);

                let now = cursor_position().map(|(x, y)| hit.sample(x, y)).unwrap_or_default();
                if now.capture != last.capture {
                    let _ = win.set_ignore_cursor_events(!now.capture);
                }
                if now.over != last.over {
                    let _ = win.emit(&hover_event, now.over);
                }
                if now.edge != last.edge {
                    let _ = win.emit(&edge_event, now.edge);
                }
                last = now;

                if tick % 60 == 0 && hit.spec.anchor == Anchor::Bottom {
                    let wb = (work_area_bottom(), crate::apps::taskbar_hidden());
                    if wb != work_bottom {
                        work_bottom = wb;
                        let _ = place(&win, hit.spec);
                    }
                }

                // Windows can drop topmost windows behind the Start menu or taskbar; re-assert ~every 2 s.
                if tick % 120 == 0 && !now.capture {
                    reassert_topmost(&win, false);
                }
            }
        })
        .expect("failed to start hit-test thread");
}
