"use client";

// Smarter days (BL-136) on Today: which template the day runs on, the one-tap switch, the re-plan taps, the reality
// check, the protected items (with the channel timer and the reward), the night review and the week's project hours.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toggleOccurrenceDone } from "@/app/calendar-actions";
import {
  addProjectTask,
  applyDayTemplate,
  moveTasksAway,
  replanTap,
  reviewAnswer,
  reviewFinish,
  setLateNight,
  switchDay,
  taskDecision,
  timerToggle,
  toggleProtected,
} from "@/app/day-actions";
import { emitCalendarChanged, dayLabel } from "@/components/calendar/util";
import { formatMinutes } from "@/lib/time";
import type { DayView } from "@/lib/days/today";
import type { HabitState } from "@/lib/calendar/types";

type Res = { ok?: boolean; error?: string; notice?: string };

const chip = "rounded-md border border-line-strong px-2 py-1 text-xs transition-colors hover:bg-subtle disabled:opacity-50";
const chipOn = "rounded-md border border-accent bg-accent-soft px-2 py-1 text-xs font-medium text-accent";
const primary = "rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-50";

function h(m: number) {
  if (m < 60) return `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

export function useDayRun() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), msg.ok ? 5000 : 8000);
    return () => clearTimeout(t);
  }, [msg]);
  async function run(fn: () => Promise<Res>) {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    setMsg(r.error ? { ok: false, text: r.error } : r.notice ? { ok: true, text: r.notice } : null);
    emitCalendarChanged();
    router.refresh();
    return r;
  }
  return { busy, msg, run };
}

export function Notice({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return <p className={`text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>;
}

