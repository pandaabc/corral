import { memo } from "react";
import { Agent, STATUS_CONFIG, getStatusKey } from "./types";
import { StatusDot } from "./StatusDot";

interface AgentCardProps {
  agent: Agent;
  elapsed: string;
  onClick: (a: Agent) => void;
  onStop: (id: string) => void;
  onDelete: (id: string) => void;
}

export const AgentCard = memo(function AgentCard({ agent, elapsed, onClick, onStop, onDelete }: AgentCardProps) {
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
          <StatusDot status={sk} pulse={sk === "running"} />
          <h3 className="text-sm font-semibold text-zinc-100 truncate">{agent.name}</h3>
        </div>
        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${cfg.bg} ${cfg.text} border ${cfg.border} shrink-0 ml-2`}>
          {cfg.label}
        </span>
      </div>

      <p className="text-xs text-zinc-400 mb-3 line-clamp-1 font-mono">{activity}</p>

      <div className="flex items-center justify-between mt-1">
        <div className="flex items-center gap-3 text-xs text-zinc-500">
          <span className="flex items-center gap-1">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>
            {elapsed}
          </span>
          <span className="flex items-center gap-1 truncate max-w-[140px]" title={agent.command}>
            <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M9 3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V9" /><polyline points="9 3 9 9 3 9" /></svg>
            <span className="truncate">{agent.group}</span>
          </span>
        </div>

        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          {agent.status === "running" && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onStop(agent.id); }}
              className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-red-400 transition-colors"
              title="Stop"
              aria-label="Stop agent"
            >
              <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="1" /></svg>
            </button>
          )}
          {agent.status !== "running" && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onDelete(agent.id); }}
              className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-red-400 transition-colors"
              title="Delete"
              aria-label="Delete agent"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>
            </button>
          )}
          <span className="p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-indigo-400 transition-colors" title="Open">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3" /></svg>
          </span>
        </div>
      </div>
    </button>
  );
});
