use std::sync::{Arc, Mutex};

use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use uuid::Uuid;

use crate::{cron, session::SessionManager};

type Db = Arc<Mutex<Connection>>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    pub id: String,
    pub name: String,
    pub group: String,
    pub command: String,
    pub args: Vec<String>,
    pub cron_expression: String,
    pub enabled: bool,
    pub last_run: Option<String>,
    pub next_run: Option<String>,
    pub created_at: String,
}

fn row_to_schedule(row: &rusqlite::Row<'_>) -> rusqlite::Result<Schedule> {
    let args_json: String = row.get(4)?;
    let enabled: i64 = row.get(6)?;
    Ok(Schedule {
        id: row.get(0)?,
        name: row.get(1)?,
        group: row.get(2)?,
        command: row.get(3)?,
        args: serde_json::from_str(&args_json).unwrap_or_default(),
        cron_expression: row.get(5)?,
        enabled: enabled != 0,
        last_run: row.get(7)?,
        next_run: row.get(8)?,
        created_at: row.get(9)?,
    })
}

const COLS: &str =
    "id,name,group_name,command,args,cron_expression,enabled,last_run,next_run,created_at";

pub struct ScheduleManager {
    db: Db,
}

impl ScheduleManager {
    pub fn new(db: Db) -> Self { Self { db } }

    pub fn create(
        &self,
        name: String, group: String, command: String,
        args: Vec<String>, cron_expression: String,
    ) -> Result<Schedule, String> {
        if !cron::is_valid(&cron_expression) {
            return Err(format!("invalid cron expression: '{}'", cron_expression));
        }
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let next = cron::next_run(&cron_expression);
        let conn = self.db.lock().map_err(|e| e.to_string())?;
        conn.execute(
            &format!("INSERT INTO schedules ({COLS}) VALUES (?1,?2,?3,?4,?5,?6,1,NULL,?7,?8)"),
            params![id, name, group, command,
                    serde_json::to_string(&args).unwrap(),
                    cron_expression, next, now],
        ).map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare(
            &format!("SELECT {COLS} FROM schedules WHERE id=?1")
        ).map_err(|e| e.to_string())?;
        stmt.query_row(params![id], row_to_schedule).map_err(|e| e.to_string())
    }

    pub fn list(&self) -> Result<Vec<Schedule>, String> {
        let conn = self.db.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare(
            &format!("SELECT {COLS} FROM schedules ORDER BY created_at DESC")
        ).map_err(|e| e.to_string())?;
        Ok(stmt.query_map([], row_to_schedule)
            .map_err(|e| e.to_string())?.flatten().collect())
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let conn = self.db.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM schedules WHERE id=?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn toggle(&self, id: &str, enabled: bool) -> Result<Schedule, String> {
        let conn = self.db.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE schedules SET enabled=?1 WHERE id=?2",
            params![enabled as i64, id],
        ).map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare(
            &format!("SELECT {COLS} FROM schedules WHERE id=?1")
        ).map_err(|e| e.to_string())?;
        stmt.query_row(params![id], row_to_schedule).map_err(|e| e.to_string())
    }
}

pub async fn run_scheduler(db: Db, manager: Arc<SessionManager>, app_handle: AppHandle) {
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        let now = Utc::now().to_rfc3339();
        let due: Vec<Schedule> = {
            let conn = match db.lock() { Ok(c) => c, Err(_) => continue };
            let mut stmt = match conn.prepare(&format!(
                "SELECT {COLS} FROM schedules WHERE enabled=1 AND next_run<=?1"
            )) { Ok(s) => s, Err(_) => continue };
            stmt.query_map(params![now], row_to_schedule)
                .ok().map(|r| r.flatten().collect()).unwrap_or_default()
        };
        for s in due {
            let next = cron::next_run(&s.cron_expression);
            if let Ok(conn) = db.lock() {
                let _ = conn.execute(
                    "UPDATE schedules SET last_run=?1, next_run=?2 WHERE id=?3",
                    params![now, next, s.id],
                );
            }
            let _ = manager.start(
                s.name, s.group, s.command, s.args, app_handle.clone(),
            );
        }
    }
}