/** The switch and the re-plan taps (also used, smaller, in the Focus panel). */
export function DayTaps({ view, compact = false }: { view: Pick<DayView, "switches" | "templates" | "applied">; compact?: boolean }) {
  const { busy, msg, run } = useDayRun();
  const [late, setLate] = useState(30);
  const [err, setErr] = useState(30);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {!compact && <span className="text-xs font-semibold text-muted">Switch:</span>}
        {view.switches.map((s) => (
          <button
            key={s.kind}
            type="button"
            disabled={busy}
            onClick={() => run(() => switchDay({ kind: s.kind }))}
            className={view.applied?.kind === s.kind ? chipOn : chip}
            title={`Apply your ${s.label} template from now on`}
          >
            {s.kind === "counter" ? "🏪 " : s.kind === "low" ? "🪫 " : "✅ "}
            {s.label}
          </button>
        ))}
        {!compact && view.templates.length > 0 && (
          <select
            disabled={busy}
            defaultValue=""
            onChange={(e) => {
              const id = e.target.value;
              e.target.value = "";
              if (id) run(() => applyDayTemplate({ templateId: id }));
            }}
            className="rounded-md border border-line-strong px-2 py-1 text-xs"
            aria-label="Apply another template from now"
          >
            <option value="">Other template…</option>
            {view.templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.range ? ` (${t.range})` : ""}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {!compact && <span className="text-xs font-semibold text-muted">Re-plan:</span>}
        <span className="inline-flex items-center gap-1">
          <button type="button" disabled={busy} className={chip} onClick={() => run(() => replanTap({ kind: "late", minutes: late }))}>
            ⏰ Running late
          </button>
          <select value={late} onChange={(e) => setLate(Number(e.target.value))} className="rounded-md border border-line px-1 py-1 text-xs" aria-label="How late">
            {[15, 30, 60].map((m) => (
              <option key={m} value={m}>{m}m</option>
            ))}
          </select>
        </span>
        <span className="inline-flex items-center gap-1">
          <button type="button" disabled={busy} className={chip} onClick={() => run(() => replanTap({ kind: "errand", minutes: err }))}>
            🛵 Errand
          </button>
          <select value={err} onChange={(e) => setErr(Number(e.target.value))} className="rounded-md border border-line px-1 py-1 text-xs" aria-label="How long">
            {[15, 30, 60, 90, 120].map((m) => (
              <option key={m} value={m}>{m}m</option>
            ))}
          </select>
        </span>
        <button type="button" disabled={busy} className={chip} onClick={() => run(() => replanTap({ kind: "tired" }))} title="Switch to your Low-energy template from now">
          🪫 I&apos;m tired
        </button>
        {!compact && (
          <button type="button" disabled={busy} className={chip} onClick={() => run(() => replanTap({ kind: "fit" }))}>
            🔁 Re-plan now
          </button>
        )}
      </div>
      <Notice msg={msg} />
    </div>
  );
}

function Timer({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);
  return <span className="tabular-nums">{Math.max(0, Math.round((now - Date.parse(startedAt)) / 60000))} min</span>;
}

export default function DayPanel({ view, readOnly = false }: { view: DayView; readOnly?: boolean }) {
  const { busy, msg, run } = useDayRun();
  const [bed, setBed] = useState("23:00");
  const { protect, reality, review } = view;

  return (
    <section className="card space-y-4 p-4" aria-label="Smarter day">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold tracking-tight">
            {view.applied ? view.applied.name : "Your weekly pattern"}
            {protect.low && <span className="ml-2 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">low energy</span>}
          </h2>
          <p className="text-xs text-muted">
            {view.applied ? `Applied from ${formatMinutes(view.applied.from % 1440)}. ` : "No template applied today. "}
            {reality.over
              ? `Today has ${h(reality.needed)} of tasks and ${h(reality.available)} of time left.`
              : `Tasks ${h(reality.needed)} · time left ${h(reality.available)}: it fits.`}
          </p>
        </div>
        {reality.over > 0 && (
          <button
            type="button"
            disabled={busy}
            className={primary}
            onClick={() => run(() => moveTasksAway({ ids: reality.toMove.map((t) => t.id) }))}
            title={reality.toMove.map((t) => t.title).join(", ")}
          >
            Move {reality.toMove.length} lowest-priority task{reality.toMove.length === 1 ? "" : "s"}
          </button>
        )}
      </div>

      <DayTaps view={view} />

      {view.unreviewed.length > 0 && (
        <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          📝 {view.unreviewed.length} day{view.unreviewed.length === 1 ? "" : "s"} not reviewed ({view.unreviewed.slice(-3).map(dayLabel).join(", ")}).
          They count as a skip: the 4th in a row breaks a streak.
        </p>
      )}

      {protect.items.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">🛡 Protected today</h3>
          {protect.allDone && (
            <p className="rounded-lg bg-success-soft px-3 py-2 text-sm font-medium text-success">
              🎉 Protected done. Free time is yours: guilt-free rest, games or YouTube, or a treat from your Fun money.
            </p>
          )}
          <ul className="space-y-1.5">
            {protect.items.map((it) => {
              const timerHere = it.kind === "minutes" && view.timer?.projectId === it.projectId;
              return (
                <li key={it.key} className="flex flex-wrap items-center gap-2 text-sm">
                  {it.kind === "minutes" ? (
                    <span className={`grid h-5 w-5 place-items-center rounded-full border text-xs ${it.done ? "border-success bg-success-solid text-white" : "border-line-strong"}`}>
                      {it.done ? "✓" : ""}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || (it.kind === "block" && readOnly) || (it.kind === "tasks" && it.done && !it.manual)}
                      onClick={() =>
                        run(() => (it.kind === "block" && it.occurrenceId ? toggleOccurrenceDone({ occurrenceId: it.occurrenceId }) : toggleProtected({ key: it.key })))
                      }
                      className={`grid h-5 w-5 place-items-center rounded-full border text-xs transition-colors ${it.done ? "border-success bg-success-solid text-white" : "border-line-strong hover:border-success"}`}
                      title={it.kind === "block" ? "Mark the block done" : it.done && !it.manual ? "Ticked by your finished tasks" : "Tick by hand for today"}
                      aria-label={`Tick ${it.label}`}
                    >
                      {it.done ? "✓" : ""}
                    </button>
                  )}
                  <span className={it.done ? "text-muted line-through" : "font-medium"}>{it.label}</span>
                  <span className={`text-xs ${it.rest && !it.done ? "text-info" : "text-faint"}`}>
                    {it.rest && !it.done ? "💤 " : ""}
                    {it.detail}
                  </span>
                  {it.week && <span className="text-xs text-faint">· {it.week}</span>}
                  {protect.low && it.tiny && <span className="text-xs text-info">5-min version: {it.tiny}</span>}
                  {it.kind === "tasks" && it.projectId && <QuickTask projectId={it.projectId} busy={busy} run={run} />}
                  {it.kind === "minutes" && it.projectId && (
                    <button type="button" disabled={busy} className={timerHere ? chipOn : chip} onClick={() => run(() => timerToggle({ projectId: it.projectId! }))}>
                      {timerHere && view.timer ? (
                        <>
                          ⏹ Stop · <Timer startedAt={view.timer.startedAt} />
                        </>
                      ) : (
                        "▶ Start timer"
                      )}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {review && (
        <div className="space-y-2 rounded-lg border border-info/30 bg-info-soft p-3">
          <h3 className="text-sm font-semibold text-info">🌙 Night review · {dayLabel(review.date)}</h3>
          <p className="text-xs text-info">Be honest: “Not done” is fine. Unanswered ones count as not done when you finish.</p>
          <ul className="space-y-1.5">
            {review.habits.map((x) => (
              <li key={`${x.habitId}|${x.occurrenceId}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface px-2 py-1.5 text-sm">
                <span>
                  {x.name} <span className="text-xs text-faint">· {x.block} {x.time}</span>
                </span>
                <span className="flex gap-1">
                  {([["done", "✓ Done"], ["skipped", "Skip"], ["missed", "✗ Not done"]] as [HabitState, string][]).map(([s, label]) => (
                    <button
                      key={s}
                      type="button"
                      disabled={busy || readOnly}
                      className={x.state === s ? chipOn : chip}
                      onClick={() => run(() => reviewAnswer({ habitId: x.habitId, occurrenceId: x.occurrenceId, date: review.date, state: x.state === s ? null : s }))}
                    >
                      {label}
                    </button>
                  ))}
                </span>
              </li>
            ))}
            {!review.habits.length && <li className="text-sm text-muted">No habits on this day.</li>}
          </ul>
          {review.moved.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-info">Moved 3+ times: decide now</p>
              {review.moved.map((t) => (
                <MovedTask key={t.id} task={t} busy={busy} run={run} />
              ))}
            </div>
          )}
          <button type="button" disabled={busy} className={primary} onClick={() => run(() => reviewFinish({ date: review.date }))}>
            Finish review
          </button>
        </div>
      )}

      {view.weeks.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">This week&apos;s projects</h3>
          <ul className="space-y-2">
            {view.weeks.map((w) => {
              const pct = w.target ? Math.min(100, Math.round((w.minutes / w.target) * 100)) : 100;
              return (
                <li key={w.id} className="text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{w.name}</span>
                    <span className="text-xs tabular-nums text-muted">
                      {h(w.minutes)}
                      {w.target ? ` of ${h(w.target)}` : ""}
                    </span>
                  </div>
                  {w.target > 0 && (
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-subtle-2">
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: w.color }} />
                    </div>
                  )}
                  {w.goal && <p className="mt-0.5 text-xs text-faint">Why: {w.goal}</p>}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {view.sleep && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            😴 Tonight: sleep at <b>{view.sleep.bed}</b> gives you <b>{h(view.sleep.minutes)}</b> before your first block ({view.sleep.wakeAt}).
          </span>
          <span className="inline-flex items-center gap-1">
            <input type="time" value={bed} onChange={(e) => setBed(e.target.value)} className="rounded-md border border-line px-1.5 py-0.5 text-xs" aria-label="Later bedtime" />
            <button type="button" disabled={busy} className={chip} onClick={() => run(() => setLateNight({ bedtime: bed }))} title="After a nap or when you choose: tonight's sleep block starts later">
              🌙 Late night
            </button>
          </span>
        </div>
      )}

      <Notice msg={msg} />
    </section>
  );
}

function MovedTask({ task, busy, run }: { task: { id: string; title: string; moved: number }; busy: boolean; run: (fn: () => Promise<Res>) => Promise<Res> }) {
  const [date, setDate] = useState("");
  const [step, setStep] = useState("");
  return (
    <div className="space-y-1 rounded-md bg-surface p-2 text-sm">
      <p>
        {task.title} <span className="ml-1 rounded-full bg-warning-soft px-1.5 text-xs text-warning">moved {task.moved}×</span>
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded-md border border-line px-1.5 py-0.5 text-xs" aria-label="Day" />
        <button type="button" disabled={busy || !date} className={chip} onClick={() => run(() => taskDecision({ taskId: task.id, action: "date", date }))}>
          Give it this day
        </button>
        <input value={step} onChange={(e) => setStep(e.target.value)} placeholder="First step…" className="min-w-0 flex-1 rounded-md border border-line px-1.5 py-0.5 text-xs" />
        <button type="button" disabled={busy || !step.trim()} className={chip} onClick={() => run(() => taskDecision({ taskId: task.id, action: "shrink", title: step }))}>
          Shrink
        </button>
        <button type="button" disabled={busy} className={chip} onClick={() => run(() => taskDecision({ taskId: task.id, action: "archive" }))}>
          Archive
        </button>
      </div>
    </div>
  );
}

function QuickTask({ projectId, busy, run }: { projectId: string; busy: boolean; run: (fn: () => Promise<Res>) => Promise<Res> }) {
  const [title, setTitle] = useState("");
  const [est, setEst] = useState("M");
  const add = async () => {
    const r = await run(() => addProjectTask({ projectId, title, estimate: est }));
    if (!r.error) setTitle("");
  };
  return (
    <span className="flex w-full items-center gap-1 pl-7">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && title.trim()) add();
        }}
        placeholder="+ business task…"
        className="min-w-0 flex-1 rounded-md border border-line px-2 py-0.5 text-xs"
        aria-label="New task for this project"
      />
      <select value={est} onChange={(e) => setEst(e.target.value)} className="rounded-md border border-line px-1 py-0.5 text-xs" aria-label="Estimate">
        <option value="S">S 15m</option>
        <option value="M">M 45m</option>
        <option value="L">L 90m+</option>
      </select>
      <button type="button" disabled={busy || !title.trim()} className={chip} onClick={add}>
        Add
      </button>
    </span>
  );
}
