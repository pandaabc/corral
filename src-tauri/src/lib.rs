mod cron;
mod db;
mod protocol;
mod scheduler;
mod session;
mod templates;

use std::sync::{Arc, Mutex};
use shlex;

use scheduler::ScheduleManager;
use session::{AgentEvent, AgentSession, SessionManager};
use tauri::{AppHandle, Manager, State};
use templates::TemplateManager;

// ── Agent commands ─────────────────────────────────────────────────────────────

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
    manager.start(name, group, parts[0].clone(), parts[1..].to_vec(), app_handle)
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

// ── Schedule commands ──────────────────────────────────────────────────────────

#[tauri::command]
async fn create_schedule(
    name: String,
    group: String,
    command_line: String,
    cron_expression: String,
    sched: State<'_, Arc<ScheduleManager>>,
) -> Result<scheduler::Schedule, String> {
    let parts = shlex::split(&command_line)
        .ok_or_else(|| "invalid command line (unmatched quotes)".to_string())?;
    if parts.is_empty() {
        return Err("command must not be empty".into());
    }
    sched.create(name, group, parts[0].clone(), parts[1..].to_vec(), cron_expression)
}

#[tauri::command]
async fn list_schedules(
    sched: State<'_, Arc<ScheduleManager>>,
) -> Result<Vec<scheduler::Schedule>, String> {
    sched.list()
}

#[tauri::command]
async fn delete_schedule(id: String, sched: State<'_, Arc<ScheduleManager>>) -> Result<(), String> {
    sched.delete(&id)
}

#[tauri::command]
async fn toggle_schedule(
    id: String,
    enabled: bool,
    sched: State<'_, Arc<ScheduleManager>>,
) -> Result<scheduler::Schedule, String> {
    sched.toggle(&id, enabled)
}

// ── Template commands ──────────────────────────────────────────────────────────

#[tauri::command]
async fn save_template(
    name: String,
    group: String,
    command_line: String,
    description: String,
    tmpl: State<'_, Arc<TemplateManager>>,
) -> Result<templates::Template, String> {
    let parts = shlex::split(&command_line)
        .ok_or_else(|| "invalid command line (unmatched quotes)".to_string())?;
    if parts.is_empty() {
        return Err("command must not be empty".into());
    }
    tmpl.save(name, group, parts[0].clone(), parts[1..].to_vec(), description)
}

#[tauri::command]
async fn list_templates(
    tmpl: State<'_, Arc<TemplateManager>>,
) -> Result<Vec<templates::Template>, String> {
    tmpl.list()
}

#[tauri::command]
async fn delete_template(id: String, tmpl: State<'_, Arc<TemplateManager>>) -> Result<(), String> {
    tmpl.delete(&id)
}

#[tauri::command]
async fn start_from_template(
    template_id: String,
    name: Option<String>,
    tmpl: State<'_, Arc<TemplateManager>>,
    manager: State<'_, Arc<SessionManager>>,
    app_handle: AppHandle,
) -> Result<AgentSession, String> {
    let all = tmpl.list()?;
    let t = all.into_iter().find(|t| t.id == template_id)
        .ok_or_else(|| "template not found".to_string())?;
    manager.start(name.unwrap_or(t.name), t.group, t.command, t.args, app_handle)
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

            let db = Arc::new(Mutex::new(conn));
            let manager = Arc::new(SessionManager::new(Arc::clone(&db)));
            let sched_mgr = Arc::new(ScheduleManager::new(Arc::clone(&db)));
            let tmpl_mgr = Arc::new(TemplateManager::new(Arc::clone(&db)));
            let token = Arc::new(uuid::Uuid::new_v4().to_string());

            app.manage(Arc::clone(&manager));
            app.manage(Arc::clone(&sched_mgr));
            app.manage(Arc::clone(&tmpl_mgr));
            app.manage(Arc::clone(&token));

            let app_handle = app.handle().clone();
            let token_clone = Arc::clone(&token);
            let manager_clone = Arc::clone(&manager);
            tokio::spawn(async move {
                protocol::start(token_clone, manager_clone, app_handle).await;
            });

            let app_handle2 = app.handle().clone();
            let db2 = Arc::clone(&db);
            let manager2 = Arc::clone(&manager);
            tokio::spawn(async move {
                scheduler::run_scheduler(db2, manager2, app_handle2).await;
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
            create_schedule,
            list_schedules,
            delete_schedule,
            toggle_schedule,
            save_template,
            list_templates,
            delete_template,
            start_from_template,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
