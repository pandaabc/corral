use rusqlite::{Connection, Result};

pub fn init_db(path: &str) -> Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS sessions (
            id         TEXT    PRIMARY KEY,
            name       TEXT    NOT NULL,
            group_name TEXT    NOT NULL,
            command    TEXT    NOT NULL,
            args       TEXT    NOT NULL,
            status     TEXT    NOT NULL,
            started_at TEXT,
            ended_at   TEXT,
            exit_code  INTEGER,
            last_event TEXT
        );
        CREATE TABLE IF NOT EXISTS events (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT    NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            timestamp  TEXT    NOT NULL,
            stream     TEXT    NOT NULL,
            text       TEXT    NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, id);",
    )?;
    // Crash recovery: any session that was running at shutdown is now stale
    conn.execute(
        "UPDATE sessions SET status = 'errored' WHERE status = 'running'",
        [],
    )?;
    Ok(conn)
}
