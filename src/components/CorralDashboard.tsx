import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";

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

type StatusKey = "running" | "attention" | "completed" | "errored" | "stopped";

const STATUS_CONFIG: Record<StatusKey, { dot: string; text: string; label: string; bg: string; border: string }> = {
  running:   { dot: "bg-emerald-400", text: "text-emerald-400", label: "Running",   bg: "bg-emerald-400/10", border: "border-emerald-400/20" },
  attention: { dot: "bg-amber-400",   text: "text-amber-400",   label: "Attention", bg: "bg-amber-400/10",   border: "border-amber-400/20"   },
  completed: { dot: "bg-zinc-400",    text: "text-zinc-400",    label: "Completed", bg: "bg-zinc-400/10",    border: "border-zinc-400/20"    },
  errored:   { dot: "bg-red-400",     text: "text-red-400",     label: "Errored",   bg: "bg-red-400/10",     border: "border-red-400/20"     },
  stopped:   { dot: "bg-zinc-500",    text: "text-zinc-500",    label: "Stopped",   bg: "bg-zinc-500/10",    border: "border-zinc-500/20"    },
};

function getStatusKey(agent: Agent): StatusKey {
  if (agent.status === "running" && agent.health === "attention") return "attention";
  if (agent.status === "stopped") return "stopped";
  return agent.status as StatusKey;
}

