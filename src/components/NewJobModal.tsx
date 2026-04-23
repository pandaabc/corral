import { useState } from "react";
import { Template } from "./types";
import { TemplateList } from "./TemplateList";

interface NewJobModalProps {
  onClose: () => void;
  onSubmit: (name: string, group: string, commandLine: string) => Promise<void>;
}

export function NewJobModal({ onClose, onSubmit }: NewJobModalProps) {
  const [name, setName] = useState("");
  const [group, setGroup] = useState("Default");
  const [command, setCommand] = useState("");
  const [argsRaw, setArgsRaw] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const applyTemplate = (t: Template) => {
    setName(t.name);
    setGroup(t.group);
    setCommand(t.command);
    setArgsRaw(t.args.join(" "));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim()) return;
    setSubmitting(true);
    const commandLine = argsRaw.trim() ? `${command.trim()} ${argsRaw.trim()}` : command.trim();
    await onSubmit(name || command, group, commandLine);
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
          <TemplateList onSelect={applyTemplate} />
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Name <span className="text-zinc-600">(optional — defaults to command)</span></label>
            <input
              type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="My Agent"
              className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition-all"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Group</label>
            <input
              type="text" value={group} onChange={(e) => setGroup(e.target.value)} placeholder="Default"
              className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition-all"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Command <span className="text-red-400">*</span></label>
            <input
              type="text" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="python script.py" required
              className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-500 font-mono focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition-all"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5 font-medium">Args <span className="text-zinc-600">(space-separated)</span></label>
            <input
              type="text" value={argsRaw} onChange={(e) => setArgsRaw(e.target.value)} placeholder="--flag value"
              className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-500 font-mono focus:outline-none focus:border-indigo-500/60 focus:ring-1 focus:ring-indigo-500/30 transition-all"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit" disabled={!command.trim() || submitting}
              className="flex-1 px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors"
            >
              {submitting ? "Starting…" : "Start Job"}
            </button>
            <button
              type="button" onClick={onClose}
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
