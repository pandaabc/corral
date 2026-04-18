# Frontend State

## Purpose
React state management layer that keeps the UI in sync with the Rust backend via Tauri IPC calls and live event subscriptions.

## Responsibilities
- Fetch and maintain the list of `AgentSession` objects
- Subscribe to `"agent-event"` and merge incoming events into local state
- Tick elapsed time every second for running agents (computed from `startedAt`)
- Provide a "New Job" modal for `start_agent` invocations
- Wire Stop and Delete buttons to `stop_agent` / `delete_agent` commands
- Load per-session events when the detail panel is opened
- Gracefully degrade when running outside Tauri (browser-only mode)

## Non-goals
- No client-side caching beyond component lifecycle
- No optimistic updates; state is authoritative from the backend
- No multi-window sync in M1

## State Shape

```typescript
interface Agent {
  id: string;            // UUID
  name: string;
  group: string;
  command: string;
  args: string[];
  status: "running" | "completed" | "errored" | "stopped";
  startedAt: string | null;   // ISO 8601
  endedAt: string | null;
  exitCode: number | null;
  lastEvent: string | null;
}

interface AgentEvent {
  id: number;
  sessionId: string;
  timestamp: string;
  stream: "stdout" | "stderr";
  text: string;
}
```

## Key Hooks / Effects

### Initial load
```typescript
useEffect(() => {
  invoke<Agent[]>("list_agents").then(setAgents);
}, []);
```

### Live event subscription
```typescript
useEffect(() => {
  const unlisten = listen<AgentEventPayload>("agent-event", ({ payload }) => {
    if (payload.kind === "line") {
      setAgents(prev => prev.map(a =>
        a.id === payload.sessionId
          ? { ...a, lastEvent: payload.event.text }
          : a
      ));
    }
    if (payload.kind === "status") {
      setAgents(prev => prev.map(a =>
        a.id === payload.sessionId ? payload.session : a
      ));
    }
  });
  return () => { unlisten.then(f => f()); };
}, []);
```

### Elapsed tick
```typescript
useEffect(() => {
  const id = setInterval(() => setTick(t => t + 1), 1000);
  return () => clearInterval(id);
}, []);

function elapsed(agent: Agent): string {
  if (!agent.startedAt) return "—";
  const secs = Math.floor((Date.now() - new Date(agent.startedAt).getTime()) / 1000);
  // format as Xh Ym or Ym Zs
}
```

## New Job Modal Fields
| Field | Input Type | Maps To |
|-------|-----------|---------|
| Name | text | `name` |
| Group | text | `group` |
| Command | text | `command` |
| Args (optional) | text (space-separated) | `args` |

On submit: `invoke("start_agent", { name, group, command, args })` then append result to `agents`.

## Tauri Availability Guard

```typescript
const isTauri = typeof window !== "undefined" && "__TAURI__" in window;

if (!isTauri) {
  return (
    <div className="...">
      Run with <code>npm run tauri dev</code> to connect to the backend.
    </div>
  );
}
```

## Dependencies
- `@tauri-apps/api/core` → `invoke`
- `@tauri-apps/api/event` → `listen`
- React `useState`, `useEffect`, `useCallback`
