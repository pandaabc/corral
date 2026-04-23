import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Schedule } from "./types";

export function SchedulePanel() {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [group, setGroup] = useState("Default");
  const [commandLine, setCommandLine] = useState("");
  const [cronExpr, setCronExpr] = useState("every 30m");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    invoke<Schedule[]>("list_schedules")
      .then(setSchedules)
      .catch((e) => setError(String(e)));
  };

  useEffect(() => { load(); }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandLine.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await invoke("create_schedule", {
        name: name || commandLine.trim().split(/\s+/)[0],
        group,
        commandLine: commandLine.trim(),
        cronExpression: cronExpr,
      });
      setName(""); setGroup("Default"); setCommandLine(""); setCronExpr("every 30m");
      setShowForm(false);
      load();
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (s: Schedule) => {
    try {
      await invoke("toggle_schedule", { id: s.id, enabled: !s.enabled });
      load();
    } catch (err) { setError(String(err)); }
  };

  const handleDelete = async (id: string) => {
    try {
      await invoke("delete_schedule", { id });
      setSchedules((prev) => prev.filter((s) => s.id !== id));
    } catch (err) { setError(String(err)); }
  };

  return (
    <div className="p-5 max-w-3xl mx-auto">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-zinc-200">Scheduled Jobs</h2>
        <button
          onClick={() => setShowForm((v) => !v)}
          className="px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-medium transition-colors"
        >
          {showForm ? "Cancel" : "+ New Schedule"}
        </button>
      </div>

      {error && (
        <div className="mb-3 px-3 py-2 rounded-lg bg-red-400/10 border border-red-400/20 text-red-400 text-xs flex justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)}>×</button>
        </div>
      )}

      {showForm && (
        <form onSubmit={handleCreate} className="mb-5 p-4 rounded-xl border border-zinc-700/50 bg-zinc-800/50 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Name <span className="text-zinc-600">(optional)</span></label>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="My Schedule"
                className="w-full px-3 py-1.5 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500/60" />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Group</label>
              <input type="text" value={group} onChange={(e) => setGroup(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 focus:outline-none focus:border-indigo-500/60" />
            </div>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Command line <span className="text-red-400">*</span></label>
            <input type="text" value={commandLine} onChange={(e) => setCommandLine(e.target.value)}
              placeholder="python script.py --flag value" required
              className="w-full px-3 py-1.5 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 font-mono placeholder-zinc-500 focus:outline-none focus:border-indigo-500/60" />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Schedule expression <span className="text-red-400">*</span></label>
            <input type="text" value={cronExpr} onChange={(e) => setCronExpr(e.target.value)}
              placeholder="every 30m"
              className="w-full px-3 py-1.5 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 font-mono placeholder-zinc-500 focus:outline-none focus:border-indigo-500/60" />
            <p className="mt-1 text-xs text-zinc-600">Formats: every Xm · every Xh · daily HH:MM · weekly DAY HH:MM</p>
          </div>
          <button type="submit" disabled={!commandLine.trim() || submitting}
            className="px-4 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-sm font-medium transition-colors">
            {submitting ? "Creating…" : "Create Schedule"}
          </button>
        </form>
      )}

      {schedules.length === 0 ? (
        <div className="text-center py-16 text-zinc-600 text-sm">
          No schedules yet. Create one to run jobs automatically.
        </div>
      ) : (
        <div className="space-y-2">
          {schedules.map((s) => (
            <div key={s.id} className={`rounded-xl border px-4 py-3 flex items-center gap-3 ${s.enabled ? "border-indigo-400/20 bg-indigo-400/5" : "border-zinc-700/30 bg-zinc-800/30"}`}>
              <button
                onClick={() => handleToggle(s)} type="button"
                className={`w-9 h-5 rounded-full transition-colors shrink-0 relative ${s.enabled ? "bg-indigo-500" : "bg-zinc-700"}`}
                title={s.enabled ? "Disable schedule" : "Enable schedule"}
              >
                <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${s.enabled ? "left-4" : "left-0.5"}`} />
              </button>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-zinc-200 truncate">{s.name}</span>
                  <span className="text-xs text-zinc-600">{s.group}</span>
                </div>
                <div className="text-xs font-mono text-zinc-400 truncate">{s.command} {s.args.join(" ")}</div>
                <div className="flex gap-3 mt-0.5 text-xs text-zinc-600">
                  <span className="font-mono text-zinc-500">{s.cronExpression}</span>
                  {s.nextRun && <span>next: {new Date(s.nextRun).toLocaleString()}</span>}
                  {s.lastRun && <span>last: {new Date(s.lastRun).toLocaleString()}</span>}
                </div>
              </div>
              <button type="button" onClick={() => handleDelete(s.id)}
                className="text-zinc-600 hover:text-red-400 transition-colors shrink-0 p-1">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
