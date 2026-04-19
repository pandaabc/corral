# Corral Protocol

## Overview

The Corral Protocol allows any external process to stream events into the Corral dashboard over a persistent WebSocket connection or via one-shot HTTP requests. This enables monitoring of agents launched outside the Corral UI — Python scripts, shell jobs, CI pipelines, or any harness that can open a socket.

## Endpoints

| Transport | URL | Notes |
|-----------|-----|-------|
| WebSocket | `ws://localhost:9700/ws` | Persistent connection; token in first message |
| HTTP POST | `http://localhost:9701/event` | One-shot; `Authorization: Bearer <token>` header |

## Authentication

A Bearer token is generated on first run and stored in `{app_data_dir}/corral-token.txt`. Retrieve it via the Tauri command `get_protocol_info()` or from the Protocol section in the dashboard footer.

- **WebSocket**: include `"token": "<token>"` in the `register` message.
- **HTTP**: set the `Authorization: Bearer <token>` header on every request.

An invalid or missing token returns `{"type": "error", "message": "Invalid token"}` and, for WebSocket, closes the connection.

## Message Format

All messages are JSON objects with a required `"type"` field (snake_case string).

### Client → Server messages

#### `register`

Must be the first message on a WebSocket connection. Creates a new session in the dashboard.

```json
{
  "type": "register",
  "token": "your-bearer-token",
  "name": "My Script",
  "group": "Research",
  "harness": "python"
}
```

| Field | Required | Default | Description |
|-------|----------|---------|-------------|
| `token` | Yes (WS) | — | Auth token (omit for HTTP, use header instead) |
| `name` | Yes | — | Display name shown in dashboard |
| `group` | No | `"External"` | Category / namespace |
| `harness` | No | `"external"` | Harness label shown as badge |

**Response:**
```json
{"type": "registered", "session_id": "550e8400-e29b-41d4-a716-446655440000"}
```

Save the `session_id` — it is required in all subsequent messages.

---

#### `log_entry`

Append a line of stdout/stderr output.

```json
{
  "type": "log_entry",
  "session_id": "550e8400-...",
  "stream": "stdout",
  "text": "Processing file 42 of 100"
}
```

| Field | Required | Default | Description |
|-------|----------|---------|-------------|
| `session_id` | Yes | — | From `registered` response |
| `stream` | No | `"stdout"` | `"stdout"` or `"stderr"` |
| `text` | Yes | — | Line content (no trailing newline needed) |

---

#### `status_update`

Change the agent's status.

```json
{
  "type": "status_update",
  "session_id": "550e8400-...",
  "status": "completed"
}
```

| `status` value | Meaning |
|----------------|---------|
| `running` | Agent is active |
| `completed` | Finished successfully |
| `errored` | Finished with error |
| `stopped` | User-terminated |

---

#### `metric`

Report token usage or cost.

```json
{
  "type": "metric",
  "session_id": "550e8400-...",
  "tokens": 12345,
  "cost": 0.037
}
```

Both `tokens` and `cost` are optional; supply whichever you have.

---

#### `progress`

Report a progress percentage (0–100).

```json
{
  "type": "progress",
  "session_id": "550e8400-...",
  "progress": 42.5
}
```

---

#### `heartbeat`

Keep-alive signal. The server marks an agent as `"attention"` if no heartbeat is received for 30 seconds. Send every 10–20 seconds while the agent is running.

```json
{
  "type": "heartbeat",
  "session_id": "550e8400-..."
}
```

---

### Server → Client responses

Every message receives exactly one response.

#### `ok`
```json
{"type": "ok"}
```

#### `registered`
```json
{"type": "registered", "session_id": "550e8400-..."}
```

#### `error`
```json
{"type": "error", "message": "session abc not found"}
```

## Heartbeat Monitor

A background task runs every 10 seconds. Any session with harness `!= "subprocess"` that has not received a heartbeat in the last 30 seconds has its status set to `"attention"`. This surfaces in the dashboard as an amber indicator, prompting the user to investigate.

## Full Example (WebSocket)

```
→ {"type":"register","token":"abc123","name":"Embedder","group":"ML","harness":"python"}
← {"type":"registered","session_id":"uuid-1"}

→ {"type":"log_entry","session_id":"uuid-1","text":"Loading model…"}
← {"type":"ok"}

→ {"type":"progress","session_id":"uuid-1","progress":25}
← {"type":"ok"}

→ {"type":"metric","session_id":"uuid-1","tokens":4096,"cost":0.012}
← {"type":"ok"}

→ {"type":"heartbeat","session_id":"uuid-1"}
← {"type":"ok"}

→ {"type":"status_update","session_id":"uuid-1","status":"completed"}
← {"type":"ok"}
```

## Full Example (HTTP)

```bash
# Register
curl -s -X POST http://localhost:9701/event \
  -H "Authorization: Bearer abc123" \
  -H "Content-Type: application/json" \
  -d '{"type":"register","name":"Shell Job","group":"CI"}' | jq .
# → {"type":"registered","session_id":"uuid-2"}

# Log
curl -s -X POST http://localhost:9701/event \
  -H "Authorization: Bearer abc123" \
  -H "Content-Type: application/json" \
  -d '{"type":"log_entry","session_id":"uuid-2","text":"Build step 1/5"}'
```

## Python SDK

See `sdk/python/corral_sdk.py` for a batteries-included client:

```python
from corral_sdk import CorralAgent

agent = CorralAgent("My Script", group="Research", token="abc123")
agent.log("Processing started…")
agent.progress(50)
agent.metric(tokens=1234, cost=0.05)
agent.complete()
```
