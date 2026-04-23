use std::sync::{Arc, Mutex};

use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

type Db = Arc<Mutex<Connection>>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub id: String,
    pub name: String,
    pub group: String,
    pub command: String,
    pub args: Vec<String>,
    pub description: String,
    pub created_at: String,
}

fn row_to_template(row: &rusqlite::Row<'_>) -> rusqlite::Result<Template> {
    let args_json: String = row.get(4)?;
    Ok(Template {
        id: row.get(0)?,
        name: row.get(1)?,
        group: row.get(2)?,
        command: row.get(3)?,
        args: serde_json::from_str(&args_json).unwrap_or_default(),
        description: row.get(5)?,
        created_at: row.get(6)?,
    })
}

const COLS: &str = "id,name,group_name,command,args,description,created_at";

pub struct TemplateManager {
    db: Db,
}

impl TemplateManager {
    pub fn new(db: Db) -> Self { Self { db } }

    pub fn save(
        &self,
        name: String, group: String, command: String,
        args: Vec<String>, description: String,
    ) -> Result<Template, String> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let conn = self.db.lock().map_err(|e| e.to_string())?;
        conn.execute(
            &format!("INSERT INTO templates ({COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7)"),
            params![id, name, group, command,
                    serde_json::to_string(&args).unwrap(),
                    description, now],
        ).map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare(
            &format!("SELECT {COLS} FROM templates WHERE id=?1")
        ).map_err(|e| e.to_string())?;
        stmt.query_row(params![id], row_to_template).map_err(|e| e.to_string())
    }

    pub fn list(&self) -> Result<Vec<Template>, String> {
        let conn = self.db.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare(
            &format!("SELECT {COLS} FROM templates ORDER BY created_at DESC")
        ).map_err(|e| e.to_string())?;
        Ok(stmt.query_map([], row_to_template)
            .map_err(|e| e.to_string())?.flatten().collect())
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let conn = self.db.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM templates WHERE id=?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}
