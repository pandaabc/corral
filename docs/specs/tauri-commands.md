# Tauri Commands

## Purpose
IPC boundary between the React frontend and the Rust backend. Each command is an async Tauri handler registered in `invoke_handler`.

## Responsibilities
- Validate minimal input constraints (non-empty command string)
- Delegate to `SessionManager` methods
- Return serializable types or `String` errors (Tauri maps `Err(String)` to a rejected JS promise)

## Non-goals
- No business logic; commands are thin shims
- No authentication or authorization in M1

## Commands

### `list_agents() → Vec<AgentSession>`
Returns all sessions sorted by `started_at`. Called on mount and periodically to sync state.

### `start_agent(name, group, command, args) → AgentSession`
| Param | Type | Notes |
|-------|------|-------|
| `name` | `String` | Display label |
| `group` | `String` | Category namespace |
| `command` | `String` | Executable; must not be empty |
| `args` | `Vec<String>` | CLI arguments |

Returns the newly created `AgentSession` (status = `"running"`).

### `stop_agent(id) → ()`
Sends kill signal to the process worker and sets status to `"stopped"`.  
No-op if session is not in `running` state.

### `get_events(id, limit) → Vec<AgentEvent>`
Returns the `limit` most recent events for session `id`, ordered newest-first from SQLite.

### `delete_agent(id) → ()`
Removes session and all its events from SQLite and in-memory map.  
Returns `Err` if session is still `running`.

## Error Handling
All commands return `Result<T, String>`. The frontend checks for errors on the promise and displays them as toast notifications or inline error state.

## Signatures (Rust)

```rust
#[tauri::command]
async fn list_agents(manager: State<'_, SessionManager>) -> Result<Vec<AgentSession>, String>;

#[tauri::command]
async fn start_agent(name: String, group: String, command: String, args: Vec<String>,
    manager: State<'_, SessionManager>, app_handle: AppHandle) -> Result<AgentSession, String>;

#[tauri::command]
async fn stop_agent(id: String, manager: State<'_, SessionManager>) -> Result<(), String>;

#[tauri::command]
async fn get_events(id: String, limit: Option<i64>,
    manager: State<'_, SessionManager>) -> Result<Vec<AgentEvent>, String>;

#[tauri::command]
async fn delete_agent(id: String, manager: State<'_, SessionManager>) -> Result<(), String>;
```

## Dependencies
- `tauri::State` for dependency injection
- `tauri::AppHandle` for passing to `start_agent`
- `SessionManager` as Tauri managed state
