# Process Runner

## Purpose
Asynchronous worker that owns a single OS child process for the lifetime of one agent session.

## Responsibilities
- Spawn the subprocess via `tokio::process::Command`
- Pipe stdout and stderr; read each stream line by line concurrently
- Forward each line to `store_and_emit` (SQLite write + Tauri event)
- Detect process exit and finalize the session status
- Honor a kill signal (`oneshot::Receiver<()>`) sent by `SessionManager::stop`

## Non-goals
- Does not manage multiple processes; one instance per session
- Does not parse log content or apply any transformation
- Does not retry on failure

## Public API

Not a public struct. Exposed as a free async function invoked via `tokio::spawn`:

```rust
async fn run_process(
    id: String,
    command: String,
    args: Vec<String>,
    sessions: Arc<Mutex<HashMap<String, AgentSession>>>,
    db: Arc<Mutex<Connection>>,
    app_handle: AppHandle,
    kill_rx: oneshot::Receiver<()>,
    stop_senders: Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>,
);
```

## Concurrency Model

```
run_process
  ├── tokio::spawn → stdout_task  (reads lines until EOF)
  ├── tokio::spawn → stderr_task  (reads lines until EOF)
  └── tokio::select!
        ├── child.wait()  → join stdout_task + stderr_task → finalize_session
        └── kill_rx       → child.kill() + abort tasks (status already set by stop())
```

## Error Handling
- Spawn failure: immediately marks session `errored` with the OS error message as `last_event`
- Read errors on stdout/stderr streams: silently breaks the read loop (EOF-equivalent)
- `child.wait()` error: marks session `errored`
- Race between natural exit and stop signal: `finalize_session` checks current status; if already `stopped`, skips the update

## Dependencies
- `tokio::process::Command` and `tokio::io::BufReader` / `AsyncBufReadExt`
- `tokio::sync::oneshot` for the kill channel
- `chrono` for event timestamps
- `rusqlite` (via shared `Arc<Mutex<Connection>>`) for event storage
- `tauri::AppHandle` + `tauri::Emitter` for frontend notification
