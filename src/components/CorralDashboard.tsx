import { useState, useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// ── Types ─────────────────────────────────────────────────────────────────────

interface Agent {
  id: string;
  name: string;
  group: string;
  command: string;
  args: string[];
  status: "running" | "completed" | "errored" | "stopped" | "attention";
  harness: string;
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  lastEvent: string | null;
  tokens: number | null;
  cost: number | null;
  progress: number | null;
}

interface AgentEvent {
  id: number;
  sessionId: string;
  timestamp: string;
  stream: "stdout" | "stderr";
  text: string;
}

interface ProtocolInfo {
  wsPort: number;
  httpPort: number;
  token: string;
}

type AgentEventPayload =
  | { kind: "line"; sessionId: string; event: AgentEvent }
  | { kind: "status"; sessionId: string; session: Agent };

type StatusKey = "running" | "completed" | "errored" | "stopped" | "attention";

// ── Status config ─────────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<StatusKey, { dot: string; text: string; label: string; bg: string; border: string }> = {
  running:   { dot: "bg-emerald-400", text: "text-emerald-400", label: "Running",   bg: "bg-emerald-400/10", border: "border-emerald-400/20" },
  completed: { dot: "bg-zinc-400",    text: "text-zinc-400",    label: "Completed", bg: "bg-zinc-400/10",    border: "border-zinc-400/20"    },
  errored:   { dot: "bg-red-400",     text: "text-red-400",     label: "Errored",   bg: "bg-red-400/10",     border: "border-red-400/20"     },
  stopped:   { dot: "bg-zinc-500",    text: "text-zinc-500",    label: "Stopped",   bg: "bg-zinc-500/10",    border: "border-zinc-500/20"    },
  attention: { dot: "bg-amber-400",   text: "text-amber-400",   label: "Attention", bg: "bg-amber-400/10",   border: "border-amber-400/20"   },
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function getStatusKey(agent: Agent): StatusKey {
  return (STATUS_CONFIG[agent.status as StatusKey] ? agent.status : "errored") as StatusKey;
}

function formatElapsed(agent: Agent): string {
  const start = agent.startedAt ? new Date(agent.startedAt).getTime() : null;
  if (!start) return "—";
  const end = agent.endedAt ? new Date(agent.endedAt).getTime() : Date.now();
  const secs = Math.max(0, Math.floor((end - start) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function HarnessBadge({ harness }: { harness: string }) {
  if (harness === "subprocess") return null;
  return (
    <span className="text-xs px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 font-mono shrink-0">
      {harness}
    </span>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function StatusDot({ status, pulse }: { status: StatusKey; pulse: boolean }) {
  const cfg = STATUS_CONFIG[status];
  return (
    <span className="relative flex h-2.5 w-2.5">
      {pulse && <span className={`absolute inline-flex h-full w-full rounded-full ${cfg.dot} opacity-50 animate-ping`} />}
      <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${cfg.dot}`} />
    </span>
  );
}

function AgentCard({
  agent,
  elapsed,
  onClick,
  onStop,
  onDelete,
}: {
  agent: Agent;
  elapsed: string;
  onClick: (a: Agent) => void;
  onStop: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const sk = getStatusKey(agent);
  const cfg = STATUS_CONFIG[sk];
  const activity = agent.lastEvent ?? (agent.status === "running" ? "Starting…" : agent.status);

  return (
    <button
      onClick={() => onClick(agent)}
      className={`w-full text-left rounded-xl border ${cfg.border} ${cfg.bg} backdrop-blur-sm p-4 hover:bg-zinc-800/80 transition-all duration-200 hover:scale-[1.01] hover:shadow-lg hover:shadow-black/20 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 group`}
    >
      <div className="flex items-start justify-between mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <StatusDot status={sk} pulse={sk === "running" || sk === "attention"} />
          <h3 className="text-sm font-semibold text-zinc-100 truncate">{agent.name}</h3>
          <HarnessBadge harness={agent.harness} />
        </div>
        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${cfg.bg} ${cfg.text} border ${cfg.border} shrink-0 ml-2`}>
          {cfg.label}
        </span>
      </div>

      <p className="text-xs text-zinc-400 mb-3 line-clamp-1 font-mono">{activity}</p>

      {agent.progress != null && (
        <div className="mb-2">
          <div className="w-full bg-zinc-700/50 rounded-full h-1">
            <div
              className="bg-indigo-500 h-1 rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, Math.max(0, agent.progress))}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex items-center justify-between mt-1">
        <div className="flex items-center gap-3 text-xs text-zinc-500">
          <span className="flex items-center gap-1">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>
            {elapsed}
          </span>
          <span className="flex items-center gap-1 truncate max-w-[140px]" title={agent.group}>
            <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M9 3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V9" /><polyline points="9 3 9 9 3 9" /></svg>
            <span className="truncate">{agent.group}</span>
          </span>
          {agent.tokens != null && (
            <span className="text-zinc-600">{agent.tokens.toLocaleString()}tok</span>
          )}
        </div>

        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          {agent.status === "running" && (
            <span
              onClick={(e) => { e.stopPropagation(); onStop(agent.id); }}
              className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-red-400 transition-colors cursor-pointer"
              title="Stop"
            >
              <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="1" /></svg>
            </span>
          )}
          {agent.status !== "running" && (
            <span
              onClick={(e) => { e.stopPropagation(); onDelete(agent.id); }}
              className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-red-400 transition-colors cursor-pointer"
              title="Delete"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>
            </span>
          )}
          <span className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-indigo-400 transition-colors" title="Open">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3" /></svg>
          </span>
        </div>
      </div>
    </button>
  );
}

function DetailPanel({
  agent,
  elapsed,
  onClose,
  onStop,
  onDelete,
}: {
  agent: Agent;
  elapsed: string;
  onClose: () => void;
  onStop: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const sk = getStatusKey(agent);
  const cfg = STATUS_CONFIG[sk];
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(true);
  const eventsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    invoke<AgentEvent[]>("get_events", { id: agent.id, limit: 200 })
      .then((evs) => setEvents(evs.reverse()))
      .catch(() => setEvents([]))
      .finally(() => setLoadingEvents(false));
  }, [agent.id]);

  // Append new live events for this session
  useEffect(() => {
    const unlisten = listen<AgentEventPayload>("agent-event", ({ payload }) => {
      if (payload.kind === "line" && payload.sessionId === agent.id) {
        setEvents((prev) => [...prev, payload.event]);
        setTimeout(() => eventsEndRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
      }
    });
    return () => { unlisten.then((f) => f()); };
  }, [agent.id]);

  const metricCells = [
    { label: "Elapsed",   value: elapsed },
    { label: "Harness",  value: agent.harness },
    { label: "Exit Code", value: agent.exitCode != null ? String(agent.exitCode) : "—" },
    ...(agent.tokens != null ? [{ label: "Tokens", value: agent.tokens.toLocaleString() }] : []),
    ...(agent.cost != null ? [{ label: "Cost", value: `$${agent.cost.toFixed(4)}` }] : []),
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-zinc-900 border border-zinc-700/50 rounded-2xl w-full max-w-2xl mx-4 shadow-2xl shadow-black/50 overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        {/* Header */}
        <div className={`px-6 py-4 border-b border-zinc-700/50 ${cfg.bg} shrink-0`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <StatusDot status={sk} pulse={sk === "running" || sk === "attention"} />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-zinc-100 truncate">{agent.name}</h2>
                  <HarnessBadge harness={agent.harness} />
                </div>
                <span className="text-xs text-zinc-400">{agent.group}</span>
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-700/50 text-zinc-400 hover:text-zinc-200 transition-colors shrink-0 ml-3">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>

        {/* Metrics */}
        <div className={`grid gap-px bg-zinc-700/30 shrink-0`} style={{ gridTemplateColumns: `repeat(${metricCells.length}, 1fr)` }}>
          {metricCells.map((m) => (
            <div key={m.label} className="bg-zinc-900 px-4 py-3 text-center overflow-hidden">
              <div className="text-xs text-zinc-500 mb-0.5">{m.label}</div>
              <div className="text-sm font-semibold text-zinc-200 truncate" title={m.value}>{m.value}</div>
            </div>
          ))}
        </div>

        {/* Progress bar */}
        {agent.progress != null && (
          <div className="px-6 py-2 border-b border-zinc-700/30 shrink-0">
            <div className="flex items-center gap-2">
              <div className="flex-1 bg-zinc-700/50 rounded-full h-1.5">
                <div
                  className="bg-indigo-500 h-1.5 rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(0, agent.progress))}%` }}
                />
              </div>
              <span className="text-xs text-zinc-500 w-10 text-right">{Math.round(agent.progress)}%</span>
            </div>
          </div>
        )}

        {/* Last event */}
        {agent.lastEvent && (
          <div className="px-6 py-3 border-b border-zinc-700/30 shrink-0">
            <div className="text-xs text-zinc-500 mb-1 uppercase tracking-wider font-medium">Last Output</div>
            <p className={`text-sm font-mono ${sk === "errored" ? "text-red-400" : "text-zinc-300"} truncate`}>
              {agent.lastEvent}
            </p>
          </div>
        )}

        {/* Events log */}
        <div className="flex-1 overflow-auto px-6 py-4 min-h-0">
          <div className="text-xs text-zinc-500 mb-3 uppercase tracking-wider font-medium">
            Output Log {events.length > 0 && <span className="text-zinc-600 normal-case tracking-normal ml-1">({events.length} lines)</span>}
          </div>
          {loadingEvents ? (
            <div className="text-xs text-zinc-600 animate-pulse">Loading events…</div>
          ) : events.length === 0 ? (
            <div className="text-xs text-zinc-600">No output yet.</div>
          ) : (
            <div className="space-y-1 font-mono text-xs">
              {events.map((ev) => (
                <div key={ev.id} className="flex gap-2 items-start">
                  <span className="text-zinc-600 shrink-0 w-20 text-right">{formatTime(ev.timestamp)}</span>
                  <span className={`shrink-0 w-12 text-center px-1 rounded text-xs ${ev.stream === "stderr" ? "text-red-400 bg-red-400/10" : "text-zinc-500 bg-zinc-800"}`}>
                    {ev.stream}
                  </span>
                  <span className="text-zinc-300 whitespace-pre-wrap break-all">{ev.text}</span>
                </div>
              ))}
              <div ref={eventsEndRef} />
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="px-6 py-4 border-t border-zinc-700/30 flex items-center gap-2 shrink-0">
          {agent.status === "running" && (
            <button
              onClick={() => { onStop(agent.id); onClose(); }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-400/10 text-red-400 border border-red-400/20 hover:bg-red-400/20 transition-colors"
            >Stop</button>
          )}
          {agent.status !== "running" && (
            <button
              onClick={() => { onDelete(agent.id); onClose(); }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-700 text-zinc-300 border border-zinc-600 hover:bg-zinc-600 transition-colors"
            >Delete</button>
          )}
          <span className="text-xs text-zinc-600 ml-2 font-mono truncate flex-1" title={[agent.command, ...agent.args].join(" ") || "(external)"}>
            {[agent.command, ...agent.args].join(" ") || "(external agent)"}
          </span>
        </div>
      </div>
    </div>
  );
}

function NewJobModal({ onClose, onSubmit }: { onClose: () => void; onSubmit: (name: string, group: string, command: string, args: string[]) => void }) {
  const [name, setName] = useState("");
  const [group, setGroup] = useState("Default");
  const [command, setCommand] = useState("");
  const [argsRaw, setArgsRaw] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim()) return;
    setSubmitting(true);
    const args = argsRaw.trim() ? argsRaw.trim().split(/\s+/) : [];
    await onSubmit(name || command, group, command.trim(), args);
    setSubmitting(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-zinc-900 border border-zinc-700/50 rounded-2xl w-full max-w-md mx-4 shadow-2xl shadow-black/50 overflow-hidden"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-zinc-700/50 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-100">New Job</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-700/50 text-zinc-400 hover:text-zinc-200 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Name <span className="text-zinc-600">(optional — defaults to command)</span></label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My Agent"
              className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition-all"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Group</label>
            <input
              type="text"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              placeholder="Default"
              className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition-all"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Command <span className="text-red-400">*</span></label>
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="python script.py"
              required
              className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-500 font-mono focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition-all"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Args <span className="text-zinc-600">(space-separated)</span></label>
            <input
              type="text"
              value={argsRaw}
              onChange={(e) => setArgsRaw(e.target.value)}
              placeholder="--flag value"
              className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-500 font-mono focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition-all"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={!command.trim() || submitting}
              className="flex-1 px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors"
            >
              {submitting ? "Starting…" : "Start Job"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-zinc-800 text-zinc-400 border border-zinc-700 hover:bg-zinc-700 text-sm font-medium transition-colors"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ProtocolInfoModal({ info, onClose }: { info: ProtocolInfo; onClose: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);

  const copy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 1500);
  };

  const wsUrl = `ws://localhost:${info.wsPort}/ws`;
  const httpUrl = `http://localhost:${info.httpPort}/event`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-zinc-900 border border-zinc-700/50 rounded-2xl w-full max-w-md mx-4 shadow-2xl shadow-black/50 overflow-hidden"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-zinc-700/50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
            <h2 className="text-base font-semibold text-zinc-100">Protocol</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-700/50 text-zinc-400 hover:text-zinc-200 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <p className="text-xs text-zinc-500">External agents connect here and stream events into the dashboard.</p>

          {[
            { label: "WebSocket", value: wsUrl, key: "ws" },
            { label: "HTTP (one-shot)", value: httpUrl, key: "http" },
            { label: "Bearer Token", value: info.token, key: "token" },
          ].map(({ label, value, key }) => (
            <div key={key}>
              <div className="text-xs text-zinc-500 mb-1 font-medium">{label}</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 text-xs bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-indigo-300 font-mono truncate">{value}</code>
                <button
                  onClick={() => copy(value, key)}
                  className="shrink-0 px-2 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-400 hover:text-zinc-200 hover:border-zinc-600 transition-colors text-xs"
                  title="Copy"
                >
                  {copied === key ? "✓" : (
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></svg>
                  )}
                </button>
              </div>
            </div>
          ))}

          <div className="pt-2 border-t border-zinc-700/30">
            <div className="text-xs text-zinc-500 mb-2 font-medium">Quick start (Python)</div>
            <pre className="text-xs bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-3 text-zinc-300 font-mono overflow-x-auto whitespace-pre">{`from corral_sdk import CorralAgent
agent = CorralAgent("My Script", token="${info.token.slice(0, 8)}…")
agent.log("Hello from Python!")
agent.complete()`}</pre>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Main dashboard ────────────────────────────────────────────────────────────

const isTauri = typeof window !== "undefined" && "__TAURI__" in window;

export default function CorralDashboard() {
  if (!isTauri) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center mx-auto">
            <svg className="w-6 h-6 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </div>
          <h1 className="text-xl font-bold">Corral</h1>
          <p className="text-zinc-400 text-sm">
            Run with <code className="bg-zinc-800 px-1.5 py-0.5 rounded font-mono text-indigo-400">npm run tauri dev</code> to connect to the backend.
          </p>
        </div>
      </div>
    );
  }
  return <DashboardApp />;
}

function DashboardApp() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [showNewJob, setShowNewJob] = useState(false);
  const [showProtocol, setShowProtocol] = useState(false);
  const [protocolInfo, setProtocolInfo] = useState<ProtocolInfo | null>(null);
  const [tick, setTick] = useState(0);

  // ── Data fetching ──────────────────────────────────────────────────────────
  const fetchAgents = useCallback(async () => {
    try {
      const data = await invoke<Agent[]>("list_agents");
      setAgents(data);
      setError(null);
      setSelectedAgent((prev) => (prev ? (data.find((a) => a.id === prev.id) ?? null) : null));
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAgents();
    invoke<ProtocolInfo>("get_protocol_info").then(setProtocolInfo).catch(() => null);
  }, [fetchAgents]);

  // ── Live event subscription ────────────────────────────────────────────────
  useEffect(() => {
    const unlisten = listen<AgentEventPayload>("agent-event", ({ payload }) => {
      if (payload.kind === "line") {
        setAgents((prev) =>
          prev.map((a) =>
            a.id === payload.sessionId ? { ...a, lastEvent: payload.event.text } : a
          )
        );
      } else if (payload.kind === "status") {
        setAgents((prev) => {
          const exists = prev.some((a) => a.id === payload.sessionId);
          if (exists) {
            return prev.map((a) => (a.id === payload.sessionId ? payload.session : a));
          }
          // New external agent registered via protocol
          return [...prev, payload.session];
        });
        setSelectedAgent((prev) =>
          prev?.id === payload.sessionId ? payload.session : prev
        );
      }
    });
    return () => { unlisten.then((f) => f()); };
  }, []);

  // ── Elapsed ticker ─────────────────────────────────────────────────────────
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // ── Actions ────────────────────────────────────────────────────────────────
  const handleStop = useCallback(async (id: string) => {
    try {
      await invoke("stop_agent", { id });
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleDelete = useCallback(async (id: string) => {
    try {
      await invoke("delete_agent", { id });
      setAgents((prev) => prev.filter((a) => a.id !== id));
      setSelectedAgent((prev) => (prev?.id === id ? null : prev));
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleNewJob = useCallback(async (name: string, group: string, command: string, args: string[]) => {
    try {
      const session = await invoke<Agent>("start_agent", { name, group, command, args });
      setAgents((prev) => [...prev, session]);
    } catch (err) {
      setError(String(err));
    }
  }, []);

  // ── Derived stats ──────────────────────────────────────────────────────────
  const running   = agents.filter((a) => a.status === "running").length;
  const completed = agents.filter((a) => a.status === "completed").length;
  const errored   = agents.filter((a) => a.status === "errored").length;
  const stopped   = agents.filter((a) => a.status === "stopped").length;
  const attention = agents.filter((a) => a.status === "attention").length;

  const filteredAgents = agents.filter((a) => {
    if (filter !== "all" && a.status !== filter) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      if (
        !a.name.toLowerCase().includes(q) &&
        !a.group.toLowerCase().includes(q) &&
        !a.command.toLowerCase().includes(q) &&
        !(a.lastEvent ?? "").toLowerCase().includes(q)
      ) return false;
    }
    return true;
  });

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Header */}
      <header className="bg-zinc-900/80 backdrop-blur border-b border-zinc-800 px-5 py-3 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-indigo-500 flex items-center justify-center">
              <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            </div>
            <span className="text-base font-bold tracking-tight">Corral</span>
          </div>
          <button
            onClick={() => setShowNewJob(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-sm font-medium transition-colors shadow-lg shadow-indigo-500/20"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path d="M12 5v14M5 12h14" /></svg>
            New Job
          </button>
        </div>

        <div className="flex items-center gap-3 flex-1 max-w-xl mx-6">
          <div className="relative flex-1">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" /></svg>
            <input
              type="text"
              placeholder="Search agents…"
              value={searchQuery}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-1.5 rounded-lg bg-zinc-800/80 border border-zinc-700/50 text-sm text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/30 transition-all"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center bg-zinc-800 rounded-lg p-0.5 border border-zinc-700/50">
            <button
              onClick={() => setViewMode("grid")}
              className={`p-1.5 rounded-md transition-colors ${viewMode === "grid" ? "bg-zinc-700 text-zinc-200" : "text-zinc-500 hover:text-zinc-300"}`}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>
            </button>
            <button
              onClick={() => setViewMode("list")}
              className={`p-1.5 rounded-md transition-colors ${viewMode === "list" ? "bg-zinc-700 text-zinc-200" : "text-zinc-500 hover:text-zinc-300"}`}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
          </div>
        </div>
      </header>

      {/* Filter bar */}
      <div className="bg-zinc-900/50 border-b border-zinc-800/50 px-5 py-2.5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1">
          {[
            { key: "all",       label: "All",       count: agents.length },
            { key: "running",   label: "Running",   count: running       },
            { key: "completed", label: "Completed", count: completed     },
            { key: "errored",   label: "Errored",   count: errored       },
            { key: "attention", label: "Attention", count: attention     },
            { key: "stopped",   label: "Stopped",   count: stopped       },
          ].map((f) => {
            const colorMap: Record<string, string> = {
              all: "text-zinc-300", running: "text-emerald-400",
              completed: "text-zinc-400", errored: "text-red-400",
              attention: "text-amber-400", stopped: "text-zinc-500",
            };
            const color = colorMap[f.key] ?? "text-zinc-400";
            const dotCfg = STATUS_CONFIG[f.key as StatusKey];
            if (f.key !== "all" && f.count === 0 && filter !== f.key) return null;
            return (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                  filter === f.key ? `bg-zinc-800 ${color}` : "text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/50"
                }`}
              >
                {dotCfg && <span className={`w-1.5 h-1.5 rounded-full ${dotCfg.dot}`} />}
                {f.label}
                <span className={`ml-0.5 ${filter === f.key ? color : "text-zinc-600"}`}>{f.count}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-4 text-xs text-zinc-500">
          <span>{running} running · {errored} errored · {completed} completed</span>
        </div>
      </div>

      {/* Main content */}
      <main className="flex-1 overflow-auto p-5">
        {error && (
          <div className="mb-4 px-4 py-3 rounded-lg bg-red-400/10 border border-red-400/20 text-red-400 text-sm flex items-center justify-between">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="ml-3 text-red-400/60 hover:text-red-400">×</button>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="rounded-xl border border-zinc-700/30 bg-zinc-800/30 p-4 h-32 animate-pulse" />
            ))}
          </div>
        ) : filteredAgents.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-zinc-600">
            {agents.length === 0 ? (
              <>
                <svg className="w-12 h-12 mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}><path d="M4 6h16M4 12h16M4 18h16" /></svg>
                <p className="text-sm">No jobs yet.</p>
                <button onClick={() => setShowNewJob(true)} className="mt-3 px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-sm font-medium transition-colors">
                  Start your first job
                </button>
              </>
            ) : (
              <>
                <svg className="w-12 h-12 mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}><circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" /></svg>
                <p className="text-sm">No agents match your filters</p>
              </>
            )}
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredAgents.map((agent) => (
              <AgentCard
                key={agent.id}
                agent={agent}
                elapsed={formatElapsed(agent)}
                onClick={setSelectedAgent}
                onStop={handleStop}
                onDelete={handleDelete}
              />
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {filteredAgents.map((agent) => {
              const sk = getStatusKey(agent);
              const cfg = STATUS_CONFIG[sk];
              return (
                <button
                  key={agent.id}
                  onClick={() => setSelectedAgent(agent)}
                  className={`w-full text-left rounded-lg border ${cfg.border} ${cfg.bg} backdrop-blur-sm px-4 py-3 hover:bg-zinc-800/80 transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500/50 flex items-center gap-4`}
                >
                  <StatusDot status={sk} pulse={sk === "running" || sk === "attention"} />
                  <span className="text-sm font-medium text-zinc-100 w-44 truncate">{agent.name}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${cfg.bg} ${cfg.text} border ${cfg.border} w-20 text-center shrink-0`}>{cfg.label}</span>
                  <HarnessBadge harness={agent.harness} />
                  <span className="text-xs text-zinc-500 w-16 text-right shrink-0">{formatElapsed(agent)}</span>
                  <span className="text-xs text-zinc-400 flex-1 truncate font-mono">{agent.lastEvent ?? agent.command}</span>
                  <span className="text-xs text-zinc-600 truncate w-24 text-right shrink-0">{agent.group}</span>
                </button>
              );
            })}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="bg-zinc-900/80 border-t border-zinc-800 px-5 py-2 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-4">
          {[
            { key: "N", action: "New Job" },
            { key: "/", action: "Search"  },
          ].map((kb) => (
            <span key={kb.key} className="flex items-center gap-1.5 text-xs">
              <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-zinc-400 font-mono text-xs min-w-[1.5rem] text-center">{kb.key}</kbd>
              <span className="text-zinc-600">{kb.action}</span>
            </span>
          ))}
          {protocolInfo && (
            <button
              onClick={() => setShowProtocol(true)}
              className="flex items-center gap-1.5 text-xs text-zinc-500 hover:text-indigo-400 transition-colors"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
              Protocol :{protocolInfo.wsPort}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-600">
          <span>Corral v2.0</span>
          <span className="w-1 h-1 rounded-full bg-zinc-700" />
          <span>{agents.length} agents</span>
          {tick > 0 && running > 0 && (
            <>
              <span className="w-1 h-1 rounded-full bg-zinc-700" />
              <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />{running} live</span>
            </>
          )}
          {attention > 0 && (
            <>
              <span className="w-1 h-1 rounded-full bg-zinc-700" />
              <span className="flex items-center gap-1 text-amber-400"><span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />{attention} attention</span>
            </>
          )}
        </div>
      </footer>

      {/* Modals */}
      {selectedAgent && (
        <DetailPanel
          agent={selectedAgent}
          elapsed={formatElapsed(selectedAgent)}
          onClose={() => setSelectedAgent(null)}
          onStop={handleStop}
          onDelete={handleDelete}
        />
      )}
      {showNewJob && (
        <NewJobModal
          onClose={() => setShowNewJob(false)}
          onSubmit={handleNewJob}
        />
      )}
      {showProtocol && protocolInfo && (
        <ProtocolInfoModal
          info={protocolInfo}
          onClose={() => setShowProtocol(false)}
        />
      )}
    </div>
  );
}
