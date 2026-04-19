use rusqlite::{Connection, Result};

pub fn init_db(path: &str) -> Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sessions (
            id         TEXT    PRIMARY KEY,
            name       TEXT    NOT NULL,
            group_name TEXT    NOT NULL,
            command    TEXT    NOT NULL,
            args       TEXT    NOT NULL,
            status     TEXT    NOT NULL,
            started_at TEXT,
            ended_at   TEXT,
            exit_code  INTEGER,
            last_event TEXT,
            harness    TEXT    NOT NULL DEFAULT 'subprocess',
            tokens     INTEGER,
            cost       REAL,
            progress   REAL
        );
        CREATE TABLE IF NOT EXISTS events (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT    NOT NULL,
            timestamp  TEXT    NOT NULL,
            stream     TEXT    NOT NULL,
            text       TEXT    NOT NULL
        );",
    )?;

    // Migrate existing databases that predate M2 columns
    migrate_add_column(&conn, "sessions", "harness", "TEXT NOT NULL DEFAULT 'subprocess'");
    migrate_add_column(&conn, "sessions", "tokens", "INTEGER");
    migrate_add_column(&conn, "sessions", "cost", "REAL");
    migrate_add_column(&conn, "sessions", "progress", "REAL");

    // Crash recovery: any session that was running at shutdown is now stale
    conn.execute(
        "UPDATE sessions SET status = 'errored' WHERE status = 'running'",
        [],
    )?;
    Ok(conn)
}

fn migrate_add_column(conn: &Connection, table: &str, column: &str, type_def: &str) {
    let _ = conn.execute(
        &format!("ALTER TABLE {table} ADD COLUMN {column} {type_def}"),
        [],
    );
}
