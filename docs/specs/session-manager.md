# Session Manager

## Purpose
Owns the authoritative state of all agent sessions: in-memory fast-path reads plus SQLite durable writes.

## Responsibilities
- Create, list, stop, and delete sessions
- Maintain an in-memory `HashMap<String, AgentSession>` as the read cache
- Persist every state change to SQLite
- Drive the session state machine
- Spawn the per-session process worker task and store its kill-signal sender

## Non-goals
- Does not spawn OS processes directly (delegates to the tokio worker task)
- Does not emit Tauri events (delegates to the event store/emitter helper)
- Does not own the SQLite connection lifecycle (received from `db::init_db`)

## Public API

```rust
pub struct SessionManager { ... }

impl SessionManager {
    pub fn new(conn: rusqlite::Connection) -> Self;
    pub fn list(&self) -> Vec<AgentSession>;
    pub fn start(&self, name, group, command, args, app_handle) -> Result<AgentSession, String>;
    pub fn stop(&self, id: &str) -> Result<(), String>;
    pub fn get_events(&self, session_id: &str, limit: i64) -> Result<Vec<AgentEvent>, String>;
    pub fn delete(&self, id: &str) -> Result<(), String>;
}
```

## State Machine

```
pending ──start()──► running ──natural exit (0)──► completed
                         │
                         ├──natural exit (non-0)──► errored
                         │
                         └──stop()──────────────► stopped
```

- `pending`: reserved for future queued jobs; not used in M1
- `running`: process is live, stdout/stderr being read
- `completed`: process exited with code 0
- `errored`: process exited non-zero, failed to spawn, or was marked stale on startup
- `stopped`: user called `stop_agent`; process was killed

## Data Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `String` (UUID v4) | Primary key |
| `name` | `String` | Human label |
| `group` | `String` | Namespace/category |
| `command` | `String` | Executable path |
| `args` | `Vec<String>` | Serialized as JSON in SQLite |
| `status` | `String` | State machine value |
| `started_at` | `Option<String>` | ISO 8601 UTC |
| `ended_at` | `Option<String>` | ISO 8601 UTC |
| `exit_code` | `Option<i32>` | OS exit code |
| `last_event` | `Option<String>` | Most recent output line |

## Error Handling
- Lock poisoning: propagated as `Err(String)` to the Tauri command layer
- `stop` on non-running session: no-op (returns `Ok`)
- `delete` on running session: returns `Err("cannot delete running session")`
- SQLite errors: converted to `String` and returned as `Err`

## Dependencies
- `rusqlite` (bundled feature) for persistence
- `tokio` for spawning the worker task
- `uuid` for ID generation
- `chrono` for timestamps
- `tauri::AppHandle` passed into `start()` for event emission
