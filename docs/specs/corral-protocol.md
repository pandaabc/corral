# Corral Protocol v1

External agents connect to Corral via a WebSocket server running on **port 9700** (localhost only).

## Connection

```
ws://127.0.0.1:9700
```

All messages are JSON text frames.

## Authentication

The first message sent by the client must be an auth frame. The bearer token is
available via the `get_protocol_info` Tauri command (or printed to stderr on startup).

```json
{ "bearer": "<token>" }
```

Server responds:
```json
{ "type": "ack", "ok": true }
```

On failure:
```json
{ "type": "error", "msg": "unauthorized" }
```

## Messages (client → server)

### register

Register an external agent. Must be sent before any other messages for that agent ID.

```json
{
  "type": "register",
  "agent_id": "my-unique-id",
  "name": "My Agent",
  "group": "ML Training"
}
```

`group` is optional (defaults to `"External"`).

### log_entry

Append a line to the agent's output log.

```json
{
  "type": "log_entry",
  "agent_id": "my-unique-id",
  "stream": "stdout",
  "text": "Epoch 1/10 — loss: 0.342"
}
```

`stream` is optional (defaults to `"stdout"`). Use `"stderr"` for error output.

### status_update

Update the agent's status. Triggers dashboard refresh.

```json
{
  "type": "status_update",
  "agent_id": "my-unique-id",
  "status": "completed",
  "exit_code": 0
}
```

Valid statuses: `running`, `completed`, `errored`, `stopped`.
`exit_code` is optional.

### progress

Report progress. Shown as a log entry in the dashboard.

```json
{
  "type": "progress",
  "agent_id": "my-unique-id",
  "pct": 42.5,
  "label": "Epoch 4/10"
}
```

`label` is optional (defaults to `"42%"`).

### heartbeat

Keep-alive ping. Server replies with an ack.

```json
{
  "type": "heartbeat",
  "agent_id": "my-unique-id"
}
```

## Responses (server → client)

All responses follow one of these shapes:

```json
{ "type": "ack", "ok": true }
{ "type": "error", "msg": "description of the error" }
```

## Typical session flow

1. Connect to `ws://127.0.0.1:9700`
2. Send auth `{ "bearer": "<token>" }`, receive ack
3. Send `register` with your agent's ID and display name
4. Send `log_entry` messages as your process produces output
5. Optionally send `progress` updates
6. Send `status_update` with `completed` or `errored` when done
7. Close the connection

## Getting the token

From Python (before the Corral dashboard is running):

```python
import subprocess, json
info = json.loads(subprocess.check_output(
    ["corral", "protocol-info"]  # if CLI wrapper is installed
))
token = info["token"]
```

Or read it from the Corral dashboard's footer (Phase 3 adds this).

The token is regenerated each time Corral starts.
