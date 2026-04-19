use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::State as AxumState;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tokio::net::TcpListener;
use tokio_tungstenite::accept_async;
use tokio_tungstenite::tungstenite::Message;

use crate::session::SessionManager;

// ── Types ─────────────────────────────────────────────────────────────────────

type HeartbeatMap = Arc<Mutex<HashMap<String, Instant>>>;

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ProtocolMessage {
    Register {
        token: Option<String>,
        name: String,
        group: Option<String>,
        harness: Option<String>,
    },
    LogEntry {
        session_id: String,
        stream: Option<String>,
        text: String,
    },
    StatusUpdate {
        session_id: String,
        status: String,
    },
    Metric {
        session_id: String,
        tokens: Option<i64>,
        cost: Option<f64>,
    },
    Progress {
        session_id: String,
        progress: f64,
    },
    Heartbeat {
        session_id: String,
    },
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ProtocolResponse {
    Registered { session_id: String },
    Ok,
    Error { message: String },
}

// ── Entry point ───────────────────────────────────────────────────────────────

pub async fn start_servers(manager: SessionManager, app_handle: AppHandle, token: String) {
    let heartbeats: HeartbeatMap = Arc::new(Mutex::new(HashMap::new()));

    // Heartbeat monitor
    {
        let hb = Arc::clone(&heartbeats);
        let m = manager.clone();
        let ah = app_handle.clone();
        tokio::spawn(async move {
            run_heartbeat_monitor(hb, m, ah).await;
        });
    }

    // WebSocket server
    {
        let m = manager.clone();
        let ah = app_handle.clone();
        let t = token.clone();
        let hb = Arc::clone(&heartbeats);
        tokio::spawn(async move {
            run_ws_server(m, ah, t, hb).await;
        });
    }

    // HTTP server
    {
        let m = manager.clone();
        let ah = app_handle.clone();
        let t = token.clone();
        let hb = Arc::clone(&heartbeats);
        tokio::spawn(async move {
            run_http_server(m, ah, t, hb).await;
        });
    }
}

// ── WebSocket server ──────────────────────────────────────────────────────────

async fn run_ws_server(
    manager: SessionManager,
    app_handle: AppHandle,
    token: String,
    heartbeats: HeartbeatMap,
) {
    let listener = match TcpListener::bind("127.0.0.1:9700").await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[corral-protocol] WS bind failed: {e}");
            return;
        }
    };
    eprintln!("[corral-protocol] WS listening on ws://127.0.0.1:9700/ws");

    loop {
        match listener.accept().await {
            Ok((stream, _addr)) => {
                let m = manager.clone();
                let ah = app_handle.clone();
                let t = token.clone();
                let hb = Arc::clone(&heartbeats);
                tokio::spawn(async move {
                    handle_ws_connection(stream, m, ah, t, hb).await;
                });
            }
            Err(e) => eprintln!("[corral-protocol] accept error: {e}"),
        }
    }
}

async fn handle_ws_connection(
    stream: tokio::net::TcpStream,
    manager: SessionManager,
    app_handle: AppHandle,
    token: String,
    heartbeats: HeartbeatMap,
) {
    let ws_stream = match accept_async(stream).await {
        Ok(ws) => ws,
        Err(e) => {
            eprintln!("[corral-protocol] WS handshake failed: {e}");
            return;
        }
    };

    let (mut write, mut read) = ws_stream.split();
    let mut authenticated = false;

    while let Some(msg_result) = read.next().await {
        let msg = match msg_result {
            Ok(m) => m,
            Err(_) => break,
        };

        let text = match msg.into_text() {
            Ok(t) => t,
            Err(_) => continue,
        };

        let response = match serde_json::from_str::<ProtocolMessage>(&text) {
            Err(e) => ProtocolResponse::Error {
                message: format!("Parse error: {e}"),
            },
            Ok(ProtocolMessage::Register { token: msg_token, name, group, harness }) => {
                if msg_token.as_deref() == Some(token.as_str()) {
                    authenticated = true;
                    match manager.register_external(
                        name,
                        group.unwrap_or_else(|| "External".into()),
                        harness.unwrap_or_else(|| "external".into()),
                        &app_handle,
                    ) {
                        Ok(id) => {
                            heartbeats.lock().unwrap().insert(id.clone(), Instant::now());
                            ProtocolResponse::Registered { session_id: id }
                        }
                        Err(e) => ProtocolResponse::Error { message: e },
                    }
                } else {
                    ProtocolResponse::Error {
                        message: "Invalid token".into(),
                    }
                }
            }
            Ok(pm) if authenticated => {
                dispatch_message(pm, &manager, &app_handle, &heartbeats).await
            }
            Ok(_) => ProtocolResponse::Error {
                message: "Must register first with a valid token".into(),
            },
        };

        let json = serde_json::to_string(&response).unwrap_or_default();
        if write.send(Message::Text(json.into())).await.is_err() {
            break;
        }
    }
}

