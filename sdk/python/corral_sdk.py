"""
Corral Python SDK — send agent telemetry to the Corral dashboard.

Usage::

    import asyncio
    from corral_sdk import CorralAgent

    async def main():
        async with CorralAgent(token="<token>", name="My Script") as agent:
            await agent.log("Starting…")
            for i in range(10):
                await agent.progress(i * 10, f"Step {i+1}/10")
                await agent.log(f"step {i+1} done")
            await agent.done()

    asyncio.run(main())

The token is shown in the Corral dashboard footer or returned by
``get_protocol_info`` via the Tauri IPC.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from typing import Optional

try:
    import websockets
    from websockets.asyncio.client import connect
except ImportError as exc:  # pragma: no cover
    raise ImportError(
        "corral_sdk requires the 'websockets' package: pip install websockets"
    ) from exc

CORRAL_URL = "ws://127.0.0.1:9700"


class CorralAgent:
    """Async context manager that registers an agent in the Corral dashboard."""

    def __init__(
        self,
        token: str,
        name: str,
        *,
        agent_id: Optional[str] = None,
        group: str = "Python",
        url: str = CORRAL_URL,
        heartbeat_interval: float = 30.0,
    ) -> None:
        self.token = token
        self.name = name
        self.agent_id = agent_id or str(uuid.uuid4())
        self.group = group
        self.url = url
        self.heartbeat_interval = heartbeat_interval

        self._ws = None
        self._hb_task: Optional[asyncio.Task] = None

    # ── Context manager ───────────────────────────────────────────────────────

    async def __aenter__(self) -> "CorralAgent":
        self._ws = await connect(self.url)

        # Authenticate
        await self._send({"bearer": self.token})
        resp = json.loads(await self._ws.recv())
        if not resp.get("ok"):
            await self._ws.close()
            raise PermissionError(f"Corral auth failed: {resp.get('msg')}")

        # Register
        await self._send({
            "type": "register",
            "agent_id": self.agent_id,
            "name": self.name,
            "group": self.group,
        })
        await self._ws.recv()  # ack

        # Start heartbeat loop
        self._hb_task = asyncio.create_task(self._heartbeat_loop())
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb) -> None:
        if self._hb_task:
            self._hb_task.cancel()
            try:
                await self._hb_task
            except asyncio.CancelledError:
                pass

        if exc_type is not None:
            await self.error(str(exc_val) if exc_val else "unhandled exception")

        if self._ws:
            await self._ws.close()

    # ── Public API ────────────────────────────────────────────────────────────

    async def log(self, text: str, *, stream: str = "stdout") -> None:
        """Send a log line to the dashboard."""
        await self._rpc({
            "type": "log_entry",
            "agent_id": self.agent_id,
            "stream": stream,
            "text": text,
        })

    async def err(self, text: str) -> None:
        """Send a stderr log line."""
        await self.log(text, stream="stderr")

    async def progress(self, pct: float, label: Optional[str] = None) -> None:
        """Report progress (0–100)."""
        msg: dict = {"type": "progress", "agent_id": self.agent_id, "pct": pct}
        if label is not None:
            msg["label"] = label
        await self._rpc(msg)

    async def done(self, exit_code: int = 0) -> None:
        """Mark the agent as completed."""
        await self._status("completed", exit_code)

    async def error(self, reason: str = "", exit_code: int = 1) -> None:
        """Mark the agent as errored."""
        if reason:
            await self.log(reason, stream="stderr")
        await self._status("errored", exit_code)

    # ── Helpers ───────────────────────────────────────────────────────────────

    async def _status(self, status: str, exit_code: Optional[int] = None) -> None:
        msg: dict = {"type": "status_update", "agent_id": self.agent_id, "status": status}
        if exit_code is not None:
            msg["exit_code"] = exit_code
        await self._rpc(msg)

    async def _rpc(self, payload: dict) -> dict:
        await self._send(payload)
        raw = await self._ws.recv()
        return json.loads(raw)

    async def _send(self, payload: dict) -> None:
        await self._ws.send(json.dumps(payload))

    async def _heartbeat_loop(self) -> None:
        while True:
            await asyncio.sleep(self.heartbeat_interval)
            try:
                await self._rpc({"type": "heartbeat", "agent_id": self.agent_id})
            except Exception:
                break


# ── Synchronous wrapper ───────────────────────────────────────────────────────

class SyncCorralAgent:
    """Synchronous wrapper around CorralAgent for non-async scripts."""

    def __init__(self, *args, **kwargs) -> None:
        self._kwargs = (args, kwargs)
        self._agent: Optional[CorralAgent] = None
        self._loop = asyncio.new_event_loop()

    def __enter__(self) -> "SyncCorralAgent":
        args, kwargs = self._kwargs
        self._agent = CorralAgent(*args, **kwargs)
        self._loop.run_until_complete(self._agent.__aenter__())
        return self

    def __exit__(self, *exc_info) -> None:
        self._loop.run_until_complete(self._agent.__aexit__(*exc_info))
        self._loop.close()

    def log(self, text: str, *, stream: str = "stdout") -> None:
        self._loop.run_until_complete(self._agent.log(text, stream=stream))

    def err(self, text: str) -> None:
        self._loop.run_until_complete(self._agent.err(text))

    def progress(self, pct: float, label: Optional[str] = None) -> None:
        self._loop.run_until_complete(self._agent.progress(pct, label))

    def done(self, exit_code: int = 0) -> None:
        self._loop.run_until_complete(self._agent.done(exit_code))

    def error(self, reason: str = "", exit_code: int = 1) -> None:
        self._loop.run_until_complete(self._agent.error(reason, exit_code))
