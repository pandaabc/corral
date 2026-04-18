# Component Specs

## Frontend Components

### `CorralDashboard` (root)

**File**: `src/components/CorralDashboard.tsx`

**State**
| Name | Type | Purpose |
|------|------|---------|
| `agents` | `Agent[]` | Live agent list from backend |
| `loading` | `boolean` | Shows skeleton on first load |
| `error` | `string \| null` | Surface IPC errors |
| `selectedAgent` | `Agent \| null` | Drives DetailPanel |
| `filter` | `string` | Active tab filter (`all` / status key) |
| `searchQuery` | `string` | Text filter across name + activity |
| `viewMode` | `"grid" \| "list"` | Card grid vs. compact rows |

**Effects**
- On mount: call `invoke("list_agents")`, set `agents`, clear `loading`
- Polling interval (2 s): repeat `invoke("list_agents")`, merge into state
- Cleanup: `clearInterval` on unmount

**Derived values** (computed from `agents` state, not hardcoded)
- `running`, `completed`, `errored`, `needsAttention` counts
- `totalCost` sum

---

### `AgentCard`

Compact card rendered in grid or list mode.

**Props**
```ts
{
  agent: Agent;
  onClick: (a: Agent) => void;
  onStop: (id: number) => void;
  onRestart: (id: number) => void;
}
```

**Behaviour**
- Stop/pause icon → calls `onStop(agent.id)`
- Restart icon → calls `onRestart(agent.id)`
- Card body click → calls `onClick(agent)`

---

### `DetailPanel`

Full-detail modal overlay.

**Props**
```ts
{
  agent: Agent;
  onClose: () => void;
  onStop: (id: number) => void;
  onRestart: (id: number) => void;
}
```

**Layout sections**
1. Header (name, group, harness, status dot, close button)
2. Metrics grid (elapsed, cost, tokens, tool calls)
3. Current activity + progress bar
4. Recent events list (started at, tool call count, last event)
5. Action buttons (Stop / Restart / Archive / View Full Logs)

---

### `StatusDot`

```ts
{ status: StatusKey; pulse: boolean }
```

Renders a coloured dot with optional CSS `animate-ping` ring for running agents.

---

### `ProgressBar`

```ts
{ value: number | null; status: StatusKey }
```

Returns `null` when `value` is `null`. Color tracks status.

---

## Data Model

### TypeScript `Agent`

```ts
interface Agent {
  id: number;
  name: string;
  group: string;
  status: "running" | "completed" | "errored" | "stopped";
  health: "healthy" | "attention" | "errored";
  elapsed: string;
  elapsedSeconds: number;
  cost: string;
  tokens: string;
  activity: string;
  progress: number | null;
  harness: string;
  startedAt: string;
  toolCalls: number;
  lastEvent: string;
}
```

`status: "stopped"` is set by `stop_agent`; it renders the same grey palette as `"completed"` but is tracked separately.

---

## Tauri Commands (Rust)

### `list_agents() -> Vec<Agent>`

Returns all agents sorted by `id`. No arguments.

### `stop_agent(id: u32) -> Result<(), String>`

If the agent is `running`, sets:
- `status` → `"stopped"`
- `activity` → `"Stopped by user"`
- `last_event` → `"Manually stopped"`

### `restart_agent(id: u32) -> Result<(), String>`

Sets:
- `status` → `"running"`
- `health` → `"healthy"`
- `activity` → `"Restarting..."`
- `last_event` → `"Manually restarted"`

---

## Rust `Agent` Struct

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub id: u32,
    pub name: String,
    pub group: String,
    pub status: String,
    pub health: String,
    pub elapsed: String,
    pub elapsed_seconds: u64,
    pub cost: String,
    pub tokens: String,
    pub activity: String,
    pub progress: Option<u32>,
    pub harness: String,
    pub started_at: String,
    pub tool_calls: u32,
    pub last_event: String,
}
```

`#[serde(rename_all = "camelCase")]` ensures `elapsed_seconds` → `elapsedSeconds` etc. in the JSON payload received by the frontend.

---

## `AgentStore` (Rust)

```rust
pub struct AgentStore(pub Mutex<HashMap<u32, Agent>>);
```

Registered with Tauri via `.manage(AgentStore(...))`. Commands receive it as `store: State<'_, AgentStore>`.
