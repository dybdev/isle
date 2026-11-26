//! COM / WinRT apartment setup for worker threads.

/// Joins the multithreaded apartment on the current thread. Safe to call more than once:
/// repeated calls return `S_FALSE`, which we ignore.
#[cfg(windows)]
pub fn ensure_mta() {
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

#[cfg(not(windows))]
pub fn ensure_mta() {}
