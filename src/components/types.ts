export interface Agent {
  id: string;
  name: string;
  group: string;
  command: string;
  args: string[];
  status: "running" | "completed" | "errored" | "stopped";
  startedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  lastEvent: string | null;
}

export interface AgentEvent {
  id: number;
  sessionId: string;
  timestamp: string;
  stream: "stdout" | "stderr";
  text: string;
}

export type AgentEventPayload =
  | { kind: "line"; sessionId: string; event: AgentEvent }
  | { kind: "status"; sessionId: string; session: Agent };

export type StatusKey = "running" | "completed" | "errored" | "stopped";

export const STATUS_CONFIG: Record<StatusKey, { dot: string; text: string; label: string; bg: string; border: string }> = {
  running:   { dot: "bg-emerald-400", text: "text-emerald-400", label: "Running",   bg: "bg-emerald-400/10", border: "border-emerald-400/20" },
  completed: { dot: "bg-zinc-400",    text: "text-zinc-400",    label: "Completed", bg: "bg-zinc-400/10",    border: "border-zinc-400/20"    },
  errored:   { dot: "bg-red-400",     text: "text-red-400",     label: "Errored",   bg: "bg-red-400/10",     border: "border-red-400/20"     },
  stopped:   { dot: "bg-zinc-500",    text: "text-zinc-500",    label: "Stopped",   bg: "bg-zinc-500/10",    border: "border-zinc-500/20"    },
};

export function getStatusKey(agent: Agent): StatusKey {
  return agent.status as StatusKey;
}

export function formatElapsed(agent: Agent): string {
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

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export interface Schedule {
  id: string;
  name: string;
  group: string;
  command: string;
  args: string[];
  cronExpression: string;
  enabled: boolean;
  lastRun: string | null;
  nextRun: string | null;
  createdAt: string;
}

export interface Template {
  id: string;
  name: string;
  group: string;
  command: string;
  args: string[];
  description: string;
  createdAt: string;
}
