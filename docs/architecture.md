# Corral Architecture

## Overview

Corral is a desktop agent-monitoring dashboard built with **Tauri v2** (Rust backend) and **React + TypeScript** (frontend). It lets users observe and control long-running AI agents from a single window.

## System Diagram

```
┌──────────────────────────────────────────────────┐
│  Frontend  (React 18 + TypeScript + Tailwind v4)  │
│  ┌──────────────┐  ┌────────────┐  ┌───────────┐ │
│  │ CorralDashboard│  │ AgentCard  │  │DetailPanel│ │
│  └──────┬───────┘  └─────┬──────┘  └─────┬─────┘ │
│         └────────────────┴────────────────┘       │
│                    invoke() / IPC                  │
└─────────────────────┬────────────────────────────┘
                      │  Tauri IPC bridge
┌─────────────────────▼────────────────────────────┐
│  Tauri Runtime  (Rust)                            │
│  ┌─────────────────────────────────────────────┐ │
│  │  Command handlers                           │ │
│  │  list_agents · stop_agent · restart_agent   │ │
│  └──────────────────┬──────────────────────────┘ │
│                     │ tauri::State               │
│  ┌──────────────────▼──────────────────────────┐ │
│  │  AgentStore  (Arc<Mutex<HashMap<u32,Agent>>>)│ │
│  └─────────────────────────────────────────────┘ │
│                                                   │
│  (future) subprocess / tmux integration           │
└───────────────────────────────────────────────────┘
```

## Milestone Roadmap

| Milestone | Scope |
|-----------|-------|
| **M1** (current) | Static in-memory store seeded with demo data; full IPC wiring; stop/restart mutations |
| M2 | Read live agent state from `~/.corral/state.json` written by a harness process |
| M3 | Launch agents from UI; stream stdout/stderr via Tauri events |
| M4 | Persistent history (SQLite via `tauri-plugin-sql`); cost/token graphs |

## Data Flow (Milestone 1)

```
App mount
  └─► invoke("list_agents")  ──► Rust: lock store, clone Vec<Agent>  ──► JSON ──► setState(agents)

User clicks Stop
  └─► invoke("stop_agent", {id})  ──► Rust: mutate store entry  ──► Ok
        └─► invoke("list_agents") again  ──► re-render

Polling (every 2 s)
  └─► invoke("list_agents")  ──► fresh snapshot  ──► setState(agents)
```

## Key Design Decisions

- **Polling vs. events**: M1 uses 2-second polling for simplicity. M3 will switch running agents to Tauri `emit`/`listen` for real-time stdout streaming.
- **Mutex over RwLock**: Agent mutations are infrequent; a `Mutex` keeps the code simple.
- **camelCase JSON**: The Rust struct uses `#[serde(rename_all = "camelCase")]` so TypeScript receives idiomatic field names without a translation layer.
- **Stopped ≠ Completed**: `status = "stopped"` means user-terminated; `"completed"` means the agent finished naturally. Both render as grey but carry different semantics for future filtering.
