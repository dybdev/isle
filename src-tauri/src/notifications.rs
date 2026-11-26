//! Mirrors Windows toast notifications (Discord messages, mail, downloads…) onto the island.
//!
//! Windows only offers its notification-listener API to packaged Store apps. Every toast is
//! also kept in the user's local notification database
//! (`%LOCALAPPDATA%\Microsoft\Windows\Notifications\wpndatabase.db`), so Isle opens it read-only,
//! watches for new rows and emits `notify://toast` for each. Nothing leaves the PC.

use std::path::PathBuf;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::events;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WinToast {
    pub id: i64,
    /// Friendly app name ("Discord").
    pub app: String,
    /// AppUserModelID; `shell:AppsFolder\<aumid>` gives the app's icon.
    pub aumid: String,
    pub title: String,
    pub body: String,
    /// Unix ms.
    pub time: i64,
}

/// The last day's notifications at start-up (shown as history, not popped up).
static RECENT: Mutex<Vec<WinToast>> = Mutex::new(Vec::new());

#[tauri::command]
pub fn windows_notifications() -> Vec<WinToast> {
    RECENT.lock().unwrap().clone()
}

fn db_path() -> Option<PathBuf> {
    let base = std::env::var("LOCALAPPDATA").ok()?;
    let p = PathBuf::from(base).join(r"Microsoft\Windows\Notifications\wpndatabase.db");
    p.exists().then_some(p)
}

fn open() -> Option<Connection> {
    let path = db_path()?;
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).ok()
}

const QUERY: &str = "SELECT n.Id, n.ArrivalTime, n.Payload, h.PrimaryId FROM Notification n \
     JOIN NotificationHandler h ON h.RecordId = n.HandlerId \
     WHERE n.Type = 'toast' AND n.Id > ?1 ORDER BY n.Id";

/// FILETIME (100 ns since 1601) → unix ms.
fn filetime_ms(t: i64) -> i64 {
    (t - 116_444_736_000_000_000) / 10_000
}

fn read_new(conn: &Connection, after: i64) -> rusqlite::Result<Vec<WinToast>> {
    let mut stmt = conn.prepare_cached(QUERY)?;
    let rows = stmt.query_map([after], |row| {
        let id: i64 = row.get(0)?;
        let arrival: i64 = row.get(1).unwrap_or(0);
        let payload = match row.get_ref(2)? {
            rusqlite::types::ValueRef::Text(t) | rusqlite::types::ValueRef::Blob(t) => String::from_utf8_lossy(t).into_owned(),
            _ => String::new(),
        };
        let aumid: String = row.get(3).unwrap_or_default();
        Ok((id, arrival, payload, aumid))
    })?;
    let mut out = Vec::new();
    for r in rows.flatten() {
        let (id, arrival, payload, aumid) = r;
        let texts = toast_texts(&payload);
        let Some((title, rest)) = texts.split_first() else { continue };
        out.push(WinToast {
            id,
            app: crate::apps::app_display_name(&aumid),
            aumid,
            title: title.clone(),
            body: rest.join(" "),
            time: filetime_ms(arrival),
        });
    }
    Ok(out)
}

/// `<text>` contents of a toast XML payload, skipping the small attribution line.
fn toast_texts(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find("<text") {
        rest = &rest[start + 5..];
        let Some(tag_end) = rest.find('>') else { break };
        let attrs = &rest[..tag_end];
        if attrs.ends_with('/') {
            rest = &rest[tag_end + 1..];
            continue;
        }
        let body = &rest[tag_end + 1..];
        let Some(close) = body.find("</text>") else { break };
        let text = decode_entities(body[..close].trim());
        if !text.is_empty() && !attrs.contains("attribution") {
            out.push(text);
        }
        rest = &body[close + 7..];
    }
    out
}

fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut it = s.split('&');
    out.push_str(it.next().unwrap_or(""));
    for part in it {
        if let Some(semi) = part.find(';') {
            let ent = &part[..semi];
            let ch = match ent {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                e if e.starts_with("#x") => u32::from_str_radix(&e[2..], 16).ok().and_then(char::from_u32),
                e if e.starts_with('#') => e[1..].parse().ok().and_then(char::from_u32),
                _ => None,
            };
            if let Some(c) = ch {
                out.push(c);
                out.push_str(&part[semi + 1..]);
                continue;
            }
        }
        out.push('&');
        out.push_str(part);
    }
    out
}

pub fn spawn_watcher(app: AppHandle) {
    thread::Builder::new()
        .name("isle-notifications".into())
        .spawn(move || {
            let mut conn: Option<Connection> = None;
            let mut last_id: Option<i64> = None;
            loop {
                if conn.is_none() {
                    conn = open();
                }
                if let Some(c) = &conn {
                    match last_id {
                        // First pass: keep the last day as history, don't pop anything up.
                        None => match read_new(c, 0) {
                            Ok(all) => {
                                last_id = Some(all.iter().map(|t| t.id).max().unwrap_or(0));
                                let since = now_ms() - 24 * 3_600_000;
                                let mut recent: Vec<WinToast> = all.into_iter().filter(|t| t.time >= since).collect();
                                recent.reverse();
                                recent.truncate(40);
                                *RECENT.lock().unwrap() = recent;
                            }
                            Err(_) => conn = None,
                        },
                        Some(after) => match read_new(c, after) {
                            Ok(new) => {
                                for t in new {
                                    last_id = Some(t.id.max(last_id.unwrap_or(0)));
                                    if std::env::var_os("ISLE_LOG").is_some() {
                                        eprintln!("[notify] {} | {} | {}", t.app, t.title, t.body);
                                    }
                                    let _ = app.emit(events::WIN_TOAST, &t);
                                    let mut r = RECENT.lock().unwrap();
                                    r.insert(0, t);
                                    r.truncate(40);
                                }
                            }
                            Err(_) => conn = None, // database replaced (e.g. after sign-in); reopen
                        },
                    }
                }
                thread::sleep(Duration::from_millis(1200));
            }
        })
        .expect("failed to start notification watcher");
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}
