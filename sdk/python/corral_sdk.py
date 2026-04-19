"""
Corral SDK — stream events from any Python script into the Corral dashboard.

Requirements:
    pip install websockets

Usage:
    from corral_sdk import CorralAgent

    agent = CorralAgent("My Script", group="Research", token="your-token")
    agent.log("Processing started…")
    agent.progress(50)
    agent.metric(tokens=1234, cost=0.05)
    agent.complete()
"""

import asyncio
import json
import threading
from typing import Optional


class CorralAgent:
    """
    Connects to the Corral dashboard via WebSocket and streams structured events.

    Args:
        name:    Display name shown in the dashboard.
        group:   Category label (default: "Default").
        token:   Bearer token from the Corral dashboard Protocol section.
        harness: Harness badge shown in the UI (default: "python").
        ws_url:  WebSocket URL (default: ws://localhost:9700/ws).
    """

    def __init__(
        self,
        name: str,
        *,
        group: str = "Default",
        token: str = "",
        harness: str = "python",
        ws_url: str = "ws://localhost:9700/ws",
    ) -> None:
        self._name = name
        self._group = group
        self._token = token
        self._harness = harness
        self._ws_url = ws_url
        self._session_id: Optional[str] = None
        self._ws = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._thread: Optional[threading.Thread] = None
        self._connected = threading.Event()
        self._connect_error: Optional[Exception] = None

        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._run_loop, daemon=True)
        self._thread.start()

        future = asyncio.run_coroutine_threadsafe(self._async_connect(), self._loop)
        try:
            future.result(timeout=10)
        except Exception as exc:
            raise RuntimeError(f"Failed to connect to Corral at {ws_url}: {exc}") from exc

    # ── Public API ─────────────────────────────────────────────────────────────

    def log(self, text: str, stream: str = "stdout") -> None:
        """Append a log line to the agent's output log."""
        self._send_sync({
            "type": "log_entry",
            "session_id": self._session_id,
            "stream": stream,
            "text": str(text),
        })

    def error_log(self, text: str) -> None:
        """Append a stderr log line."""
        self.log(text, stream="stderr")

    def progress(self, percent: float) -> None:
        """Report progress (0–100)."""
        self._send_sync({
            "type": "progress",
            "session_id": self._session_id,
            "progress": float(percent),
        })

    def metric(self, *, tokens: Optional[int] = None, cost: Optional[float] = None) -> None:
        """Report token usage and/or cost."""
        msg: dict = {"type": "metric", "session_id": self._session_id}
        if tokens is not None:
            msg["tokens"] = int(tokens)
        if cost is not None:
            msg["cost"] = float(cost)
        self._send_sync(msg)

    def complete(self) -> None:
        """Mark the agent as completed successfully."""
        self._send_sync({
            "type": "status_update",
            "session_id": self._session_id,
            "status": "completed",
        })

    def fail(self, message: Optional[str] = None) -> None:
        """Mark the agent as errored (optionally log a final error message)."""
        if message:
            self.error_log(message)
        self._send_sync({
            "type": "status_update",
            "session_id": self._session_id,
            "status": "errored",
        })

    # ── Internals ──────────────────────────────────────────────────────────────

    def _run_loop(self) -> None:
        asyncio.set_event_loop(self._loop)
        self._loop.run_forever()

    async def _async_connect(self) -> None:
        import websockets  # lazy import so missing dep gives a clear error

        self._ws = await websockets.connect(self._ws_url)

        register_msg = json.dumps({
            "type": "register",
            "token": self._token,
            "name": self._name,
            "group": self._group,
            "harness": self._harness,
        })
        await self._ws.send(register_msg)
        response = json.loads(await self._ws.recv())

        if response.get("type") != "registered":
            raise RuntimeError(
                f"Registration failed: {response.get('message', response)}"
            )
        self._session_id = response["session_id"]

        # Start heartbeat loop
        asyncio.ensure_future(self._heartbeat_loop())

    async def _heartbeat_loop(self) -> None:
        while self._ws and self._session_id:
            await asyncio.sleep(15)
            try:
                await self._raw_send({"type": "heartbeat", "session_id": self._session_id})
            except Exception:
                break

    def _send_sync(self, msg: dict) -> None:
        if not self._session_id or not self._loop:
            return
        future = asyncio.run_coroutine_threadsafe(self._raw_send(msg), self._loop)
        try:
            future.result(timeout=5)
        except Exception:
            pass  # dashboard might have closed; don't crash the script

    async def _raw_send(self, msg: dict) -> None:
        if self._ws:
            await self._ws.send(json.dumps(msg))
            await self._ws.recv()  # consume the server's Ok/Error response


# ── Context manager support ────────────────────────────────────────────────────

class corral_agent:
    """
    Context manager wrapper around CorralAgent.

    with corral_agent("My Script", token="xxx") as agent:
        agent.log("Hello!")
        ...
    # automatically calls agent.complete() on clean exit or agent.fail() on exception
    """

    def __init__(self, *args, **kwargs):
        self._args = args
        self._kwargs = kwargs
        self._agent: Optional[CorralAgent] = None

    def __enter__(self) -> CorralAgent:
        self._agent = CorralAgent(*self._args, **self._kwargs)
        return self._agent

    def __exit__(self, exc_type, exc_val, exc_tb) -> bool:
        if self._agent:
            if exc_type is None:
                self._agent.complete()
            else:
                self._agent.fail(str(exc_val) if exc_val else None)
        return False  # don't suppress exceptions
