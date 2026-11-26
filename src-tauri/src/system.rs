//! Battery and master-volume status.
//!
//! A background thread polls `GetSystemPowerStatus` and the default render endpoint's
//! `IAudioEndpointVolume` every 250 ms and emits `system://status` when anything changes.

use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::{com, events};

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryInfo {
    pub percent: u8,
    pub charging: bool,
    pub plugged_in: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NetworkKind {
    Wifi,
    Ethernet,
    Cellular,
    None,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkInfo {
    pub kind: NetworkKind,
    /// Wi-Fi SSID or connection profile name.
    pub name: Option<String>,
    /// Signal strength 0–5 for wireless connections.
    pub bars: Option<u8>,
    /// Connected, and the connection reaches the internet.
    pub internet: bool,
}

impl Default for NetworkInfo {
    fn default() -> Self {
        Self { kind: NetworkKind::None, name: None, bars: None, internet: false }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatus {
    /// `None` on desktops without a battery.
    pub battery: Option<BatteryInfo>,
    /// Master volume, 0–100.
    pub volume: u8,
    pub muted: bool,
    pub network: NetworkInfo,
}

static LAST: Mutex<Option<SystemStatus>> = Mutex::new(None);

#[tauri::command]
pub fn system_snapshot() -> Option<SystemStatus> {
    LAST.lock().unwrap().clone()
}

pub fn spawn_poller(app: AppHandle) {
    thread::Builder::new()
        .name("isle-system".into())
        .spawn(move || {
            com::ensure_mta();
            let mut audio = imp::Audio::default();
            let mut network = NetworkInfo::default();
            let mut tick: u32 = 0;
            loop {
                // The default output device can change (headphones, HDMI); re-resolve every ~3 s.
                if tick % 12 == 0 {
                    audio.refresh();
                }
                // Network changes are slow and the WinRT query costs a little: every ~2 s.
                if tick % 8 == 0 {
                    network = imp::network();
                }
                tick = tick.wrapping_add(1);

                let (volume, muted) = audio.read().unwrap_or((0, false));
                let status = SystemStatus { battery: imp::battery(), volume, muted, network: network.clone() };
                let changed = {
                    let mut last = LAST.lock().unwrap();
                    if last.as_ref() != Some(&status) {
                        *last = Some(status.clone());
                        true
                    } else {
                        false
                    }
                };
                if changed {
                    let _ = app.emit(events::SYSTEM, status);
                }
                thread::sleep(Duration::from_millis(250));
            }
        })
        .expect("failed to start system thread");
}

#[tauri::command]
pub async fn set_volume(level: f64) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        com::ensure_mta();
        imp::set_volume((level / 100.0).clamp(0.0, 1.0) as f32)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn toggle_mute() -> Result<(), String> {
    tokio::task::spawn_blocking(|| {
        com::ensure_mta();
        imp::toggle_mute()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
mod imp {
    use super::{BatteryInfo, NetworkInfo, NetworkKind};
    use windows::core::Result as WinResult;
    use windows::Networking::Connectivity::{NetworkConnectivityLevel, NetworkInformation};

    pub fn network() -> NetworkInfo {
        let Ok(profile) = NetworkInformation::GetInternetConnectionProfile() else {
            return NetworkInfo::default();
        };
        let level = profile.GetNetworkConnectivityLevel().unwrap_or(NetworkConnectivityLevel::None);
        if level == NetworkConnectivityLevel::None {
            return NetworkInfo::default();
        }
        let wifi = profile.IsWlanConnectionProfile().unwrap_or(false);
        let cellular = profile.IsWwanConnectionProfile().unwrap_or(false);
        let name = if wifi {
            profile
                .WlanConnectionProfileDetails()
                .and_then(|d| d.GetConnectedSsid())
                .map(|s| s.to_string())
                .ok()
        } else {
            profile.ProfileName().map(|s| s.to_string()).ok()
        };
        let bars = if wifi || cellular {
            profile.GetSignalBars().and_then(|r| r.Value()).ok()
        } else {
            None
        };
        NetworkInfo {
            kind: if wifi { NetworkKind::Wifi } else if cellular { NetworkKind::Cellular } else { NetworkKind::Ethernet },
            name: name.filter(|n| !n.is_empty()),
            bars,
            internet: level == NetworkConnectivityLevel::InternetAccess,
        }
    }
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

    const BATTERY_FLAG_CHARGING: u8 = 8;
    const BATTERY_FLAG_NO_BATTERY: u8 = 128;
    const BATTERY_FLAG_UNKNOWN: u8 = 255;

    pub fn battery() -> Option<BatteryInfo> {
        let mut s = SYSTEM_POWER_STATUS::default();
        unsafe { GetSystemPowerStatus(&mut s).ok()? };
        if s.BatteryFlag == BATTERY_FLAG_UNKNOWN
            || s.BatteryFlag & BATTERY_FLAG_NO_BATTERY != 0
            || s.BatteryLifePercent > 100
        {
            return None;
        }
        Some(BatteryInfo {
            percent: s.BatteryLifePercent,
            charging: s.BatteryFlag & BATTERY_FLAG_CHARGING != 0,
            plugged_in: s.ACLineStatus == 1,
        })
    }

    fn endpoint() -> WinResult<IAudioEndpointVolume> {
        unsafe {
            let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?;
            device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
        }
    }

    /// Cached endpoint for the poller thread.
    #[derive(Default)]
    pub struct Audio(Option<IAudioEndpointVolume>);

    impl Audio {
        pub fn refresh(&mut self) {
            self.0 = endpoint().ok();
        }
        pub fn read(&mut self) -> Option<(u8, bool)> {
            let ep = self.0.as_ref()?;
            let result = unsafe {
                ep.GetMasterVolumeLevelScalar()
                    .and_then(|v| ep.GetMute().map(|m| (v, m.as_bool())))
            };
            match result {
                Ok((v, m)) => Some(((v * 100.0).round() as u8, m)),
                Err(_) => {
                    self.0 = None; // device went away; refresh on the next cycle
                    None
                }
            }
        }
    }

    pub fn set_volume(scalar: f32) -> Result<(), String> {
        unsafe {
            let ep = endpoint().map_err(|e| e.message())?;
            ep.SetMasterVolumeLevelScalar(scalar, std::ptr::null()).map_err(|e| e.message())?;
            if scalar > 0.0 {
                let _ = ep.SetMute(false, std::ptr::null());
            }
        }
        Ok(())
    }

    pub fn toggle_mute() -> Result<(), String> {
        unsafe {
            let ep = endpoint().map_err(|e| e.message())?;
            let muted = ep.GetMute().map_err(|e| e.message())?.as_bool();
            ep.SetMute(!muted, std::ptr::null()).map_err(|e| e.message())
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::{BatteryInfo, NetworkInfo};
    pub fn battery() -> Option<BatteryInfo> {
        None
    }
    pub fn network() -> NetworkInfo {
        NetworkInfo::default()
    }
    #[derive(Default)]
    pub struct Audio;
    impl Audio {
        pub fn refresh(&mut self) {}
        pub fn read(&mut self) -> Option<(u8, bool)> {
            None
        }
    }
    pub fn set_volume(_: f32) -> Result<(), String> {
        Err("unsupported".into())
    }
    pub fn toggle_mute() -> Result<(), String> {
        Err("unsupported".into())
    }
}
