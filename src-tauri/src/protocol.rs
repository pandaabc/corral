use std::sync::Arc;

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::{accept_async, tungstenite::Message};

use crate::session::SessionManager;

pub const PROTOCOL_PORT: u16 = 9700;

// ── Wire types ────────────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum InboundMsg {
    Register {
        agent_id: String,
        name: String,
        group: Option<String>,
    },
    LogEntry {
        agent_id: String,
        stream: Option<String>,
        text: String,
    },
    StatusUpdate {
        agent_id: String,
        status: String,
        exit_code: Option<i32>,
    },
    Progress {
        agent_id: String,
        pct: f32,
        label: Option<String>,
    },
    Heartbeat {
        agent_id: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum OutboundMsg {
    Ack { ok: bool, msg: Option<String> },
    Error { msg: String },
}

fn ack_ok() -> Message {
    let s = serde_json::to_string(&OutboundMsg::Ack { ok: true, msg: None }).unwrap();
    Message::Text(s.into())
}

fn ack_err(msg: &str) -> Message {
    let s = serde_json::to_string(&OutboundMsg::Error { msg: msg.to_string() }).unwrap();
    Message::Text(s.into())
}

// ── Server entry point ────────────────────────────────────────────────────────

pub async fn start(
    token: Arc<String>,
    manager: Arc<SessionManager>,
    app: AppHandle,
) {
    let addr = format!("127.0.0.1:{}", PROTOCOL_PORT);
    let listener = match TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[protocol] failed to bind {}: {}", addr, e);
            return;
        }
    };
    eprintln!("[protocol] listening on ws://{}", addr);

    loop {
        match listener.accept().await {
            Ok((stream, peer)) => {
                eprintln!("[protocol] connection from {}", peer);
                let tok = Arc::clone(&token);
                let mgr = Arc::clone(&manager);
                let app2 = app.clone();
                tokio::spawn(async move {
                    handle_connection(stream, tok, mgr, app2).await;
                });
            }
            Err(e) => {
                eprintln!("[protocol] accept error: {}", e);
            }
        }
    }
}

async fn handle_connection(
    stream: TcpStream,
    token: Arc<String>,
    manager: Arc<SessionManager>,
    app: AppHandle,
) {
    let ws = match accept_async(stream).await {
        Ok(ws) => ws,
        Err(e) => {
            eprintln!("[protocol] WS handshake error: {}", e);
            return;
        }
    };

    let (mut sink, mut source) = ws.split();
    let mut authed = false;

    while let Some(msg) = source.next().await {
        let msg = match msg {
            Ok(m) => m,
            Err(_) => break,
        };

        let text = match msg {
            Message::Text(t) => t.to_string(),
            Message::Close(_) => break,
            Message::Ping(d) => {
                let _ = sink.send(Message::Pong(d)).await;
                continue;
            }
            _ => continue,
        };

        // First message must be auth
        if !authed {
            #[derive(Deserialize)]
            struct Auth { bearer: String }
            match serde_json::from_str::<Auth>(&text) {
                Ok(a) if a.bearer == *token => {
                    authed = true;
                    let _ = sink.send(ack_ok()).await;
                }
                _ => {
                    let _ = sink.send(ack_err("unauthorized")).await;
                    break;
                }
            }
            continue;
        }

        let reply = match serde_json::from_str::<InboundMsg>(&text) {
            Ok(msg) => dispatch(msg, &manager, &app),
            Err(e) => ack_err(&e.to_string()),
        };
        if sink.send(reply).await.is_err() {
            break;
        }
    }
}

fn dispatch(msg: InboundMsg, manager: &Arc<SessionManager>, app: &AppHandle) -> Message {
    match msg {
        InboundMsg::Register { agent_id, name, group } => {
            let g = group.unwrap_or_else(|| "External".into());
            match manager.register_external(agent_id, name, g, app.clone()) {
                Ok(_) => ack_ok(),
                Err(e) => ack_err(&e),
            }
        }
        InboundMsg::LogEntry { agent_id, stream, text } => {
            let s = stream.as_deref().unwrap_or("stdout");
            manager.append_event(&agent_id, s, &text, app);
            ack_ok()
        }
        InboundMsg::StatusUpdate { agent_id, status, exit_code } => {
            match manager.update_status(&agent_id, &status, exit_code, app.clone()) {
                Ok(_) => ack_ok(),
                Err(e) => ack_err(&e),
            }
        }
        InboundMsg::Progress { agent_id, pct, label } => {
            let text = label.unwrap_or_else(|| format!("{:.0}%", pct));
            manager.append_event(&agent_id, "stdout", &text, app);
            ack_ok()
        }
        InboundMsg::Heartbeat { .. } => ack_ok(),
    }
}
