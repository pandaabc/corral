# Corral Post-M1 Engineering Review

**Reviewer:** E9 Principal Engineer  
**Date:** 2026-04-23  
**Codebase state:** post-M1 (real subprocess spawning, SQLite persistence, live event streaming)  
**Files reviewed:** all `.rs`, `.tsx`, `.ts`, `.toml`, `.md`

---

## 1. Architecture Red Flags

### Single mutex-wrapped SQLite connection will collapse under load

`type Db = Arc<Mutex<Connection>>` is the hardest constraint in the codebase. Every stdout/stderr line from every agent serializes through this one lock before it can be written. At 100 agents each producing 10 lines/sec, that's 1,000 lock acquisitions per second, each doing a synchronous SQLite write inside an async task, on a single connection with no WAL mode.

The events table also has no index on `(session_id, id)`. The query:

```sql
SELECT ... FROM events WHERE session_id = ?1 ORDER BY id DESC LIMIT ?2
```

performs a full table scan on every `get_events` call. At 100 agents × 1,000 events each, that's 100,000 rows scanned per open detail panel.

**Fix:** `PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;` at connection init, plus `CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, id)`. Also switch to `sqlx` with an async connection pool so event writes don't block the tokio runtime at all.

### Blocking I/O inside async tasks

`store_and_emit` is a synchronous function that acquires two std mutexes and does synchronous SQLite writes. It is called directly from `read_lines`, which runs inside a `tokio::spawn` task. This is a textbook tokio anti-pattern: blocking the thread pool thread for the duration of the I/O. Under load, this starves other async tasks on the same executor thread.

**Fix:** Either wrap the DB write in `tokio::task::spawn_blocking`, or use `sqlx` with true async queries.

### The WebSocket server on port 9700 does not exist

The task brief, the harness adapter spec (`docs/specs/harness-adapter.md`), and the general design language all reference external harnesses connecting over a WebSocket protocol. There is zero implementation of this anywhere in the codebase — no `tokio-tungstenite`, no TCP listener, no protocol framing. The `Harness` trait defined in the spec is also not implemented in Rust; the code uses an anonymous async closure pattern instead.

This is the single most important gap between the spec and the code. `claude_code_agent_farm` and any external harness have no integration path today.

### Global single-lock HashMap for all sessions

`Arc<Mutex<HashMap<String, AgentSession>>>` means any read of any session (including the frequent `list_agents` poll) must wait for any write to any other session. As the agent count grows, this becomes a global serialization point. An `RwLock` or per-session locking would be appropriate.

### Events grow without bound — no pruning strategy

There is no TTL, no max-rows-per-session, no archival mechanism. A 24-hour agent run producing one line per second generates 86,400 event rows. With 100 such agents, the database has 8.6M rows, none indexed properly. The app will eventually become unusable without an explicit retention policy.

---

## 2. Security Issues

### No authorization on Tauri commands

Any JavaScript executing in the WebView can invoke any Tauri command, including `start_agent`, which runs arbitrary executables. `withGlobalTauri: true` in `tauri.conf.json` makes `window.__TAURI__` globally accessible to all page scripts. The security model relies entirely on the fact that only trusted frontend code is loaded. This is acceptable for M1 but must be addressed before the WebSocket server ships — that server becomes a remote-execution endpoint unless each command is authorized.

