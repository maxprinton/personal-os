"use client";

// Smarter days (BL-136): life projects (rank, weekly minimum, goal = the "why", protected rule) and the week's plan
// (suggested on Sunday, approved by you).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { approvePlan, removeProject, saveProject, suggestThisWeek } from "@/app/day-actions";
import type { LifeProject } from "@/lib/days/model";
import type { PlanItem } from "@/lib/days/projects";

const input = "rounded-md border border-line-strong px-2 py-1 text-sm";
const primary = "rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-50";
const secondary = "rounded-md border border-line-strong px-3 py-1.5 text-sm hover:bg-subtle disabled:opacity-50";

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(fn: () => Promise<{ ok?: boolean; error?: string; notice?: string }>) {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    setMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: r.notice ?? "Saved." });
    if (!r.error) router.refresh();
    return r;
  }
  return { busy, msg, run };
}

function ProjectRow({ p }: { p: LifeProject | null }) {
  const { busy, msg, run } = useRun();
  const [name, setName] = useState(p?.name ?? "");
  const [color, setColor] = useState(p?.color ?? "#6366f1");
  const [rank, setRank] = useState(p?.rank ?? 5);
  const [hours, setHours] = useState(p ? p.weekly_min_minutes / 60 : 0);
  const [goal, setGoal] = useState(p?.goal ?? "");
  const [status, setStatus] = useState<string>(p?.status ?? "active");
  const [rule, setRule] = useState<string>(p?.protect_rule ?? "");
  const [mins, setMins] = useState(p?.protect_minutes ?? 30);
  const [tiny, setTiny] = useState(p?.tiny_text ?? "");
  return (
    <li className="card space-y-2 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <input type="number" min={1} value={rank} onChange={(e) => setRank(Number(e.target.value))} className={`${input} w-16`} aria-label="Rank" title="Rank (1 = most important)" />
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-8 w-8 rounded" aria-label="Color" />
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name" className={`${input} min-w-0 flex-1 font-medium`} />
        <label className="flex items-center gap-1 text-xs text-muted">
          min/week
          <input type="number" min={0} step={0.5} value={hours} onChange={(e) => setHours(Number(e.target.value))} className={`${input} w-20`} />h
        </label>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={input} aria-label="Status">
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="done">Done</option>
        </select>
      </div>
      <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Why / goal (shown next to its tasks), e.g. Video 1 ready by early January" className={`${input} w-full`} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-xs text-muted">🛡 Protected each day:</span>
        <select value={rule} onChange={(e) => setRule(e.target.value)} className={input}>
          <option value="">No</option>
          <option value="tasks">1 large (L) or 3 small tasks</option>
          <option value="minutes">Timer minutes</option>
        </select>
        {rule === "minutes" && (
          <label className="flex items-center gap-1 text-xs">
            <input type="number" min={1} value={mins} onChange={(e) => setMins(Number(e.target.value))} className={`${input} w-16`} /> min
          </label>
        )}
        {rule && <input value={tiny} onChange={(e) => setTiny(e.target.value)} placeholder="5-minute version" className={`${input} min-w-0 flex-1 text-xs`} />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || !name.trim()}
          className={primary}
          onClick={() =>
            run(() =>
              saveProject({
                id: p?.id,
                name,
                color,
                rank,
                weeklyMinHours: hours,
                goal,
                status,
                protectRule: rule as "tasks" | "minutes" | "",
                protectMinutes: mins,
                tinyText: tiny,
              })
            )
          }
        >
          {p ? "Save" : "Add project"}
        </button>
        {p && (
          <button
            type="button"
            disabled={busy}
            className="text-sm text-danger hover:underline"
            onClick={() => {
              if (confirm(`Delete “${p.name}”? Its tasks stay, without a project.`)) run(() => removeProject({ id: p.id }));
            }}
          >
            Delete
          </button>
        )}
        {msg && <span className={`text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </li>
  );
}

function Plan({ weekStart, plan, approved }: { weekStart: string; plan: PlanItem[]; approved: boolean }) {
  const { busy, msg, run } = useRun();
  const [items, setItems] = useState(plan.map((i) => ({ ...i, hours: i.minutes / 60 })));
  return (
    <div className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold">
          Week of {weekStart} {approved ? <span className="text-sm font-medium text-success">· approved</span> : <span className="text-sm font-medium text-warning">· not approved yet</span>}
        </h2>
        <span className="flex gap-2">
          <button type="button" disabled={busy} className={secondary} onClick={() => run(() => suggestThisWeek())}>
            Suggest again
          </button>
          <button type="button" disabled={busy} className={secondary} onClick={() => run(() => suggestThisWeek({ next: true }))}>
            Suggest next week
          </button>
        </span>
      </div>
      {!items.length && <p className="text-sm text-muted">No plan for this week yet. Tap “Suggest again”, or wait for Sunday 9:00.</p>}
      <ul className="space-y-1.5">
        {items.map((i, k) => (
          <li key={i.project_id} className="flex items-center gap-2 text-sm">
            <span className="w-6 text-faint">{k + 1}.</span>
            <span className="flex-1 font-medium">{i.name}</span>
            <input
              type="number"
              min={0}
              step={0.5}
              value={i.hours}
              onChange={(e) => setItems((x) => x.map((y) => (y.project_id === i.project_id ? { ...y, hours: Number(e.target.value) } : y)))}
              className={`${input} w-20`}
            />
            h
          </li>
        ))}
      </ul>
      {items.length > 0 && (
        <button
          type="button"
          disabled={busy}
          className={primary}
          onClick={() => run(() => approvePlan({ weekStart, plan: items.map((i) => ({ project_id: i.project_id, name: i.name, minutes: Math.round(i.hours * 60) })) }))}
        >
          Approve this week
        </button>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>}
    </div>
  );
}

export default function ProjectsEditor({
  projects,
  week,
  readOnly,
}: {
  projects: LifeProject[];
  week: { weekStart: string; plan: PlanItem[]; approved: boolean };
  readOnly: boolean;
}) {
  return (
    <div className="space-y-6">
      <Plan key={`${week.weekStart}-${week.plan.length}-${week.approved}`} {...week} />
      {readOnly ? (
        <p className="text-sm text-muted">Projects are edited on the computer.</p>
      ) : (
        <ul className="space-y-3">
          {projects.map((p) => (
            <ProjectRow key={p.id} p={p} />
          ))}
          <ProjectRow key={`new-${projects.length}`} p={null} />
        </ul>
      )}
    </div>
  );
}
