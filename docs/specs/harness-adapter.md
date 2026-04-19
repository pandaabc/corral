# Harness Adapter

## Purpose
Abstraction layer between the session manager and the concrete process-running strategy, enabling future harness types (tmux, Docker, SSH) without changing the session layer.

## Responsibilities
- Define a trait that any harness implementation must satisfy
- Provide `SubprocessHarness` as the M1 concrete implementation (raw OS subprocess)
- Carry harness-specific metadata (display name, icon key) for the frontend

## Non-goals
- No routing logic or harness selection in M1 (only `SubprocessHarness` exists)
- No plugin loading; implementations are compiled in

## Trait Definition

```rust
#[async_trait]
pub trait Harness: Send + Sync {
    /// Human-readable name shown in the UI (e.g. "subprocess", "tmux")
    fn name(&self) -> &'static str;

    /// Start a job. Returns a kill-signal sender and the child's PID.
    async fn start(
        &self,
        command: &str,
        args: &[String],
    ) -> Result<(tokio::sync::oneshot::Sender<()>, u32), String>;

    /// Send text to the process's stdin (optional; may return Err if unsupported).
    async fn send_input(&self, pid: u32, text: &str) -> Result<(), String>;
}
```

## `SubprocessHarness`

```rust
pub struct SubprocessHarness;

#[async_trait]
impl Harness for SubprocessHarness {
    fn name(&self) -> &'static str { "subprocess" }

    async fn start(&self, command: &str, args: &[String])
        -> Result<(oneshot::Sender<()>, u32), String> { ... }

    async fn send_input(&self, _pid: u32, _text: &str) -> Result<(), String> {
        Err("stdin not supported on SubprocessHarness".into())
    }
}
```

## External Harness (M2 — Corral Protocol)

Agents that are not launched by Corral itself connect via the **Corral Protocol** (WebSocket or HTTP). These appear in the dashboard with the harness label the client supplied in the `register` message (e.g. `"python"`, `"claude-code"`, `"ci"`).

External agents are registered via `SessionManager::register_external()` and have:
- `command = ""` (no local process)
- `harness = <whatever the client sent>`
- Heartbeat monitoring: marked `"attention"` if silent for 30 s

See [`docs/specs/corral-protocol.md`](./corral-protocol.md) for the full wire protocol.

## Future Harness Ideas
| Name | Description |
|------|-------------|
| `TmuxHarness` | Spawns in a named tmux window; attaches to existing sessions |
| `DockerHarness` | `docker run` with volume mounts; stop via `docker stop` |
| `SshHarness` | Runs command on a remote host over SSH |
| `ClaudeCodeFarmHarness` | Wraps the `claude` CLI with agent-farm flags |
| `ExternalHarness` | Already live as the Corral Protocol (M2) |

## Error Handling
- `start` returns `Err(String)` if the executable cannot be found or spawned
- `send_input` returns `Err` for harnesses that don't support stdin (e.g. subprocess after spawn)

## Dependencies
- `tokio::process` for `SubprocessHarness`
- `async_trait` crate for object-safe async trait
- `tokio::sync::oneshot` for kill channel
- `tokio-tungstenite` + `axum` for the External (Protocol) harness
