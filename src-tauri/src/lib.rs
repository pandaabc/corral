mod db;
mod protocol;
mod session;

use std::sync::Arc;
use shlex;

use session::{AgentEvent, AgentSession, SessionManager};
use tauri::{AppHandle, Manager, State};

// ── Tauri commands ────────────────────────────────────────────────────────────

#[tauri::command]
async fn list_agents(manager: State<'_, Arc<SessionManager>>) -> Result<Vec<AgentSession>, String> {
    Ok(manager.list())
}

#[tauri::command]
async fn start_agent(
    name: String,
    group: String,
    command_line: String,
    manager: State<'_, Arc<SessionManager>>,
    app_handle: AppHandle,
) -> Result<AgentSession, String> {
    let parts = shlex::split(&command_line)
        .ok_or_else(|| "invalid command line (unmatched quotes)".to_string())?;
    if parts.is_empty() {
        return Err("command must not be empty".into());
    }
    let command = parts[0].clone();
    let args = parts[1..].to_vec();
    manager.start(name, group, command, args, app_handle)
}

#[tauri::command]
async fn stop_agent(id: String, manager: State<'_, Arc<SessionManager>>) -> Result<(), String> {
    manager.stop(&id)
}

#[tauri::command]
async fn get_events(
    id: String,
    limit: Option<i64>,
    manager: State<'_, Arc<SessionManager>>,
) -> Result<Vec<AgentEvent>, String> {
    manager.get_events(&id, limit.unwrap_or(200))
}

#[tauri::command]
async fn delete_agent(id: String, manager: State<'_, Arc<SessionManager>>) -> Result<(), String> {
    manager.delete(&id)
}

#[tauri::command]
async fn get_protocol_info(token: State<'_, Arc<String>>) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "port": protocol::PROTOCOL_PORT,
        "token": **token,
        "url": format!("ws://127.0.0.1:{}", protocol::PROTOCOL_PORT),
    }))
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

            let db_path = data_dir.join("corral.db");
            let conn = db::init_db(db_path.to_str().unwrap())
                .expect("failed to initialize SQLite database");

            let manager = Arc::new(SessionManager::new(conn));
            let token = Arc::new(uuid::Uuid::new_v4().to_string());

            app.manage(Arc::clone(&manager));
            app.manage(Arc::clone(&token));

            let app_handle = app.handle().clone();
            tokio::spawn(async move {
                protocol::start(token, manager, app_handle).await;
            });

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
