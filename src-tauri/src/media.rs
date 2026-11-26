//! Now-playing bridge over Windows' Global System Media Transport Controls.
//!
//! A dedicated thread polls the current media session and emits `media://update` when anything
//! changes and `media://art` when the track (and so its artwork) changes. Transport commands run
//! on Tokio's blocking pool so WinRT calls never block the main event loop.

use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::{com, events};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub title: String,
    pub artist: String,
    pub album: String,
    /// AppUserModelID of the app that owns the session, e.g. `Spotify.exe`.
    pub source_app: String,
    pub is_playing: bool,
    pub can_prev: bool,
    pub can_next: bool,
    pub can_seek: bool,
    pub position_ms: f64,
    pub duration_ms: f64,
    /// Unix ms at which `position_ms` was sampled by the player.
    pub updated_at_ms: i64,
    /// Changes whenever the track changes; matches `ArtPayload::key`.
    pub art_key: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtPayload {
    pub key: String,
    /// `data:image/...;base64,...`, or `None` when the player exposes no artwork.
    pub data_url: Option<String>,
}

static LAST_MEDIA: Mutex<Option<MediaInfo>> = Mutex::new(None);
static LAST_ART: Mutex<Option<ArtPayload>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSnapshot {
    media: Option<MediaInfo>,
    art: Option<ArtPayload>,
}

/// Latest known state, for the frontend to read once on startup.
#[tauri::command]
pub fn media_snapshot() -> MediaSnapshot {
    MediaSnapshot {
        media: LAST_MEDIA.lock().unwrap().clone(),
        art: LAST_ART.lock().unwrap().clone(),
    }
}

// --------------------------------------------------------------------------- watcher ---

pub fn spawn_watcher(app: AppHandle) {
    thread::Builder::new()
        .name("isle-media".into())
        .spawn(move || {
            com::ensure_mta();
            let mut last_track = String::new();
            loop {
                let info = imp::read_current(&mut last_track, &|art: ArtPayload| {
                    *LAST_ART.lock().unwrap() = Some(art.clone());
                    let _ = app.emit(events::ART, art);
                });
                let changed = {
                    let mut last = LAST_MEDIA.lock().unwrap();
                    if *last != info {
                        *last = info.clone();
                        true
                    } else {
                        false
                    }
                };
                if changed {
                    let _ = app.emit(events::MEDIA, info);
                }
                thread::sleep(Duration::from_millis(400));
            }
        })
        .expect("failed to start media thread");
}

// -------------------------------------------------------------------------- commands ---

#[tauri::command]
pub async fn play_pause() -> Result<(), String> {
    run_blocking(imp::play_pause).await
}

#[tauri::command]
pub async fn next_track() -> Result<(), String> {
    run_blocking(imp::next_track).await
}

#[tauri::command]
pub async fn prev_track() -> Result<(), String> {
    run_blocking(imp::prev_track).await
}

#[tauri::command]
pub async fn seek_to(position_ms: f64) -> Result<(), String> {
    run_blocking(move || imp::seek_to(position_ms)).await
}