// ── HTTP server ───────────────────────────────────────────────────────────────

#[derive(Clone)]
struct HttpState {
    manager: SessionManager,
    app_handle: AppHandle,
    token: String,
    heartbeats: HeartbeatMap,
}

async fn run_http_server(
    manager: SessionManager,
    app_handle: AppHandle,
    token: String,
    heartbeats: HeartbeatMap,
) {
    let state = HttpState { manager, app_handle, token, heartbeats };
    let app = Router::new()
        .route("/event", post(http_event_handler))
        .with_state(state);

    let listener = match TcpListener::bind("127.0.0.1:9701").await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[corral-protocol] HTTP bind failed: {e}");
            return;
        }
    };
    eprintln!("[corral-protocol] HTTP listening on http://127.0.0.1:9701/event");

    if let Err(e) = axum::serve(listener, app).await {
        eprintln!("[corral-protocol] HTTP server error: {e}");
    }
}

async fn http_event_handler(
    AxumState(state): AxumState<HttpState>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> (StatusCode, Json<serde_json::Value>) {
    let provided_token = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "));

    if provided_token != Some(&state.token) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"type": "error", "message": "Invalid token"})),
        );
    }

    match serde_json::from_value::<ProtocolMessage>(body) {
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"type": "error", "message": format!("Parse error: {e}")})),
        ),
        Ok(ProtocolMessage::Register { name, group, harness, .. }) => {
            match state.manager.register_external(
                name,
                group.unwrap_or_else(|| "External".into()),
                harness.unwrap_or_else(|| "external".into()),
                &state.app_handle,
            ) {
                Ok(id) => {
                    state.heartbeats.lock().unwrap().insert(id.clone(), Instant::now());
                    (
                        StatusCode::OK,
                        Json(serde_json::json!({"type": "registered", "session_id": id})),
                    )
                }
                Err(e) => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({"type": "error", "message": e})),
                ),
            }
        }
        Ok(pm) => {
            let resp =
                dispatch_message(pm, &state.manager, &state.app_handle, &state.heartbeats).await;
            let value = serde_json::to_value(&resp).unwrap_or_default();
            (StatusCode::OK, Json(value))
        }
    }
}

// ── Message dispatcher ────────────────────────────────────────────────────────

async fn dispatch_message(
    msg: ProtocolMessage,
    manager: &SessionManager,
    app_handle: &AppHandle,
    heartbeats: &HeartbeatMap,
) -> ProtocolResponse {
    match msg {
        ProtocolMessage::Register { .. } => ProtocolResponse::Error {
            message: "Already registered on this connection; use a new connection to register again".into(),
        },
        ProtocolMessage::LogEntry { session_id, stream, text } => {
            let stream = stream.as_deref().unwrap_or("stdout");
            to_response(manager.append_log(&session_id, stream, &text, app_handle))
        }
        ProtocolMessage::StatusUpdate { session_id, status } => {
            to_response(manager.set_status(&session_id, &status, app_handle))
        }
        ProtocolMessage::Metric { session_id, tokens, cost } => {
            to_response(manager.set_metrics(&session_id, tokens, cost))
        }
        ProtocolMessage::Progress { session_id, progress } => {
            to_response(manager.set_progress(&session_id, progress))
        }
        ProtocolMessage::Heartbeat { session_id } => {
            heartbeats.lock().unwrap().insert(session_id, Instant::now());
            ProtocolResponse::Ok
        }
    }
}

fn to_response(result: Result<(), String>) -> ProtocolResponse {
    match result {
        Ok(_) => ProtocolResponse::Ok,
        Err(e) => ProtocolResponse::Error { message: e },
    }
}

// ── Heartbeat monitor ─────────────────────────────────────────────────────────

async fn run_heartbeat_monitor(
    heartbeats: HeartbeatMap,
    manager: SessionManager,
    app_handle: AppHandle,
) {
    let check_interval = Duration::from_secs(10);
    let stale_threshold = Duration::from_secs(30);

    loop {
        tokio::time::sleep(check_interval).await;

        let stale: Vec<String> = {
            let map = heartbeats.lock().unwrap();
            map.iter()
                .filter(|(_, last)| last.elapsed() > stale_threshold)
                .map(|(id, _)| id.clone())
                .collect()
        };

        for id in stale {
            heartbeats.lock().unwrap().remove(&id);
            // Only flag as attention if the session is still running
            if manager
                .get_session(&id)
                .map(|s| s.status == "running")
                .unwrap_or(false)
            {
                let _ = manager.set_status(&id, "attention", &app_handle);
            }
        }
    }
}
