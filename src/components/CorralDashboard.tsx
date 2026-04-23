import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Agent, AgentEventPayload, STATUS_CONFIG, StatusKey, getStatusKey, formatElapsed } from "./types";
import { StatusDot } from "./StatusDot";
import { AgentCard } from "./AgentCard";
import { DetailPanel } from "./DetailPanel";
import { NewJobModal } from "./NewJobModal";
import { SchedulePanel } from "./SchedulePanel";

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
  const [tick, setTick] = useState(0);
  const [protocolInfo, setProtocolInfo] = useState<{ port: number; token: string } | null>(null);
  const [activeTab, setActiveTab] = useState<"agents" | "schedules">("agents");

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

  useEffect(() => { fetchAgents(); }, [fetchAgents]);

  useEffect(() => {
    invoke<{ port: number; token: string }>("get_protocol_info")
      .then(setProtocolInfo)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const unlisten = listen<AgentEventPayload>("agent-event", ({ payload }) => {
      if (payload.kind === "line") {
        setAgents((prev) =>
          prev.map((a) => a.id === payload.sessionId ? { ...a, lastEvent: payload.event.text } : a)
        );
      } else if (payload.kind === "status") {
        setAgents((prev) => prev.map((a) => (a.id === payload.sessionId ? payload.session : a)));
        setSelectedAgent((prev) => prev?.id === payload.sessionId ? payload.session : prev);
      }
    });
    return () => { unlisten.then((f) => f()); };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const handleStop = useCallback(async (id: string) => {
    try { await invoke("stop_agent", { id }); } catch (err) { setError(String(err)); }
  }, []);

  const handleDelete = useCallback(async (id: string) => {
    try {
      await invoke("delete_agent", { id });
      setAgents((prev) => prev.filter((a) => a.id !== id));
      setSelectedAgent((prev) => (prev?.id === id ? null : prev));
    } catch (err) { setError(String(err)); }
  }, []);

  const handleNewJob = useCallback(async (name: string, group: string, commandLine: string) => {
    try {
      const session = await invoke<Agent>("start_agent", { name, group, commandLine });
      setAgents((prev) => [...prev, session]);
    } catch (err) { setError(String(err)); }
  }, []);

  const running   = agents.filter((a) => a.status === "running").length;
  const completed = agents.filter((a) => a.status === "completed").length;
  const errored   = agents.filter((a) => a.status === "errored").length;
  const stopped   = agents.filter((a) => a.status === "stopped").length;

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

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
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

      <div className="bg-zinc-900/50 border-b border-zinc-800/50 px-5 py-2.5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1">
          <div className="flex items-center gap-0.5 mr-3 border-r border-zinc-700/50 pr-3">
            {(["agents", "schedules"] as const).map((tab) => (
              <button key={tab} onClick={() => setActiveTab(tab)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all capitalize ${activeTab === tab ? "bg-zinc-800 text-zinc-200" : "text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/50"}`}>
                {tab}
              </button>
            ))}
          </div>
          {activeTab === "agents" && [
            { key: "all",       label: "All",       count: agents.length },
            { key: "running",   label: "Running",   count: running       },
            { key: "completed", label: "Completed", count: completed     },
            { key: "errored",   label: "Errored",   count: errored       },
            { key: "stopped",   label: "Stopped",   count: stopped       },
          ].map((f) => {
            const colorMap: Record<string, string> = {
              all: "text-zinc-300", running: "text-emerald-400",
              completed: "text-zinc-400", errored: "text-red-400", stopped: "text-zinc-500",
            };
            const color = colorMap[f.key] ?? "text-zinc-400";
            const dotCfg = STATUS_CONFIG[f.key as StatusKey];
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

      <main className="flex-1 overflow-auto p-5">
        {activeTab === "schedules" ? (
          <SchedulePanel />
        ) : (<>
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
                  <StatusDot status={sk} pulse={sk === "running"} />
                  <span className="text-sm font-medium text-zinc-100 w-44 truncate">{agent.name}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${cfg.bg} ${cfg.text} border ${cfg.border} w-20 text-center shrink-0`}>{cfg.label}</span>
                  <span className="text-xs text-zinc-500 w-16 text-right shrink-0">{formatElapsed(agent)}</span>
                  <span className="text-xs text-zinc-400 flex-1 truncate font-mono">{agent.lastEvent ?? agent.command}</span>
                  <span className="text-xs text-zinc-600 truncate w-24 text-right shrink-0">{agent.group}</span>
                </button>
              );
            })}
          </div>
        )}
        </>)}
      </main>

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
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-600">
          <span>Corral v1.0</span>
          <span className="w-1 h-1 rounded-full bg-zinc-700" />
          <span>{agents.length} agents</span>
          {tick > 0 && running > 0 && (
            <>
              <span className="w-1 h-1 rounded-full bg-zinc-700" />
              <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />{running} live</span>
            </>
          )}
          {protocolInfo && (
            <>
              <span className="w-1 h-1 rounded-full bg-zinc-700" />
              <span className="flex items-center gap-1" title={`Token: ${protocolInfo.token}`}>
                <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
                <span className="font-mono">ws://127.0.0.1:{protocolInfo.port}</span>
              </span>
            </>
          )}
        </div>
      </footer>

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
    </div>
  );
}
