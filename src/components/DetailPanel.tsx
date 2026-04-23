import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Agent, AgentEvent, AgentEventPayload, STATUS_CONFIG, getStatusKey, formatTime } from "./types";
import { StatusDot } from "./StatusDot";

interface DetailPanelProps {
  agent: Agent;
  elapsed: string;
  onClose: () => void;
  onStop: (id: string) => void;
  onDelete: (id: string) => void;
}

export function DetailPanel({ agent, elapsed, onClose, onStop, onDelete }: DetailPanelProps) {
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

  useEffect(() => {
    const unlisten = listen<AgentEventPayload>("agent-event", ({ payload }) => {
      if (payload.kind === "line" && payload.sessionId === agent.id) {
        setEvents((prev) => [...prev.slice(-800), payload.event]);
        setTimeout(() => eventsEndRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
      }
    });
    return () => { unlisten.then((f) => f()); };
  }, [agent.id]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Agent details: ${agent.name}`}
        className="bg-zinc-900 border border-zinc-700/50 rounded-2xl w-full max-w-2xl mx-4 shadow-2xl shadow-black/50 overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <div className={`px-6 py-4 border-b border-zinc-700/50 ${cfg.bg} shrink-0`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <StatusDot status={sk} pulse={sk === "running"} />
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-zinc-100 truncate">{agent.name}</h2>
                <span className="text-xs text-zinc-400">{agent.group}</span>
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-700/50 text-zinc-400 hover:text-zinc-200 transition-colors shrink-0 ml-3">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-px bg-zinc-700/30 shrink-0">
          {[
            { label: "Elapsed",   value: elapsed },
            { label: "Command",   value: agent.command },
            { label: "Exit Code", value: agent.exitCode != null ? String(agent.exitCode) : "—" },
          ].map((m) => (
            <div key={m.label} className="bg-zinc-900 px-4 py-3 text-center overflow-hidden">
              <div className="text-xs text-zinc-500 mb-0.5">{m.label}</div>
              <div className="text-sm font-semibold text-zinc-200 truncate" title={m.value}>{m.value}</div>
            </div>
          ))}
        </div>

        {agent.lastEvent && (
          <div className="px-6 py-3 border-b border-zinc-700/30 shrink-0">
            <div className="text-xs text-zinc-500 mb-1 uppercase tracking-wider font-medium">Last Output</div>
            <p className={`text-sm font-mono ${sk === "errored" ? "text-red-400" : "text-zinc-300"} truncate`}>
              {agent.lastEvent}
            </p>
          </div>
        )}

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
          <button
            onClick={async () => {
              try {
                await invoke("save_template", {
                  name: agent.name,
                  group: agent.group,
                  commandLine: [agent.command, ...agent.args].join(" "),
                  description: "",
                });
              } catch (_) { /* silently fail */ }
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-800 text-zinc-400 border border-zinc-700 hover:bg-zinc-700 hover:text-zinc-200 transition-colors"
          >Save as Template</button>
          <span className="text-xs text-zinc-600 ml-2 font-mono truncate flex-1" title={[agent.command, ...agent.args].join(" ")}>
            {[agent.command, ...agent.args].join(" ")}
          </span>
        </div>
      </div>
    </div>
  );
}