function StatusDot({ status, pulse }: { status: StatusKey; pulse: boolean }) {
  const cfg = STATUS_CONFIG[status];
  return (
    <span className="relative flex h-2.5 w-2.5">
      {pulse && <span className={`absolute inline-flex h-full w-full rounded-full ${cfg.dot} opacity-50 animate-ping`} />}
      <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${cfg.dot}`} />
    </span>
  );
}

function ProgressBar({ value, status }: { value: number | null; status: StatusKey }) {
  if (value === null || value === undefined) return null;
  const color =
    status === "errored"   ? "bg-red-400"   :
    status === "attention" ? "bg-amber-400" :
    status === "completed" ? "bg-zinc-400"  :
    status === "stopped"   ? "bg-zinc-500"  :
    "bg-emerald-400";
  return (
    <div className="w-full h-1 bg-zinc-700/50 rounded-full overflow-hidden">
      <div className={`h-full ${color} rounded-full transition-all duration-500`} style={{ width: `${value}%` }} />
    </div>
  );
}

function AgentCard({
  agent,
  onClick,
  onStop,
  onRestart,
}: {
  agent: Agent;
  onClick: (a: Agent) => void;
  onStop: (id: number) => void;
  onRestart: (id: number) => void;
}) {
  const sk = getStatusKey(agent);
  const cfg = STATUS_CONFIG[sk];

  return (
    <button
      onClick={() => onClick(agent)}
      className={`w-full text-left rounded-xl border ${cfg.border} ${cfg.bg} backdrop-blur-sm p-4 hover:bg-zinc-800/80 transition-all duration-200 hover:scale-[1.01] hover:shadow-lg hover:shadow-black/20 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 group`}
    >
      <div className="flex items-start justify-between mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <StatusDot status={sk} pulse={sk === "running"} />
          <h3 className="text-sm font-semibold text-zinc-100 truncate">{agent.name}</h3>
        </div>
        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${cfg.bg} ${cfg.text} border ${cfg.border} shrink-0 ml-2`}>
          {cfg.label}
        </span>
      </div>

      <p className="text-xs text-zinc-400 mb-3 line-clamp-1">{agent.activity}</p>

      <ProgressBar value={agent.progress} status={sk} />

      <div className="flex items-center justify-between mt-3">
        <div className="flex items-center gap-3 text-xs text-zinc-500">
          <span className="flex items-center gap-1">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>
            {agent.elapsed}
          </span>
          <span className="flex items-center gap-1">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M12 2v20M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6" /></svg>
            {agent.cost}
          </span>
          <span className="flex items-center gap-1">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M4 7h16M4 12h16M4 17h10" /></svg>
            {agent.tokens}
          </span>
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
          {(agent.status === "errored" || agent.status === "stopped") && (
            <span
              onClick={(e) => { e.stopPropagation(); onRestart(agent.id); }}
              className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-emerald-400 transition-colors cursor-pointer"
              title="Restart"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M1 4v6h6M23 20v-6h-6" /><path d="M20.49 9A9 9 0 005.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 013.51 15" /></svg>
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
  onClose,
  onStop,
  onRestart,
}: {
  agent: Agent;
  onClose: () => void;
  onStop: (id: number) => void;
  onRestart: (id: number) => void;
}) {
  const sk = getStatusKey(agent);
  const cfg = STATUS_CONFIG[sk];

  const events = [
    { time: agent.startedAt, type: "system",   text: `Session started — harness: ${agent.harness}` },
    { time: "",              type: "tool",     text: `${agent.toolCalls} tool calls executed` },
    { time: "Latest",        type: agent.status === "errored" ? "error" : "activity", text: agent.lastEvent },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-zinc-900 border border-zinc-700/50 rounded-2xl w-full max-w-xl mx-4 shadow-2xl shadow-black/50 overflow-hidden"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <div className={`px-6 py-4 border-b border-zinc-700/50 ${cfg.bg}`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <StatusDot status={sk} pulse={sk === "running"} />
              <div>
                <h2 className="text-base font-semibold text-zinc-100">{agent.name}</h2>
                <span className="text-xs text-zinc-400">{agent.group} · {agent.harness}</span>
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-700/50 text-zinc-400 hover:text-zinc-200 transition-colors">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-px bg-zinc-700/30">
          {[
            { label: "Elapsed",    value: agent.elapsed    },
            { label: "Cost",       value: agent.cost       },
            { label: "Tokens",     value: agent.tokens     },
            { label: "Tool Calls", value: agent.toolCalls  },
          ].map((m) => (
            <div key={m.label} className="bg-zinc-900 px-4 py-3 text-center">
              <div className="text-xs text-zinc-500 mb-0.5">{m.label}</div>
              <div className="text-sm font-semibold text-zinc-200">{m.value}</div>
            </div>
          ))}
        </div>

        <div className="px-6 py-4 border-b border-zinc-700/30">
          <div className="text-xs text-zinc-500 mb-1.5 uppercase tracking-wider font-medium">Current Activity</div>
          <p className={`text-sm ${sk === "errored" ? "text-red-400" : "text-zinc-300"}`}>{agent.activity}</p>
          {agent.progress !== null && (
            <div className="mt-3">
              <div className="flex justify-between text-xs text-zinc-500 mb-1">
                <span>Progress</span>
                <span>{agent.progress}%</span>
              </div>
              <ProgressBar value={agent.progress} status={sk} />
            </div>
          )}
        </div>

        <div className="px-6 py-4">
          <div className="text-xs text-zinc-500 mb-3 uppercase tracking-wider font-medium">Recent Events</div>
          <div className="space-y-3">
            {events.map((ev, i) => (
              <div key={i} className="flex gap-3 text-sm">
                <span className="text-xs text-zinc-600 w-14 shrink-0 pt-0.5 text-right">{ev.time}</span>
                <div className="flex-1">
                  <span className={`inline-block text-xs font-medium px-1.5 py-0.5 rounded mr-2 ${
                    ev.type === "error"  ? "bg-red-400/10 text-red-400"       :
                    ev.type === "tool"   ? "bg-indigo-400/10 text-indigo-400" :
                    ev.type === "system" ? "bg-zinc-700 text-zinc-400"        :
                    "bg-emerald-400/10 text-emerald-400"
                  }`}>{ev.type}</span>
                  <span className="text-zinc-300">{ev.text}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-zinc-700/30 flex items-center gap-2">
          {agent.status === "running" && (
            <>
              <button
                onClick={() => { onStop(agent.id); onClose(); }}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-400/10 text-red-400 border border-red-400/20 hover:bg-red-400/20 transition-colors"
              >Stop</button>
              <button className="px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-400/10 text-indigo-400 border border-indigo-400/20 hover:bg-indigo-400/20 transition-colors">Send Correction</button>
            </>
          )}
          {(agent.status === "errored" || agent.status === "stopped") && (
            <button
              onClick={() => { onRestart(agent.id); onClose(); }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-400/10 text-emerald-400 border border-emerald-400/20 hover:bg-emerald-400/20 transition-colors"
            >Restart</button>
          )}
          {agent.status === "completed" && (
            <button className="px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-700 text-zinc-300 border border-zinc-600 hover:bg-zinc-600 transition-colors">Archive</button>
          )}
          <button className="px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-800 text-zinc-400 border border-zinc-700 hover:bg-zinc-700 hover:text-zinc-300 transition-colors ml-auto">View Full Logs</button>
        </div>
      </div>
    </div>
  );
}

export default function CorralDashboard() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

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
    const id = setInterval(fetchAgents, 2000);
    return () => clearInterval(id);
  }, [fetchAgents]);

  const handleStop = useCallback(async (id: number) => {
    try {
      await invoke("stop_agent", { id });
      await fetchAgents();
    } catch (err) {
      setError(String(err));
    }
  }, [fetchAgents]);

  const handleRestart = useCallback(async (id: number) => {
    try {
      await invoke("restart_agent", { id });
      await fetchAgents();
    } catch (err) {
      setError(String(err));
    }
  }, [fetchAgents]);

  const running        = agents.filter((a) => a.status === "running").length;
  const completed      = agents.filter((a) => a.status === "completed").length;
  const errored        = agents.filter((a) => a.status === "errored").length;
  const needsAttention = agents.filter((a) => a.health === "attention").length;
  const totalCost      = agents
    .reduce((sum, a) => sum + parseFloat(a.cost.replace("$", "")), 0)
    .toFixed(2);
  const totalTokens = agents
    .reduce((sum, a) => sum + parseFloat(a.tokens.replace("k", "")), 0)
    .toFixed(1);

  const filteredAgents = agents.filter((a) => {
    if (filter !== "all" && getStatusKey(a) !== filter) return false;
    if (
      searchQuery &&
      !a.name.toLowerCase().includes(searchQuery.toLowerCase()) &&
      !a.activity.toLowerCase().includes(searchQuery.toLowerCase())
    ) return false;
    return true;
  });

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
          <button className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-sm font-medium transition-colors shadow-lg shadow-indigo-500/20">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path d="M12 5v14M5 12h14" /></svg>
            New Job
          </button>
        </div>

        <div className="flex items-center gap-3 flex-1 max-w-xl mx-6">
          <div className="relative flex-1">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" /></svg>
            <input
              type="text"
              placeholder="Search agents..."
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

          <button className="relative p-2 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0" /></svg>
            <span className="absolute top-1 right-1 w-2 h-2 bg-red-400 rounded-full" />
          </button>
        </div>
      </header>

      {/* Filter bar */}
      <div className="bg-zinc-900/50 border-b border-zinc-800/50 px-5 py-2.5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-4">
          {[
            { key: "all",       label: "All",       count: agents.length, color: "text-zinc-300"   },
            { key: "running",   label: "Running",   count: running,       color: "text-emerald-400" },
            { key: "attention", label: "Attention", count: needsAttention, color: "text-amber-400"  },
            { key: "completed", label: "Completed", count: completed,     color: "text-zinc-400"   },
            { key: "errored",   label: "Errored",   count: errored,       color: "text-red-400"    },
          ].map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                filter === f.key ? "bg-zinc-800 " + f.color : "text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/50"
              }`}
            >
              {f.key !== "all" && (
                <span className={`w-1.5 h-1.5 rounded-full ${STATUS_CONFIG[f.key as StatusKey]?.dot || "bg-zinc-400"}`} />
              )}
              {f.label}
              <span className={`ml-0.5 ${filter === f.key ? f.color : "text-zinc-600"}`}>{f.count}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4 text-xs text-zinc-500">
          <span>Today's spend: <span className="text-zinc-300 font-semibold">${totalCost}</span></span>
          <span>Tokens: <span className="text-zinc-300 font-semibold">{totalTokens}k</span></span>
        </div>
      </div>

      {/* Main content */}
      <main className="flex-1 overflow-auto p-5">
        {error && (
          <div className="mb-4 px-4 py-3 rounded-lg bg-red-400/10 border border-red-400/20 text-red-400 text-sm">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="rounded-xl border border-zinc-700/30 bg-zinc-800/30 p-4 h-36 animate-pulse" />
            ))}
          </div>
        ) : filteredAgents.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-zinc-600">
            <svg className="w-12 h-12 mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}><circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" /></svg>
            <p className="text-sm">No agents match your filters</p>
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredAgents.map((agent) => (
              <AgentCard
                key={agent.id}
                agent={agent}
                onClick={setSelectedAgent}
                onStop={handleStop}
                onRestart={handleRestart}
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
                  <StatusDot status={sk} pulse={sk === "running"} />
                  <span className="text-sm font-medium text-zinc-100 w-48 truncate">{agent.name}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${cfg.bg} ${cfg.text} border ${cfg.border} w-20 text-center`}>{cfg.label}</span>
                  <span className="text-xs text-zinc-400 flex-1 truncate">{agent.activity}</span>
                  <span className="text-xs text-zinc-500 w-16 text-right">{agent.elapsed}</span>
                  <span className="text-xs text-zinc-500 w-14 text-right">{agent.cost}</span>
                  <span className="text-xs text-zinc-500 w-14 text-right">{agent.tokens}</span>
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
            { key: "N",   action: "New Job"     },
            { key: "E",   action: "Exposé"      },
            { key: "/",   action: "Search"      },
            { key: "F",   action: "Filter"      },
            { key: "1-5", action: "Select Agent" },
          ].map((kb) => (
            <span key={kb.key} className="flex items-center gap-1.5 text-xs">
              <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-zinc-400 font-mono text-xs min-w-[1.5rem] text-center">{kb.key}</kbd>
              <span className="text-zinc-600">{kb.action}</span>
            </span>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-600">
          <span>Corral v0.1</span>
          <span className="w-1 h-1 rounded-full bg-zinc-700" />
          <span>{agents.length} agents loaded</span>
        </div>
      </footer>

      {selectedAgent && (
        <DetailPanel
          agent={selectedAgent}
          onClose={() => setSelectedAgent(null)}
          onStop={handleStop}
          onRestart={handleRestart}
        />
      )}
    </div>
  );
}
