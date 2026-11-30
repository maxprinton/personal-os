"use client";

// Smarter days (BL-136): a task's life project and its estimate (S 15m · M 45m · L 90m+). Saves on change.
// Self-contained (loads its own values), so it can sit in any task window without changing its callers.
import { useEffect, useState } from "react";
import { getTaskMeta, setTaskMeta } from "@/app/day-actions";

export default function TaskMeta({ taskId }: { taskId: string }) {
  const [meta, setMeta] = useState<Awaited<ReturnType<typeof getTaskMeta>> | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    getTaskMeta({ taskId }).then(setMeta);
  }, [taskId]);
  if (!meta || !meta.projects.length) return null;

  async function save(values: { projectId?: string | null; estimate?: string | null }) {
    setMeta((m) => (m ? { ...m, ...(values.projectId !== undefined ? { projectId: values.projectId } : {}), ...(values.estimate !== undefined ? { estimate: values.estimate } : {}) } : m));
    const r = await setTaskMeta({ taskId, ...values });
    setNote(r.error ?? "Saved");
    setTimeout(() => setNote(null), 2000);
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm">
        Life project
        <select value={meta.projectId ?? ""} onChange={(e) => save({ projectId: e.target.value || null })} className="mt-1 w-full rounded-md border border-line-strong px-3 py-2">
          <option value="">— None —</option>
          {meta.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <div className="text-sm">
        Estimate {note && <span className="text-xs text-success">{note}</span>}
        <div className="mt-1 flex gap-1">
          {(["S", "M", "L"] as const).map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => save({ estimate: meta.estimate === e ? null : e })}
              className={`flex-1 rounded-md border px-2 py-2 text-sm ${(meta.estimate ?? "M") === e ? "border-accent bg-accent-soft font-medium text-accent" : "border-line-strong hover:bg-subtle"}`}
              title={e === "S" ? "15 min" : e === "M" ? "45 min (default)" : "90 min or more (counts as a large task)"}
            >
              {e} · {e === "S" ? "15m" : e === "M" ? "45m" : "90m+"}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
