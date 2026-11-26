//! AI coding agents on the island: live status, progress and "done" alerts for Claude Code,
//! plus token usage from its local transcripts.
//!
//! Claude Code runs hook commands on events (prompt sent, tool used, needs input, finished).
//! "Connect Claude Code" in Settings adds hooks to `~/.claude/settings.json` that POST each
//! event's JSON to a small HTTP listener here, on 127.0.0.1 only, behind a random token (so a web
//! page can't post fake events). Emits `agent://sessions` and `agent://alert`.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::events;

const PREFERRED_PORT: u16 = 47812;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSession {
    pub id: String,
    /// "claude"
    pub agent: String,
    /// Folder name of the project it's working in.
    pub project: String,
    pub cwd: String,
    /// "working" | "waiting" (needs your input) | "done" | "idle"
    pub status: String,
    /// What it's doing right now ("Editing App.tsx").
    pub activity: String,
    /// The request you gave it.
    pub prompt: String,
    /// When the current task started (unix ms).
    pub started_at: i64,
    pub updated_at: i64,
    pub tools: u32,
    /// From its to-do list, when it keeps one.
    pub todos_done: u32,
    pub todos_total: u32,
    pub current_todo: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AgentAlert {
    /// "done" | "attention"
    kind: String,
    agent: String,
    project: String,
    message: String,
}

static SESSIONS: Mutex<Vec<AgentSession>> = Mutex::new(Vec::new());
static ENDPOINT: OnceLock<(u16, String)> = OnceLock::new();

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn isle_dir() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var("LOCALAPPDATA").ok()?).join("Isle"))
}

fn home() -> Option<PathBuf> {
    std::env::var("USERPROFILE").ok().map(PathBuf::from)
}

/// Random token + port, kept on disk so hook commands written earlier keep working.
fn load_endpoint() -> (u16, String) {
    let file = isle_dir().map(|d| d.join("agent-endpoint"));
    if let Some(text) = file.as_ref().and_then(|f| std::fs::read_to_string(f).ok()) {
        if let Some((port, token)) = text.trim().split_once(':') {
            if let Ok(port) = port.parse() {
                if token.len() >= 16 {
                    return (port, token.to_string());
                }
            }
        }
    }
    let token = random_token();
    let ep = (PREFERRED_PORT, token);
    if let Some(f) = file {
        if let Some(dir) = f.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(f, format!("{}:{}", ep.0, ep.1));
    }
    ep
}

fn random_token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut out = String::new();
    for i in 0..2 {
        let mut h = RandomState::new().build_hasher();
        h.write_u128(now_ms() as u128 ^ (std::process::id() as u128) << 64);
        h.write_u32(i);
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

/// Starts the loopback listener for agent hooks.
pub fn spawn_server(app: AppHandle) {
    let (port, token) = load_endpoint();
    let listener = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(l) => l,
        Err(_) => return, // another Isle (or app) has the port; hooks go there instead
    };
    let _ = ENDPOINT.set((port, token.clone()));
    thread::Builder::new()
        .name("isle-agent-hooks".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let app = app.clone();
                let token = token.clone();
                thread::spawn(move || handle(stream, &app, &token));
            }
        })
        .expect("failed to start agent hook listener");
}

fn handle(mut stream: TcpStream, app: &AppHandle, token: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut reader = BufReader::new(stream.try_clone().unwrap_or_else(|_| stream.try_clone().unwrap()));
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() {
        return;
    }
    let mut length = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = v.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0u8; length.min(1 << 20)];
    let _ = reader.read_exact(&mut body);

    // POST /hook/<token>/<agent>/<event>
    let path = request_line.split_whitespace().nth(1).unwrap_or("");
    let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    let ok = parts.len() == 4 && parts[0] == "hook" && parts[1] == token;
    let _ = stream.write_all(if ok {
        b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n"
    } else {
        b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n"
    });
    if ok {
        let payload: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
        apply_event(app, parts[2], parts[3], &payload);
    }
}