When the WebSocket server is built, design the auth model first. A pre-shared token in a local file (like Claude Code's `~/.claude/localSettings.json`) is the right pattern for localhost-only services.

### Naive args splitting in the frontend is a correctness and potential injection issue

In `NewJobModal` (line 294 in `CorralDashboard.tsx`):

```typescript
const args = argsRaw.trim() ? argsRaw.trim().split(/\s+/) : [];
```

`--message "hello world"` becomes `["--message", '"hello', 'world"']`. The quotes are included literally in the arg strings. Any user trying to pass a quoted argument with spaces will silently corrupt their command. The backend uses `Command::new(&command).args(&args)` (no shell), so this doesn't cause shell injection, but it corrupts the actual argument values.

**Fix:** Use a proper shell-word parser. The `shlex` crate exists for Rust; for the frontend, either move arg parsing to Rust or use a JS equivalent.

### No input validation on `command` beyond empty-check

```rust
if command.trim().is_empty() {
    return Err("command must not be empty".into());
}
```

That's the entire validation. A user (or a future WebSocket client) can spawn any executable on the system. For the desktop app this is acceptable and intentional. For the WebSocket server this is not — a connected harness should only be able to spawn processes within a configured allowlist or working directory.

### No `FOREIGN KEY` pragma in SQLite

```sql
CREATE TABLE IF NOT EXISTS events (
    session_id TEXT NOT NULL,
    ...
);
```

SQLite foreign keys are disabled by default. The events table has no `FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE`. Combined with the fact that `delete_agent` manually runs two separate DELETE statements (events first, then sessions), a panic or crash between those two statements leaves orphaned events permanently.

**Fix:** `PRAGMA foreign_keys = ON;` at startup and add the `FOREIGN KEY` constraint. Then `DELETE FROM sessions WHERE id = ?1` cascades automatically and is atomic.

---

## 3. Concurrency & Correctness

### Stop/finalize race condition produces memory-DB inconsistency

This is the most subtle correctness bug in the codebase. The race:

1. Agent process exits naturally (exit code 0).
2. `run_process` wakes on `child.wait()`, joins stdout/stderr tasks.
3. Reads in-memory status: still `"running"` (stop() hasn't been called yet).
4. `finalize_session` sets memory to `"completed"`, writes DB: `completed`.
5. Concurrently, `stop()` is called (user clicks Stop milliseconds after exit).
6. `stop()` sets memory to `"stopped"` — **overwriting "completed"**.
7. `stop()` writes DB: `WHERE id=?2 AND status='running'` — **no match** (DB already says "completed").

**Final state: memory = "stopped", DB = "completed".**

The inconsistency survives restart because the DB is authoritative for persistence. After a reload, the session appears completed, but the in-memory representation before reload said stopped. The session-manager spec says memory is the "read cache" and DB is "durable", but this race makes them disagree.

**Fix:** Use a CAS (compare-and-swap) approach: do the DB update first with `WHERE status='running'` and check `rows_affected`. Only update memory if the DB update succeeded. This makes the DB the single source of truth for state transitions.

### `std::sync::Mutex` holding across synchronous SQLite I/O

Although there's no nested lock-holding (each lock acquisition block releases before the next one), `store_and_emit` holds `db.lock()` for the duration of two synchronous SQL writes. On a cold SQLite page fault this can be tens of milliseconds. In the async runtime, this parks the thread for that duration, blocking all other async tasks scheduled on the same thread.

This is distinct from the "blocking I/O in async" point above — the consequence here is runtime starvation under write bursts from multiple concurrent agents.

### `kill_rx` branch aborts stdout/stderr tasks, potentially losing tail output

```rust
_ = kill_rx => {
    child.kill().await.ok();
    stdout_task.abort();
    stderr_task.abort();
    stop_senders.lock().unwrap().remove(&id);
}
```

When the kill signal fires, stdout/stderr reader tasks are `abort()`ed immediately. Any buffered output in the kernel pipe that hadn't been read yet is discarded. For a graceful stop of a long-running agent, the last few lines of output (possibly the most diagnostic ones) are permanently lost.

**Fix:** After `child.kill()`, set a short drain timeout: `tokio::time::timeout(Duration::from_millis(200), tokio::join!(stdout_task, stderr_task))`. This captures tail output without blocking indefinitely.

### `get_events` returns newest-first but frontend reverses — creates an off-by-200 bug

```rust
// Rust: ORDER BY id DESC LIMIT ?2
// Returns newest 200 rows, most recent first.
```

```typescript
// Frontend:
.then((evs) => setEvents(evs.reverse()))
// Reverses to oldest-first from the 200-row window.
```

If an agent has produced 500 events, `get_events(id, 200)` returns events #500–#301. After `.reverse()`, the panel shows events #301–#500 in chronological order. The user sees neither the beginning (events #1–#300) nor does the "oldest first" framing hold — they're viewing a 200-event window from the middle/end. Live streaming then appends events #501+ correctly. But the initial load always shows the *most recent 200 events*, displayed oldest-first within that window. This is probably the intended UX, but it's not documented and is confusing with the `reverse()` call.

If the intent is "show oldest 200 events, then stream new ones", use `ORDER BY id ASC LIMIT ?2`. If the intent is "show newest 200 events" (i.e., a tail), keep `DESC` but don't reverse — or implement proper pagination.

---

## 4. Protocol Design Flaws

### The Corral Protocol doesn't exist yet

The task description and the harness adapter spec both describe a WebSocket protocol on port 9700. The codebase has no implementation of this. Before building it, the protocol design decisions below will matter:

**Versioning:** There is no version negotiation. A future SDK connecting to an older Corral instance will fail silently or with unintelligible errors. Design a handshake frame first: `{"version": 1, "capabilities": [...]}`.

**Authentication:** Localhost-only doesn't mean unauthenticated. Any process on the machine can connect to port 9700. A pre-shared token written to `{app_data_dir}/corral.token` on first launch, readable only by the owning user, provides process-level isolation without complexity.

**Reconnection:** The event bus spec explicitly says "events are fire-and-forget". A WebSocket client that disconnects and reconnects has no way to recover missed events — it must call `get_events` via the Tauri IPC equivalent on the WebSocket. Design a `subscribe_from_event_id` message so clients can resume from their last-seen cursor.

**Partial failures:** The harness adapter spec's `start` returns `(oneshot::Sender<()>, u32)`. If the WebSocket connection drops after `start` is sent but before the response arrives, the client doesn't know if the agent started. Design idempotent operations: `start_agent` should accept a client-provided idempotency key so re-sending is safe.

**Backpressure:** The event bus spec documents "No backpressure; if the frontend is slow, events are dropped by Tauri's broadcast." This is acceptable for the WebView (it can re-fetch). It is catastrophic for a WebSocket SDK that needs every event to build accurate state. The WebSocket layer needs flow control or a guaranteed delivery mechanism with a cursor.

---

## 5. Frontend Architecture

### 1-second tick re-renders the entire app

```typescript
const [tick, setTick] = useState(0);
useEffect(() => {
  const id = setInterval(() => setTick((t) => t + 1), 1000);
  return () => clearInterval(id);
}, []);
```

`tick` lives in `DashboardApp`. When it updates, the entire component tree re-renders. `formatElapsed` is called inside JSX (not memoized), so every `AgentCard` re-renders every second. At 100 agents this is 100 card renders per second, plus React reconciliation overhead.

**Fix:** Move elapsed display into a dedicated `<ElapsedClock startedAt={...} endedAt={...} />` component with its own local interval, or compute elapsed from a stable `useMemo` keyed on `startedAt` + `status` and invalidated by the tick in a `useCallback`.

### DetailPanel event list is unbounded

The `get_events` fetch is capped at 200, but live streaming via `setEvents((prev) => [...prev, payload.event])` has no cap. An 8-hour agent emitting 2 lines/sec accumulates 57,600 entries in the `events` state array. The DOM list (`events.map(...)`) has no virtualization.

**Fix:** Cap at a rolling window (e.g., 1,000 events) and/or use `react-window` / `@tanstack/virtual` for the event list.

### `selectedAgent` gets stale `lastEvent` from `line` events

`line` events update `agents[].lastEvent` via `setAgents(...)` but do not update `selectedAgent` directly. `selectedAgent` is re-synced only on `status` events:

```typescript
setSelectedAgent((prev) =>
  prev?.id === payload.sessionId ? payload.session : prev
);
```

Result: the `agent.lastEvent` shown in the DetailPanel header (the "Last Output" section at line 226-233) shows the value from when the panel was opened or when the last status event arrived — not the actual latest output. The log view below it is correct (driven by its own listener), but the summary section is stale.

### Keyboard shortcuts advertised but not implemented

The footer renders `N` → "New Job" and `/` → "Search" key hints (lines 667-675). There is no `keydown` listener anywhere in the file. These are dead UI.

### Accessibility gaps

- Stop/Delete controls inside `AgentCard` are `<span onClick>` elements, not `<button>`. They are not reachable by keyboard Tab navigation and have no `role="button"` or `aria-label`.
- `DetailPanel` modal has no `role="dialog"`, no `aria-modal="true"`, no focus trap, and no focus restoration to the trigger element when closed.
- Color is the sole differentiator for status in `STATUS_CONFIG` (green/red/grey dots). No text alternative is provided inside `StatusDot` for screen readers.

### Single global error string

```typescript
const [error, setError] = useState<string | null>(null);
```

All five actions (`fetchAgents`, `handleStop`, `handleDelete`, `handleNewJob`, plus the implicit DetailPanel fetches) write to the same error slot. Multiple simultaneous failures overwrite each other. The error banner disappears on any subsequent successful operation because `setError(null)` is called in `fetchAgents`. This will become confusing as the agent count grows and operations overlap.

---

## 6. What's Actually Good

**Clean kill-signal pattern.** The `oneshot::Sender<()>` kill channel with `tokio::select!` is textbook correct Tokio. The handling of the natural-exit vs. kill-signal branches is structurally sound, even with the race condition noted above.

**Crash recovery.** `UPDATE sessions SET status='errored' WHERE status='running'` on startup is simple, correct, and requires zero extra machinery. This is the right call for M1.

**No shell injection at the OS level.** `Command::new(&command).args(&args)` never invokes a shell. Arguments are passed directly as an `argv` slice. There is no shell interpolation risk on the process-spawning path.

**Spec-first documentation.** The component, session, and event bus specs in `docs/specs/` are detailed, accurate for what's implemented, and would let a new engineer understand the system in 30 minutes. This is better than most production codebases at this stage.

**Release profile.** `panic = "abort"`, `lto = true`, `codegen-units = 1`, `opt-level = "s"`, `strip = true` in `[profile.release]` is a well-considered set of tradeoffs for a desktop binary: small size, no unwinding overhead, good optimization. Whoever set this up knows what they're doing.

**TypeScript strictness.** `"strict": true`, `"noUnusedLocals": true`, `"noUnusedParameters": true` are all enabled. This is table stakes but many projects skip it.

**State machine semantics.** The distinction between `stopped` (user intent) and `completed` / `errored` (process outcome) is semantically correct and matters for future analytics and restart logic.

**Correct effect cleanup.** Both `listen` calls clean up via `unlisten.then(f => f())` and the ticker cleans up via `clearInterval`. No event listener leaks.

---

## 7. Priority Fix List

**1. SQLite WAL mode + events index (do this before any scale testing)**

```rust
conn.execute_batch(
    "PRAGMA journal_mode=WAL;
     PRAGMA synchronous=NORMAL;
     PRAGMA foreign_keys=ON;
     CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, id);"
)?;
```

Without this, the app degrades severely past 5-10 concurrent agents. This is a 10-line fix with outsized impact.

**2. Fix the stop/finalize status race condition**

In `stop()`, do the DB write first with `rows_affected` check before updating memory. In `finalize_session`, do the same: update DB with `WHERE status='running'` and only update memory if the DB was actually mutated. This makes the DB the single source of truth for state transitions and eliminates the inconsistency window.

**3. Fix args parsing — move shell-word splitting to Rust**

Remove the `split(/\s+/)` in the frontend. Add a `parse_args(raw: &str) -> Vec<String>` function in Rust using the `shlex` crate, and expose it as a Tauri command or perform the split server-side in `start_agent`. This also unblocks supporting quoted paths with spaces, which is common on Windows.

**4. Cap the DetailPanel events list and add the drain timeout on kill**

Add `setEvents((prev) => [...prev.slice(-800), payload.event])` to cap the live-streaming list. Add a 200ms drain timeout after `child.kill()` before aborting the reader tasks. Both are small changes that prevent correctness issues in long-running use.

**5. Implement keyboard shortcuts and fix `<span onClick>` controls**

The `N` and `/` shortcuts are advertised; add a `keydown` handler in `DashboardApp`. Change the stop/delete `<span>` elements to `<button type="button">`. Add `role="dialog"` and a focus trap to `DetailPanel`. These ship-blockers for accessibility take under an hour total.

---

## 8. Strategic Recommendations

### Decision 1: Design and implement the WebSocket server before writing any more harness code

The gap between the spec (WebSocket on port 9700, `Harness` trait, Python SDK) and the implementation (none of it exists) is the biggest risk in the project. Every new feature being built around a frontend-only mental model will need to be refactored once the WebSocket layer lands. Define the wire protocol now — even a simple line-delimited JSON-RPC over TCP is fine — and write the Rust server and Python client together. The auth model (pre-shared token), versioning handshake, and reconnect-with-cursor semantics described in Section 4 should be locked before any code is written.

### Decision 2: Replace the single `Arc<Mutex<Connection>>` with `sqlx` + connection pool before M3

The current model works for M1/M2 with a handful of agents. It will not survive M3 (streaming stdout/stderr from 100+ agents concurrently). `sqlx` with `SqlitePool` gives async-native queries, WAL mode works correctly with multiple readers, and it removes all blocking-in-async concerns. The migration from `rusqlite` to `sqlx` is a 2-3 day effort that pays for itself immediately. Do it now while the schema is still simple (2 tables, no migrations history).

### Decision 3: Add event retention / TTL policy before M3 ships

Decide on the retention model now, while the schema is simple:
- Option A: Keep last N events per session (e.g., 10,000). Add a trigger or a post-write cleanup query.
- Option B: Hard delete old sessions after 30 days. Add a startup cleanup.
- Option C: Archive to a separate `events_archive` table with lower query priority.

Option A is the right default for a dashboard: users expect to see recent output, not historical output from last month. Implement it as a scheduled SQLite trigger or a post-insert check in `store_and_emit`. Without this, the app becomes unusable for any user running agents continuously.

---

*This review reflects the state of the code as of commit `1c3315c`. Re-review recommended after WebSocket server implementation and before M3 (streaming) ships.*
