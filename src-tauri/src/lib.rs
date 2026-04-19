mod db;
mod protocol;
mod session;

use serde::Serialize;
use session::{AgentEvent, AgentSession, SessionManager};
use tauri::{AppHandle, Manager, State};

// ── Protocol state ────────────────────────────────────────────────────────────

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtocolState {
    pub ws_port: u16,
    pub http_port: u16,
    pub token: String,
}

// ── Tauri commands ────────────────────────────────────────────────────────────

#[tauri::command]
async fn list_agents(manager: State<'_, SessionManager>) -> Result<Vec<AgentSession>, String> {
    Ok(manager.list())
}

#[tauri::command]
async fn start_agent(
    name: String,
    group: String,
    command: String,
    args: Vec<String>,
    manager: State<'_, SessionManager>,
    app_handle: AppHandle,
) -> Result<AgentSession, String> {
    manager.start(name, group, command, args, app_handle)
}

#[tauri::command]
async fn stop_agent(id: String, manager: State<'_, SessionManager>) -> Result<(), String> {
    manager.stop(&id)
}

#[tauri::command]
async fn get_events(
    id: String,
    limit: Option<i64>,
    manager: State<'_, SessionManager>,
) -> Result<Vec<AgentEvent>, String> {
    manager.get_events(&id, limit.unwrap_or(200))
}

#[tauri::command]
async fn delete_agent(id: String, manager: State<'_, SessionManager>) -> Result<(), String> {
    manager.delete(&id)
}

#[tauri::command]
async fn get_protocol_info(
    proto: State<'_, ProtocolState>,
) -> Result<ProtocolState, String> {
    Ok(proto.inner().clone())
}

// ── App entry point ───────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            std::fs::create_dir_all(&data_dir).expect("failed to create app data dir");

            // Initialize SQLite
            let db_path = data_dir.join("corral.db");
            let conn = db::init_db(db_path.to_str().unwrap())
                .expect("failed to initialize SQLite database");

            // Load or generate protocol token
            let token_path = data_dir.join("corral-token.txt");
            let token = if token_path.exists() {
                std::fs::read_to_string(&token_path)
                    .unwrap_or_default()
                    .trim()
                    .to_string()
            } else {
                let t = uuid::Uuid::new_v4().to_string();
                let _ = std::fs::write(&token_path, &t);
                t
            };

            let protocol_state = ProtocolState {
                ws_port: 9700,
                http_port: 9701,
                token: token.clone(),
            };

            let manager = SessionManager::new(conn);

            // Start protocol servers (WS + HTTP) as background tasks
            {
                let m = manager.clone();
                let ah = app.handle().clone();
                let t = token.clone();
                tokio::spawn(async move {
                    protocol::start_servers(m, ah, t).await;
                });
            }

            app.manage(manager);
            app.manage(protocol_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_agents,
            start_agent,
            stop_agent,
            get_events,
            delete_agent,
            get_protocol_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