fn s(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn base(path: &str) -> String {
    path.rsplit(['\\', '/']).find(|p| !p.is_empty()).unwrap_or(path).to_string()
}

fn clip(text: &str, n: usize) -> String {
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.chars().count() > n { format!("{}…", t.chars().take(n).collect::<String>()) } else { t }
}

/// Short human description of a tool call.
fn describe(tool: &str, input: &Value) -> String {
    match tool {
        "Bash" | "PowerShell" => format!("Running {}", clip(&s(input, "command"), 48)),
        "Edit" | "MultiEdit" | "Write" | "NotebookEdit" => format!("Editing {}", base(&s(input, "file_path"))),
        "Read" => format!("Reading {}", base(&s(input, "file_path"))),
        "Grep" | "Glob" => format!("Searching {}", clip(&s(input, "pattern"), 40)),
        "WebFetch" | "WebSearch" => "Looking things up on the web".into(),
        "Task" | "Agent" => format!("Working with a subagent: {}", clip(&s(input, "description"), 40)),
        "TodoWrite" => "Updating its plan".into(),
        t => format!("Using {t}"),
    }
}

fn apply_event(app: &AppHandle, agent: &str, event: &str, p: &Value) {
    let id = {
        let sid = s(p, "session_id");
        if sid.is_empty() { format!("{agent}-default") } else { sid }
    };
    let cwd = s(p, "cwd");
    let now = now_ms();
    let mut alert: Option<AgentAlert> = None;

    {
        let mut sessions = SESSIONS.lock().unwrap();
        // Forget finished sessions after two hours.
        sessions.retain(|x| x.status == "working" || x.status == "waiting" || now - x.updated_at < 2 * 3_600_000);

        if event == "SessionEnd" {
            sessions.retain(|x| x.id != id);
        } else {
            let idx = match sessions.iter().position(|x| x.id == id) {
                Some(i) => i,
                None => {
                    sessions.push(AgentSession {
                        id: id.clone(),
                        agent: agent.to_string(),
                        project: if cwd.is_empty() { "Session".into() } else { base(&cwd) },
                        cwd: cwd.clone(),
                        status: "idle".into(),
                        activity: String::new(),
                        prompt: String::new(),
                        started_at: now,
                        updated_at: now,
                        tools: 0,
                        todos_done: 0,
                        todos_total: 0,
                        current_todo: String::new(),
                    });
                    sessions.len() - 1
                }
            };
            let x = &mut sessions[idx];
            x.updated_at = now;
            if !cwd.is_empty() {
                x.cwd = cwd.clone();
                x.project = base(&cwd);
            }
            match event {
                "UserPromptSubmit" => {
                    x.status = "working".into();
                    x.prompt = clip(&s(p, "prompt"), 140);
                    x.activity = "Thinking".into();
                    x.started_at = now;
                    x.tools = 0;
                    x.todos_done = 0;
                    x.todos_total = 0;
                    x.current_todo.clear();
                }
                "PreToolUse" => {
                    let tool = s(p, "tool_name");
                    let input = p.get("tool_input").cloned().unwrap_or(Value::Null);
                    x.status = "working".into();
                    x.tools += 1;
                    x.activity = describe(&tool, &input);
                    if tool == "TodoWrite" {
                        if let Some(todos) = input.get("todos").and_then(Value::as_array) {
                            x.todos_total = todos.len() as u32;
                            x.todos_done = todos.iter().filter(|t| s(t, "status") == "completed").count() as u32;
                            x.current_todo = todos
                                .iter()
                                .find(|t| s(t, "status") == "in_progress")
                                .map(|t| {
                                    let active = s(t, "activeForm");
                                    clip(if active.is_empty() { &t["content"].as_str().unwrap_or_default() } else { &active }, 80)
                                })
                                .unwrap_or_default();
                        }
                    }
                }
                "Notification" => {
                    x.status = "waiting".into();
                    let msg = s(p, "message");
                    x.activity = if msg.is_empty() { "Needs your input".into() } else { clip(&msg, 100) };
                    alert = Some(AgentAlert { kind: "attention".into(), agent: agent.into(), project: x.project.clone(), message: x.activity.clone() });
                }
                "Stop" => {
                    let mins = ((now - x.started_at) / 60_000).max(0);
                    x.status = "done".into();
                    if x.todos_total > 0 {
                        x.todos_done = x.todos_total;
                    }
                    x.activity = format!(
                        "Finished in {} · {} step{}",
                        if mins < 1 { "under a minute".to_string() } else { format!("{mins} min") },
                        x.tools,
                        if x.tools == 1 { "" } else { "s" }
                    );
                    let what = if x.prompt.is_empty() { x.activity.clone() } else { clip(&x.prompt, 80) };
                    alert = Some(AgentAlert { kind: "done".into(), agent: agent.into(), project: x.project.clone(), message: what });
                }
                "SessionStart" => {
                    if x.status != "working" {
                        x.status = "idle".into();
                        x.activity = "Ready".into();
                    }
                }
                _ => {}
            }
        }
    }

    if std::env::var_os("ISLE_LOG").is_some() {
        eprintln!("[agent] {agent} {event} alert={:?}", alert.as_ref().map(|a| (&a.kind, &a.project, &a.message)));
    }
    let _ = app.emit(events::AGENT_SESSIONS, agent_sessions());
    if let Some(a) = alert {
        let _ = app.emit(events::AGENT_ALERT, a);
    }
}

#[tauri::command]
pub fn agent_sessions() -> Vec<AgentSession> {
    let mut list = SESSIONS.lock().unwrap().clone();
    let rank = |s: &str| match s {
        "waiting" => 0,
        "working" => 1,
        "done" => 2,
        _ => 3,
    };
    list.sort_by(|a, b| rank(&a.status).cmp(&rank(&b.status)).then(b.updated_at.cmp(&a.updated_at)));
    list
}

/* ---------- Connecting Claude Code ---------- */

const HOOK_EVENTS: [&str; 6] = ["SessionStart", "UserPromptSubmit", "PreToolUse", "Notification", "Stop", "SessionEnd"];

fn claude_settings_path() -> Option<PathBuf> {
    home().map(|h| h.join(".claude").join("settings.json"))
}

fn hook_command(event: &str) -> Option<String> {
    let (port, token) = ENDPOINT.get()?;
    Some(format!(
        "curl -s -m 2 -X POST -H \"Content-Type: application/json\" --data-binary @- http://127.0.0.1:{port}/hook/{token}/claude/{event}"
    ))
}

fn is_isle_hook(entry: &Value) -> bool {
    entry
        .get("hooks")
        .and_then(Value::as_array)
        .is_some_and(|hs| hs.iter().any(|h| s(h, "command").contains("/hook/") && s(h, "command").contains("127.0.0.1:")))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HookStatus {
    connected: bool,
    listening: bool,
    settings_path: String,
}

#[tauri::command]
pub fn claude_hook_status() -> HookStatus {
    let path = claude_settings_path();
    let connected = path
        .as_ref()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.get("hooks").cloned())
        .is_some_and(|hooks| HOOK_EVENTS.iter().all(|e| hooks.get(*e).and_then(Value::as_array).is_some_and(|a| a.iter().any(is_isle_hook))));
    HookStatus {
        connected,
        listening: ENDPOINT.get().is_some(),
        settings_path: path.map(|p| p.display().to_string()).unwrap_or_default(),
    }
}

fn read_settings(path: &Path) -> Result<Value, String> {
    match std::fs::read_to_string(path) {
        Ok(t) if !t.trim().is_empty() => serde_json::from_str(&t).map_err(|e| format!("Couldn't read {}: {e}", path.display())),
        _ => Ok(json!({})),
    }
}

/// Adds Isle's hooks to Claude Code's user settings (keeping everything else, with a backup).
#[tauri::command]
pub fn connect_claude_code() -> Result<(), String> {
    let path = claude_settings_path().ok_or("Couldn't find your user folder")?;
    if ENDPOINT.get().is_none() {
        return Err("Isle's agent listener isn't running (the port may be in use).".into());
    }
    let mut v = read_settings(&path)?;
    if path.exists() {
        let backup = path.with_extension("json.isle-backup");
        if !backup.exists() {
            let _ = std::fs::copy(&path, backup);
        }
    }
    let root = v.as_object_mut().ok_or("settings.json isn't a JSON object")?;
    let hooks = root.entry("hooks").or_insert_with(|| json!({}));
    let hooks = hooks.as_object_mut().ok_or("\"hooks\" in settings.json isn't an object")?;
    for event in HOOK_EVENTS {
        let list = hooks.entry(event).or_insert_with(|| json!([]));
        let arr = list.as_array_mut().ok_or("A hook list in settings.json isn't an array")?;
        arr.retain(|e| !is_isle_hook(e));
        let mut entry = json!({ "hooks": [{ "type": "command", "command": hook_command(event).unwrap_or_default() }] });
        if event == "PreToolUse" {
            entry["matcher"] = json!("*");
        }
        arr.push(entry);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Removes Isle's hooks again (and nothing else).
#[tauri::command]
pub fn disconnect_claude_code() -> Result<(), String> {
    let path = claude_settings_path().ok_or("Couldn't find your user folder")?;
    if !path.exists() {
        return Ok(());
    }
    let mut v = read_settings(&path)?;
    if let Some(hooks) = v.get_mut("hooks").and_then(Value::as_object_mut) {
        for event in HOOK_EVENTS {
            if let Some(arr) = hooks.get_mut(event).and_then(Value::as_array_mut) {
                arr.retain(|e| !is_isle_hook(e));
                if arr.is_empty() {
                    hooks.remove(event);
                }
            }
        }
        if hooks.is_empty() {
            v.as_object_mut().map(|o| o.remove("hooks"));
        }
    }
    std::fs::write(&path, serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/* ---------- Usage from local transcripts ---------- */

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentUsage {
    pub available: bool,
    /// Current 5-hour window (Claude's plan limits reset on these windows).
    pub block_start: Option<i64>,
    pub block_reset: Option<i64>,
    pub block_tokens: u64,
    pub block_messages: u32,
    /// Last 7 days.
    pub week_tokens: u64,
}

#[derive(Default)]
struct FileCache {
    len: u64,
    entries: Vec<(i64, u64)>,
    seen: HashSet<String>,
}

static FILES: OnceLock<Mutex<HashMap<PathBuf, FileCache>>> = OnceLock::new();

/// Parses "2026-11-26T10:22:33.123Z" (UTC) to unix ms.
fn parse_iso(t: &str) -> Option<i64> {
    let b = t.as_bytes();
    if b.len() < 19 {
        return None;
    }
    let n = |r: std::ops::Range<usize>| t.get(r)?.parse::<i64>().ok();
    let (y, mo, d, h, mi, s) = (n(0..4)?, n(5..7)?, n(8..10)?, n(11..13)?, n(14..16)?, n(17..19)?);
    let ms = if b.get(19) == Some(&b'.') { t.get(20..23).and_then(|x| x.parse::<i64>().ok()).unwrap_or(0) } else { 0 };
    // Days from civil (Howard Hinnant).
    let (y2, m2) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 86_400 + h * 3_600 + mi * 60 + s) * 1000) + ms)
}

fn transcripts(root: &Path, since: SystemTime, out: &mut Vec<PathBuf>, depth: u32) {
    let Ok(dir) = std::fs::read_dir(root) else { return };
    for e in dir.flatten() {
        let p = e.path();
        let Ok(meta) = e.metadata() else { continue };
        if meta.is_dir() && depth < 3 {
            transcripts(&p, since, out, depth + 1);
        } else if p.extension().is_some_and(|x| x == "jsonl") && meta.modified().is_ok_and(|m| m >= since) {
            out.push(p);
        }
    }
}

/// Reads what's new in one transcript since last time.
fn update_file(path: &Path, cache: &mut FileCache) {
    let Ok(mut f) = std::fs::File::open(path) else { return };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    if len < cache.len {
        *cache = FileCache::default(); // rewritten
    }
    if len == cache.len || f.seek(SeekFrom::Start(cache.len)).is_err() {
        return;
    }
    let mut buf = String::new();
    if f.read_to_string(&mut buf).is_err() {
        return;
    }
    // Only consume complete lines; a half-written last line is read next time.
    let complete = buf.rfind('\n').map(|i| i + 1).unwrap_or(0);
    for line in buf[..complete].lines() {
        if !line.contains("\"usage\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let Some(usage) = v.pointer("/message/usage") else { continue };
        let key = format!("{}:{}", v.pointer("/message/id").and_then(Value::as_str).unwrap_or(""), s(&v, "requestId"));
        if key != ":" && !cache.seen.insert(key) {
            continue; // streamed duplicates of the same message
        }
        let Some(ts) = parse_iso(&s(&v, "timestamp")) else { continue };
        let get = |k: &str| usage.get(k).and_then(Value::as_u64).unwrap_or(0);
        let tokens = get("input_tokens") + get("output_tokens") + get("cache_creation_input_tokens");
        cache.entries.push((ts, tokens));
    }
    cache.len += complete as u64;
}

#[tauri::command]
pub async fn agent_usage() -> AgentUsage {
    tauri::async_runtime::spawn_blocking(compute_usage).await.unwrap_or_default()
}

fn compute_usage() -> AgentUsage {
    let Some(root) = home().map(|h| h.join(".claude").join("projects")) else { return AgentUsage::default() };
    if !root.exists() {
        return AgentUsage::default();
    }
    let since = SystemTime::now() - Duration::from_secs(8 * 86_400);
    let mut files = Vec::new();
    transcripts(&root, since, &mut files, 0);

    let cache = FILES.get_or_init(Default::default);
    let mut cache = cache.lock().unwrap();
    let mut all: Vec<(i64, u64)> = Vec::new();
    for f in &files {
        let c = cache.entry(f.clone()).or_default();
        update_file(f, c);
        all.extend_from_slice(&c.entries);
    }
    all.sort_unstable_by_key(|e| e.0);

    let now = now_ms();
    const HOUR: i64 = 3_600_000;
    const BLOCK: i64 = 5 * HOUR;
    let week_tokens = all.iter().filter(|e| e.0 >= now - 7 * 24 * HOUR).map(|e| e.1).sum();

    // 5-hour windows: a window starts at the hour of the first message after the previous
    // window ended (or after a 5-hour gap).
    let (mut start, mut last) = (None::<i64>, i64::MIN);
    let (mut tokens, mut messages) = (0u64, 0u32);
    for &(ts, t) in &all {
        let new_block = match start {
            None => true,
            Some(s) => ts >= s + BLOCK || ts - last >= BLOCK,
        };
        if new_block {
            start = Some(ts - ts.rem_euclid(HOUR));
            tokens = 0;
            messages = 0;
        }
        tokens += t;
        messages += 1;
        last = ts;
    }
    let active = start.filter(|s| now < s + BLOCK);
    AgentUsage {
        available: true,
        block_start: active,
        block_reset: active.map(|s| s + BLOCK),
        block_tokens: if active.is_some() { tokens } else { 0 },
        block_messages: if active.is_some() { messages } else { 0 },
        week_tokens,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_iso_timestamps() {
        assert_eq!(parse_iso("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(parse_iso("2026-11-26T10:22:33.123Z"), Some(1_795_688_553_123));
    }

    /// Prints usage from this PC's real Claude Code history (run with --nocapture).
    #[test]
    fn reads_local_usage() {
        let u = compute_usage();
        println!("usage: {u:?}");
    }
}
