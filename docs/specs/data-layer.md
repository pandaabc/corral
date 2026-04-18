# Data Layer

## Purpose
SQLite-backed persistence for sessions and their streamed output events.

## Responsibilities
- Create and migrate the database schema on startup
- Provide a single `rusqlite::Connection` wrapped in `Arc<Mutex<>>` for shared access
- Mark any sessions that were `running` at last shutdown as `errored` (crash recovery)
- Store session metadata and ordered event rows

## Non-goals
- No ORM or query builder; plain `rusqlite` parameterized queries only
- No migrations framework; schema is created fresh if absent
- No WAL mode or connection pool in M1 (single writer, low volume)

## Schema

```sql
CREATE TABLE IF NOT EXISTS sessions (
    id         TEXT    PRIMARY KEY,
    name       TEXT    NOT NULL,
    group_name TEXT    NOT NULL,
    command    TEXT    NOT NULL,
    args       TEXT    NOT NULL,   -- JSON array string
    status     TEXT    NOT NULL,
    started_at TEXT,               -- ISO 8601
    ended_at   TEXT,               -- ISO 8601
    exit_code  INTEGER,
    last_event TEXT
);

CREATE TABLE IF NOT EXISTS events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT    NOT NULL,
    timestamp  TEXT    NOT NULL,   -- ISO 8601
    stream     TEXT    NOT NULL,   -- 'stdout' | 'stderr'
    text       TEXT    NOT NULL
);
```

## Startup Procedure

```rust
pub fn init_db(path: &str) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(CREATE_SCHEMA)?;
    conn.execute("UPDATE sessions SET status='errored' WHERE status='running'", [])?;
    Ok(conn)
}
```

Database file is stored at `{app_data_dir}/corral.db` (resolved via `tauri::Manager::path`).

## Error Handling
- `init_db` returns `rusqlite::Result`; caller (app setup) panics on failure — no DB means no app
- Runtime query errors are converted to `String` and surfaced as `Err` from Tauri commands
- Lock poisoning on `Arc<Mutex<Connection>>` is propagated as `Err(String)`

## Dependencies
- `rusqlite` with `bundled` feature (statically links libsqlite3)
- `serde_json` for serializing `args: Vec<String>` to/from TEXT column
