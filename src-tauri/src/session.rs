use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Arc, Mutex};

use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;
use uuid::Uuid;

// ── Public types ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSession {
    pub id: String,
    pub name: String,
    pub group: String,
    pub command: String,
    pub args: Vec<String>,
    pub status: String,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub exit_code: Option<i32>,
    pub last_event: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    pub id: i64,
    pub session_id: String,
    pub timestamp: String,
    pub stream: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AgentEventPayload {
    Line {
        session_id: String,
        event: AgentEvent,
    },
    Status {
        session_id: String,
        session: AgentSession,
    },
}

// ── Internal aliases ──────────────────────────────────────────────────────────

type Sessions = Arc<Mutex<HashMap<String, AgentSession>>>;
type Db = Arc<Mutex<Connection>>;
type StopMap = Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>;

// ── SessionManager ────────────────────────────────────────────────────────────

pub struct SessionManager {
    sessions: Sessions,
    db: Db,
    stop_senders: StopMap,
}

impl SessionManager {
    pub fn new(db: Db) -> Self {
        let sessions: Sessions = Arc::new(Mutex::new(HashMap::new()));

        // Load persisted sessions into memory
        {
            let conn = db.lock().unwrap();
            if let Ok(mut stmt) = conn.prepare(
                "SELECT id, name, group_name, command, args, status, \
                 started_at, ended_at, exit_code, last_event FROM sessions",
            ) {
                let mut map = sessions.lock().unwrap();
                if let Ok(rows) = stmt.query_map([], |row| {
                    let args_json: String = row.get(4)?;
                    let exit_code: Option<i64> = row.get(8)?;
                    Ok(AgentSession {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        group: row.get(2)?,
                        command: row.get(3)?,
                        args: serde_json::from_str(&args_json).unwrap_or_default(),
                        status: row.get(5)?,
                        started_at: row.get(6)?,
                        ended_at: row.get(7)?,
                        exit_code: exit_code.map(|c| c as i32),
                        last_event: row.get(9)?,
                    })
                }) {
                    for s in rows.flatten() {
                        map.insert(s.id.clone(), s);
                    }
                }
            }
        }

        SessionManager {
            sessions,
            db,
            stop_senders: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn list(&self) -> Vec<AgentSession> {
        let map = self.sessions.lock().unwrap();
        let mut v: Vec<AgentSession> = map.values().cloned().collect();
        v.sort_by(|a, b| a.started_at.cmp(&b.started_at));
        v
    }

    pub fn start(
        &self,
        name: String,
        group: String,
        command: String,
        args: Vec<String>,
        app_handle: AppHandle,
    ) -> Result<AgentSession, String> {
        if command.trim().is_empty() {
            return Err("command must not be empty".into());
        }

        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();

        let session = AgentSession {
            id: id.clone(),
            name: name.clone(),
            group: group.clone(),
            command: command.clone(),
            args: args.clone(),
            status: "running".into(),
            started_at: Some(now.clone()),
            ended_at: None,
            exit_code: None,
            last_event: None,
        };

        // Persist to DB
        {
            let conn = self.db.lock().map_err(|e| e.to_string())?;
            conn.execute(
                "INSERT INTO sessions (id, name, group_name, command, args, status, started_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    &session.id,
                    &session.name,
                    &session.group,
                    &session.command,
                    serde_json::to_string(&session.args).unwrap(),
                    &session.status,
                    &session.started_at,
                ],
            )
            .map_err(|e| e.to_string())?;
        }

        // Insert into memory
        {
            let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
            map.insert(id.clone(), session.clone());
        }

        // Prepare kill channel
        let (kill_tx, kill_rx) = oneshot::channel::<()>();
        {
            let mut senders = self.stop_senders.lock().map_err(|e| e.to_string())?;
            senders.insert(id.clone(), kill_tx);
        }

        // Spawn async worker
        let sessions = Arc::clone(&self.sessions);
        let db = Arc::clone(&self.db);
        let stop_senders = Arc::clone(&self.stop_senders);
        tokio::spawn(async move {
            run_process(id, command, args, sessions, db, app_handle, kill_rx, stop_senders).await;
        });

        Ok(session)
    }

    pub fn stop(&self, id: &str) -> Result<(), String> {
        // Send kill signal (if still running)
        {
            let mut senders = self.stop_senders.lock().map_err(|e| e.to_string())?;
            if let Some(tx) = senders.remove(id) {
                let _ = tx.send(());
            }
        }

        let now = Utc::now().to_rfc3339();
        // DB is the source of truth: update first, only mirror to memory if it succeeded.
        let rows = {
            let conn = self.db.lock().map_err(|e| e.to_string())?;
            conn.execute(
                "UPDATE sessions SET status='stopped', ended_at=?1, last_event='Stopped by user' \
                 WHERE id=?2 AND status='running'",
                params![now, id],
            )
            .map_err(|e| e.to_string())?
        };
        if rows > 0 {
            let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
            if let Some(s) = map.get_mut(id) {
                s.status = "stopped".into();
                s.ended_at = Some(now);
                s.last_event = Some("Stopped by user".into());
            }
        }
        Ok(())
    }

    pub fn get_events(&self, session_id: &str, limit: i64) -> Result<Vec<AgentEvent>, String> {
        let conn = self.db.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, session_id, timestamp, stream, text FROM events \
                 WHERE session_id = ?1 ORDER BY id DESC LIMIT ?2",
            )
            .map_err(|e| e.to_string())?;
        let events: Vec<AgentEvent> = stmt
            .query_map(params![session_id, limit], |row| {
                Ok(AgentEvent {
                    id: row.get(0)?,
                    session_id: row.get(1)?,
                    timestamp: row.get(2)?,
                    stream: row.get(3)?,
                    text: row.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();
        Ok(events)
    }

    pub fn register_external(
        &self,
        id: String,
        name: String,
        group: String,
        app_handle: AppHandle,
    ) -> Result<AgentSession, String> {
        let now = Utc::now().to_rfc3339();
        let session = AgentSession {
            id: id.clone(),
            name,
            group,
            command: "(external)".into(),
            args: vec![],
            status: "running".into(),
            started_at: Some(now.clone()),
            ended_at: None,
            exit_code: None,
            last_event: None,
        };
        {
            let conn = self.db.lock().map_err(|e| e.to_string())?;
            conn.execute(
                "INSERT OR REPLACE INTO sessions (id, name, group_name, command, args, status, started_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    &session.id, &session.name, &session.group, &session.command,
                    serde_json::to_string(&session.args).unwrap(),
                    &session.status, &session.started_at,
                ],
            ).map_err(|e| e.to_string())?;
        }
        {
            let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
            map.insert(id, session.clone());
        }
        let _ = app_handle.emit(
            "agent-event",
            AgentEventPayload::Status { session_id: session.id.clone(), session: session.clone() },
        );
        Ok(session)
    }

    pub fn append_event(&self, session_id: &str, stream: &str, text: &str, app_handle: &AppHandle) {
        store_and_emit(session_id, stream, text, &self.sessions, &self.db, app_handle);
    }

    pub fn update_status(
        &self,
        id: &str,
        status: &str,
        exit_code: Option<i32>,
        app_handle: AppHandle,
    ) -> Result<(), String> {
        finalize_session(id, status, exit_code, None, &self.sessions, &self.db, &self.stop_senders, &app_handle);
        Ok(())
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        {
            let map = self.sessions.lock().map_err(|e| e.to_string())?;
            if let Some(s) = map.get(id) {
                if s.status == "running" {
                    return Err("cannot delete a running session; stop it first".into());
                }
            }
        }
        {
            let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
            map.remove(id);
        }
        {
            let conn = self.db.lock().map_err(|e| e.to_string())?;
            conn.execute("DELETE FROM events WHERE session_id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            conn.execute("DELETE FROM sessions WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

// ── Process worker ────────────────────────────────────────────────────────────

async fn run_process(
    id: String,
    command: String,
    args: Vec<String>,
    sessions: Sessions,
    db: Db,
    app_handle: AppHandle,
    kill_rx: oneshot::Receiver<()>,
    stop_senders: StopMap,
) {
    let child_result = Command::new(&command)
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn();

    let mut child = match child_result {
        Ok(c) => c,
        Err(e) => {
            let msg = format!("Failed to spawn '{}': {}", command, e);
            finalize_session(&id, "errored", None, Some(msg), &sessions, &db, &stop_senders, &app_handle);
            return;
        }
    };

    let stdout = child.stdout.take().map(BufReader::new);
    let stderr = child.stderr.take().map(BufReader::new);

    // Spawn line readers
    let s1 = Arc::clone(&sessions);
    let d1 = Arc::clone(&db);
    let a1 = app_handle.clone();
    let id1 = id.clone();
    let stdout_task = tokio::spawn(async move {
        read_lines(stdout, id1, "stdout", s1, d1, a1).await;
    });

    let s2 = Arc::clone(&sessions);
    let d2 = Arc::clone(&db);
    let a2 = app_handle.clone();
    let id2 = id.clone();
    let stderr_task = tokio::spawn(async move {
        read_lines(stderr, id2, "stderr", s2, d2, a2).await;
    });

    tokio::select! {
        exit = child.wait() => {
            // Drain readers before finalizing
            let _ = tokio::join!(stdout_task, stderr_task);

            // Respect if stop() already set the status
            let already_stopped = {
                let map = sessions.lock().unwrap();
                map.get(&id).map(|s| s.status == "stopped").unwrap_or(false)
            };
            if already_stopped {
                stop_senders.lock().unwrap().remove(&id);
                return;
            }

            let (status, exit_code) = match exit {
                Ok(s) => {
                    let code = s.code();
                    if s.success() { ("completed".to_string(), code) }
                    else { ("errored".to_string(), code) }
                }
                Err(_) => ("errored".to_string(), None),
            };
            finalize_session(&id, &status, exit_code, None, &sessions, &db, &stop_senders, &app_handle);
        }
        _ = kill_rx => {
            child.kill().await.ok();
            let _ = tokio::time::timeout(
                std::time::Duration::from_millis(200),
                tokio::join!(stdout_task, stderr_task),
            ).await;
            // stop() already updated status; just clean up senders map
            stop_senders.lock().unwrap().remove(&id);
        }
    }
}

async fn read_lines<R: tokio::io::AsyncRead + Unpin>(
    reader: Option<BufReader<R>>,
    id: String,
    stream: &'static str,
    sessions: Sessions,
    db: Db,
    app_handle: AppHandle,
) {
    let mut reader = match reader {
        Some(r) => r,
        None => return,
    };
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line).await {
            Ok(0) => break,
            Ok(_) => {
                let text = line.trim_end_matches(['\n', '\r']).to_string();
                if !text.is_empty() {
                    store_and_emit(&id, stream, &text, &sessions, &db, &app_handle);
                }
            }
            Err(_) => break,
        }
    }
}

fn store_and_emit(
    session_id: &str,
    stream: &str,
    text: &str,
    sessions: &Sessions,
    db: &Db,
    app_handle: &AppHandle,
) {
    let timestamp = Utc::now().to_rfc3339();

    // DB write: insert event and update last_event on session row
    let event_id = {
        let conn = db.lock().unwrap();
        let _ = conn.execute(
            "INSERT INTO events (session_id, timestamp, stream, text) VALUES (?1, ?2, ?3, ?4)",
            params![session_id, &timestamp, stream, text],
        );
        let id = conn.last_insert_rowid();
        let _ = conn.execute(
            "UPDATE sessions SET last_event = ?1 WHERE id = ?2",
            params![text, session_id],
        );
        // Keep only the most recent 10,000 events per session
        let _ = conn.execute(
            "DELETE FROM events WHERE session_id=?1 AND id<=(\
                SELECT id FROM events WHERE session_id=?1 ORDER BY id DESC LIMIT 1 OFFSET 10000)",
            params![session_id],
        );
        id
    };

    // Memory update
    {
        let mut map = sessions.lock().unwrap();
        if let Some(s) = map.get_mut(session_id) {
            s.last_event = Some(text.to_string());
        }
    }

    let event = AgentEvent {
        id: event_id,
        session_id: session_id.to_string(),
        timestamp,
        stream: stream.to_string(),
        text: text.to_string(),
    };

    let _ = app_handle.emit(
        "agent-event",
        AgentEventPayload::Line {
            session_id: session_id.to_string(),
            event,
        },
    );
}

fn finalize_session(
    id: &str,
    status: &str,
    exit_code: Option<i32>,
    last_event: Option<String>,
    sessions: &Sessions,
    db: &Db,
    stop_senders: &StopMap,
    app_handle: &AppHandle,
) {
    let now = Utc::now().to_rfc3339();

    stop_senders.lock().unwrap().remove(id);

    // DB is the source of truth: only transition if DB still says "running".
    let rows = {
        let conn = db.lock().unwrap();
        conn.execute(
            "UPDATE sessions SET status=?1, ended_at=?2, exit_code=?3, last_event=COALESCE(?4, last_event) \
             WHERE id=?5 AND status='running'",
            params![status, now, exit_code, &last_event, id],
        )
        .unwrap_or(0)
    };

    if rows == 0 {
        return;
    }

    let updated_session = {
        let mut map = sessions.lock().unwrap();
        if let Some(s) = map.get_mut(id) {
            s.status = status.to_string();
            s.ended_at = Some(now.clone());
            s.exit_code = exit_code;
            if let Some(ref msg) = last_event {
                s.last_event = Some(msg.clone());
            }
        }
        map.get(id).cloned()
    };

    if let Some(session) = updated_session {
        let _ = app_handle.emit(
            "agent-event",
            AgentEventPayload::Status {
                session_id: id.to_string(),
                session,
            },
        );
    }
}
