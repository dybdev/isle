//! Quick controls for the island's Controls tab and the settings window: microphone mute,
//! light/dark mode, lock, screenshot, show desktop, task view and launch at startup.

use crate::com;

/// Default communications microphone muted? `None` when there is no microphone.
#[tauri::command]
pub async fn mic_muted() -> Option<bool> {
    tauri::async_runtime::spawn_blocking(|| {
        com::ensure_mta();
        imp::mic_muted()
    })
    .await
    .ok()
    .flatten()
}

/// Toggles the microphone mute and returns the new state.
#[tauri::command]
pub async fn toggle_mic() -> Option<bool> {
    tauri::async_runtime::spawn_blocking(|| {
        com::ensure_mta();
        imp::toggle_mic()
    })
    .await
    .ok()
    .flatten()
}

/// Apps and Windows use the dark theme.
#[tauri::command]
pub fn dark_mode() -> bool {
    imp::dark_mode()
}

/// Switches apps and Windows between light and dark (the Personalization > Colors setting).
#[tauri::command]
pub fn set_dark_mode(dark: bool) {
    imp::set_dark_mode(dark);
}

/// One-shot actions: "show_desktop", "screenshot", "lock", "task_view".
#[tauri::command]
pub fn system_action(action: String) {
    imp::action(&action);
}

/// Isle starts when you sign in to Windows.
#[tauri::command]
pub fn autostart() -> bool {
    imp::autostart()
}

#[tauri::command]
pub fn set_autostart(enabled: bool) -> Result<(), String> {
    imp::set_autostart(enabled)
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;

    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eCapture, eCommunications, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    use windows::Win32::System::Registry::{
        RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_DWORD, REG_SZ,
        RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
    };
    use windows::Win32::System::Shutdown::LockWorkStation;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_LSHIFT,
        VK_LWIN, VK_TAB,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE,
    };

    fn mic() -> Option<IAudioEndpointVolume> {
        unsafe {
            let e: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
            let device = e.GetDefaultAudioEndpoint(eCapture, eCommunications).ok()?;
            device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok()
        }
    }

    pub fn mic_muted() -> Option<bool> {
        unsafe { mic()?.GetMute().ok().map(|b| b.as_bool()) }
    }

    pub fn toggle_mic() -> Option<bool> {
        let ep = mic()?;
        unsafe {
            let next = !ep.GetMute().ok()?.as_bool();
            ep.SetMute(next, std::ptr::null()).ok()?;
            Some(next)
        }
    }

    const PERSONALIZE: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");
    const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");

    fn read_dword(key: PCWSTR, name: PCWSTR) -> Option<u32> {
        let mut value = 0u32;
        let mut size = 4u32;
        let err = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, key, name, RRF_RT_REG_DWORD, None, Some(&mut value as *mut u32 as *mut c_void), Some(&mut size))
        };
        err.is_ok().then_some(value)
    }

    fn write_dword(key: PCWSTR, name: PCWSTR, value: u32) {
        unsafe {
            let _ = RegSetKeyValueW(HKEY_CURRENT_USER, key, name, REG_DWORD.0, Some(&value as *const u32 as *const c_void), 4);
        }
    }

    pub fn dark_mode() -> bool {
        read_dword(PERSONALIZE, w!("AppsUseLightTheme")).map(|v| v == 0).unwrap_or(false)
    }

    pub fn set_dark_mode(dark: bool) {
        let light = if dark { 0 } else { 1 };
        write_dword(PERSONALIZE, w!("AppsUseLightTheme"), light);
        write_dword(PERSONALIZE, w!("SystemUsesLightTheme"), light);
        // Tell running apps and the shell to re-read the theme.
        unsafe {
            let _ = SendMessageTimeoutW(
                HWND_BROADCAST,
                WM_SETTINGCHANGE,
                WPARAM(0),
                LPARAM(w!("ImmersiveColorSet").as_ptr() as isize),
                SMTO_ABORTIFHUNG,
                300,
                None,
            );
        }
    }

    fn combo(keys: &[u16]) {
        let key = |k: u16, flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(k), dwFlags: flags, ..Default::default() } },
        };
        let mut inputs: Vec<INPUT> = keys.iter().map(|&k| key(k, Default::default())).collect();
        inputs.extend(keys.iter().rev().map(|&k| key(k, KEYEVENTF_KEYUP)));
        unsafe {
            SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
    }

    pub fn action(action: &str) {
        match action {
            "show_desktop" => combo(&[VK_LWIN.0, 0x44]),             // Win+D
            "screenshot" => combo(&[VK_LWIN.0, VK_LSHIFT.0, 0x53]),  // Win+Shift+S
            "task_view" => combo(&[VK_LWIN.0, VK_TAB.0]),            // Win+Tab
            "lock" => unsafe {
                let _ = LockWorkStation();
            },
            _ => {}
        }
    }

    pub fn autostart() -> bool {
        let mut size = 0u32;
        let err = unsafe { RegGetValueW(HKEY_CURRENT_USER, RUN, w!("Isle"), RRF_RT_REG_SZ, None, None, Some(&mut size)) };
        err.is_ok() && size > 0
    }

    pub fn set_autostart(enabled: bool) -> Result<(), String> {
        unsafe {
            if enabled {
                let exe = std::env::current_exe().map_err(|e| e.to_string())?;
                let value = HSTRING::from(format!("\"{}\"", exe.display()));
                let bytes = (value.len() + 1) * 2;
                RegSetKeyValueW(HKEY_CURRENT_USER, RUN, w!("Isle"), REG_SZ.0, Some(value.as_ptr() as *const c_void), bytes as u32)
                    .ok()
                    .map_err(|e| e.message())
            } else {
                let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, w!("Isle"));
                Ok(())
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn mic_muted() -> Option<bool> { None }
    pub fn toggle_mic() -> Option<bool> { None }
    pub fn dark_mode() -> bool { false }
    pub fn set_dark_mode(_: bool) {}
    pub fn action(_: &str) {}
    pub fn autostart() -> bool { false }
    pub fn set_autostart(_: bool) -> Result<(), String> { Err("unsupported".into()) }
}
