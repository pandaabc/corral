# Event Bus

## Purpose
Bridge between backend subprocess output and the frontend React state via Tauri's IPC event system.

## Responsibilities
- Emit a Tauri event (`"agent-event"`) for every stdout/stderr line produced by a running session
- Emit a Tauri event (`"agent-event"`) when session status changes (started, completed, errored, stopped)
- Carry a typed payload so the frontend can update a single agent card without re-fetching all agents

## Non-goals
- No persistent queue; events are fire-and-forget (SQLite is the durable store)
- No filtering or routing by subscriber; all windows receive all events
- No backpressure; if the frontend is slow, events are dropped by Tauri's broadcast

## Event Types

### `agent-event`

Single event name used for all session updates. The `kind` field in the payload distinguishes them.

```typescript
type AgentEventPayload =
  | { kind: "line"; sessionId: string; event: AgentEvent }
  | { kind: "status"; sessionId: string; session: AgentSession };
```

```rust
#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AgentEventPayload {
    Line { session_id: String, event: AgentEvent },
    Status { session_id: String, session: AgentSession },
}
```

### `AgentEvent` fields
| Field | Type | Notes |
|-------|------|-------|
| `id` | `i64` | Auto-increment DB row id |
| `session_id` | `String` | Parent session UUID |
| `timestamp` | `String` | ISO 8601 UTC |
| `stream` | `String` | `"stdout"` or `"stderr"` |
| `text` | `String` | Raw line content (trailing newline stripped) |

## Error Handling
- `app_handle.emit()` errors are logged and swallowed; frontend will re-sync on next `list_agents` poll

## Dependencies
- `tauri::AppHandle` + `tauri::Emitter` trait
- `serde` with `tag` enum serialization