async fn run_blocking<F>(f: F) -> Result<(), String>
where
    F: FnOnce() -> Result<(), String> + Send + 'static,
{
    tokio::task::spawn_blocking(move || {
        com::ensure_mta();
        f()
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------- Windows implementation ---

#[cfg(windows)]
mod imp {
    use super::{ArtPayload, MediaInfo};
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use windows::core::Result as WinResult;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionMediaProperties as Props,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };
    use windows::Storage::Streams::DataReader;

    /// Ticks (100 ns) between 1601-01-01 and 1970-01-01.
    const EPOCH_DIFF_TICKS: i64 = 116_444_736_000_000_000;
    const MAX_ART_BYTES: u32 = 8 * 1024 * 1024;

    fn manager() -> WinResult<Manager> {
        Manager::RequestAsync()?.join()
    }

    fn current_session() -> WinResult<Session> {
        manager()?.GetCurrentSession()
    }

    pub fn read_current(last_track: &mut String, on_art: &dyn Fn(ArtPayload)) -> Option<MediaInfo> {
        let session = current_session().ok()?;
        let props = session.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
        let title = props.Title().ok()?.to_string();
        if title.is_empty() {
            return None;
        }
        let artist = props.Artist().map(|s| s.to_string()).unwrap_or_default();
        let album = props.AlbumTitle().map(|s| s.to_string()).unwrap_or_default();
        let source_app = session.SourceAppUserModelId().map(|s| s.to_string()).unwrap_or_default();

        let track_id = format!("{source_app}\u{1f}{title}\u{1f}{artist}");
        let art_key = format!("{:x}", fxhash(&track_id));
        if *last_track != track_id {
            *last_track = track_id;
            on_art(ArtPayload { key: art_key.clone(), data_url: read_thumbnail(&props) });
        }

        let playback = session.GetPlaybackInfo().ok()?;
        let is_playing = playback.PlaybackStatus().ok() == Some(Status::Playing);
        let controls = playback.Controls().ok();
        let flag = |f: fn(&windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackControls) -> WinResult<bool>| {
            controls.as_ref().and_then(|c| f(c).ok()).unwrap_or(false)
        };

        let timeline = session.GetTimelineProperties().ok();
        let (position_ms, duration_ms, updated_at_ms) = timeline
            .and_then(|t| {
                let pos = t.Position().ok()?.Duration as f64 / 10_000.0;
                let end = t.EndTime().ok()?.Duration as f64 / 10_000.0;
                let updated = (t.LastUpdatedTime().ok()?.UniversalTime - EPOCH_DIFF_TICKS) / 10_000;
                Some((pos, end, updated))
            })
            .unwrap_or((0.0, 0.0, 0));

        Some(MediaInfo {
            title,
            artist,
            album,
            source_app,
            is_playing,
            can_prev: flag(|c| c.IsPreviousEnabled()),
            can_next: flag(|c| c.IsNextEnabled()),
            can_seek: flag(|c| c.IsPlaybackPositionEnabled()),
            position_ms,
            duration_ms,
            updated_at_ms,
            art_key,
        })
    }

    fn read_thumbnail(props: &Props) -> Option<String> {
        let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.join().ok()?;
        let size = u32::try_from(stream.Size().ok()?).ok()?;
        if size == 0 || size > MAX_ART_BYTES {
            return None;
        }
        let content_type = stream
            .ContentType()
            .map(|s| s.to_string())
            .ok()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "image/png".into());
        let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0).ok()?).ok()?;
        let loaded = reader.LoadAsync(size).ok()?.join().ok()?;
        let mut bytes = vec![0u8; loaded as usize];
        reader.ReadBytes(&mut bytes).ok()?;
        Some(format!("data:{content_type};base64,{}", STANDARD.encode(&bytes)))
    }

    /// Small stable hash for the art key (FNV-1a).
    fn fxhash(s: &str) -> u64 {
        s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ b as u64).wrapping_mul(0x0100_0000_01b3))
    }

    /// Runs a transport action on the current session and waits for it to finish.
    fn act(f: impl FnOnce(&Session) -> WinResult<bool>) -> Result<(), String> {
        let session = current_session().map_err(|_| "Nothing is playing".to_string())?;
        f(&session).map(|_| ()).map_err(|e| e.message())
    }

    pub fn play_pause() -> Result<(), String> {
        act(|s| s.TryTogglePlayPauseAsync()?.join())
    }
    pub fn next_track() -> Result<(), String> {
        act(|s| s.TrySkipNextAsync()?.join())
    }
    pub fn prev_track() -> Result<(), String> {
        act(|s| s.TrySkipPreviousAsync()?.join())
    }
    pub fn seek_to(position_ms: f64) -> Result<(), String> {
        let ticks = (position_ms.max(0.0) * 10_000.0) as i64;
        act(|s| s.TryChangePlaybackPositionAsync(ticks)?.join())
    }
}

#[cfg(not(windows))]
mod imp {
    use super::{ArtPayload, MediaInfo};
    pub fn read_current(_: &mut String, _: &dyn Fn(ArtPayload)) -> Option<MediaInfo> {
        None
    }
    pub fn play_pause() -> Result<(), String> {
        Err("unsupported".into())
    }
    pub fn next_track() -> Result<(), String> {
        Err("unsupported".into())
    }
    pub fn prev_track() -> Result<(), String> {
        Err("unsupported".into())
    }
    pub fn seek_to(_: f64) -> Result<(), String> {
        Err("unsupported".into())
    }
}
