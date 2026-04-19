# Corral Architecture

## Overview

Corral is a desktop agent-monitoring dashboard built with **Tauri v2** (Rust backend) and **React + TypeScript** (frontend). It lets users observe and control long-running AI agents from a single window — whether those agents were launched by Corral itself or by any external process that speaks the Corral Protocol.

## System Diagram

```
┌──────────────────────────────────────────────────────────────┐
│  Frontend  (React 18 + TypeScript + Tailwind v4)              │
│  ┌────────────────┐  ┌────────────┐  ┌─────────────────────┐ │
│  │CorralDashboard │  │ AgentCard  │  │ ProtocolInfoModal   │ │
│  └───────┬────────┘  └─────┬──────┘  └──────────┬──────────┘ │
│          └─────────────────┴───────────────────── ┘           │
│                      invoke() / IPC / listen()                 │
└──────────────────────────┬───────────────────────────────────┘
                           │  Tauri IPC bridge
┌──────────────────────────▼───────────────────────────────────┐
│  Tauri Runtime  (Rust)                                        │
│  ┌──────────────────────────────────────────────────────────┐ │
│  │  Command handlers                                        │ │
│  │  list_agents · start_agent · stop_agent · get_events    │ │
│  │  delete_agent · get_protocol_info                       │ │
│  └─────────────────────┬────────────────────────────────────┘ │
│                        │ tauri::State                          │
│  ┌─────────────────────▼────────────────────────────────────┐ │
│  │  SessionManager  (Arc<Mutex<…>> — Clone)                 │ │
│  │  · in-memory map  · SQLite (rusqlite)                   │ │
│  └─────────────────────────────────────────────────────────┘  │
│                                                               │
│  ┌─────────────────────────────────────────────────────────┐  │
│  │  Protocol Server  (tokio background tasks)              │  │
│  │  · WebSocket  ws://localhost:9700/ws                    │  │
│  │  · HTTP POST  http://localhost:9701/event               │  │
│  │  · Heartbeat monitor (stale → "attention" in 30 s)     │  │
│  └──────────────────────────────┬──────────────────────────┘  │
└─────────────────────────────────┼─────────────────────────────┘
                                  │ Corral Protocol (JSON)
            ┌─────────────────────┼─────────────────────────┐
            │ External processes  │                         │
            │  Python SDK         │  curl / any HTTP client │
            │  CI pipelines       │  custom harness         │
            └─────────────────────┴─────────────────────────┘
```

## Milestone Roadmap

| Milestone | Scope | Status |
|-----------|-------|--------|
| **M1** | Real subprocess spawning, SQLite persistence, live event streaming | ✅ Done |
| **M2** | Corral Protocol — WebSocket + HTTP server; external agents; Python SDK | ✅ Done |
| M3 | Launch agents from UI with richer config; tmux/Docker harness adapters |
| M4 | Cost/token graphs; session replay; multi-window support |

## Data Flow

### Locally-spawned agents (M1)
```
User clicks "New Job"
  └─► invoke("start_agent")  ──► Rust: spawn subprocess
        └─► stdout/stderr lines  ──► store_and_emit()
              └─► emit("agent-event", Line)  ──► React state update
```

### External agents (M2 — WebSocket)
```
Python script
  └─► ws://localhost:9700/ws  ──► register  ──► SessionManager.register_external()
        └─► emit("agent-event", Status{running})  ──► React adds card

  └─► log_entry  ──► SessionManager.append_log()  ──► emit("agent-event", Line)
  └─► heartbeat  ──► HeartbeatMap updated
  └─► status_update  ──► SessionManager.set_status()  ──► emit("agent-event", Status)

[30 s no heartbeat]
  └─► heartbeat monitor  ──► set_status("attention")  ──► amber badge in UI
```

### External agents (M2 — HTTP)
```
curl -X POST http://localhost:9701/event
  -H "Authorization: Bearer <token>"
  -d '{"type":"register","name":"CI Job"}'
  └─► JSON response: {"type":"registered","session_id":"uuid"}
```

## Key Design Decisions

- **SessionManager is Clone**: all internal state is held behind `Arc<Mutex<…>>`, so cloning is O(1) and correct. This lets the protocol server and Tauri command handlers share the same live state without wrapping SessionManager in another Arc.
- **Ports 9700/9701**: chosen to avoid conflicts with common dev servers (3000, 8080, etc.) while staying in the unprivileged range.
- **Token in file**: the Bearer token is written to `{app_data_dir}/corral-token.txt` on first run and reused on subsequent runs. Rotating it requires deleting the file.
- **Heartbeat "attention" state**: external agents are expected to send heartbeats; 30 s silence surfaces an amber indicator rather than silently dropping the agent.
- **Polling vs. events**: Tauri `emit`/`listen` is used for real-time updates; the frontend uses no polling.
- **camelCase JSON**: Rust structs use `#[serde(rename_all = "camelCase")]` so TypeScript receives idiomatic field names without a translation layer.
