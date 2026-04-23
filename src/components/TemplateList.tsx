import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Template } from "./types";

interface TemplateListProps {
  onSelect: (t: Template) => void;
}

export function TemplateList({ onSelect }: TemplateListProps) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    invoke<Template[]>("list_templates")
      .then(setTemplates)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading || templates.length === 0) return null;

  return (
    <div>
      <label className="block text-xs text-zinc-400 mb-1.5 font-medium">
        Templates <span className="text-zinc-600 font-normal">(click to pre-fill)</span>
      </label>
      <div className="space-y-1 max-h-36 overflow-y-auto rounded-lg">
        {templates.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onSelect(t)}
            className="w-full text-left px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700/50 hover:border-indigo-500/50 hover:bg-zinc-700/50 transition-all"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-zinc-200 truncate">{t.name}</span>
              <span className="text-xs text-zinc-600 shrink-0">{t.group}</span>
            </div>
            <span className="text-xs font-mono text-zinc-500 truncate block">
              {t.command}{t.args.length > 0 ? " " + t.args.join(" ") : ""}
            </span>
            {t.description && (
              <span className="text-xs text-zinc-600 truncate block">{t.description}</span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
