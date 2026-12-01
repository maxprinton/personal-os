"use client";

// One block's page (BL-136 follow-up): what the phone alarm opens on "Started" / "Done". Works on the phone:
// tick habits and tasks, write the block note, add a task. Moving or resizing the block stays on the computer.
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import BlockNoteEditor from "@/components/BlockNoteEditor";
import { blockAddTask, blockHabit, blockTask } from "@/app/day-actions";
import type { HabitState } from "@/lib/calendar/types";

type Res = { ok?: boolean; error?: string; notice?: string };

const chip = "rounded-md border border-line-strong px-2.5 py-1.5 text-sm transition-colors disabled:opacity-50";
const on = "rounded-md border border-accent bg-accent-soft px-2.5 py-1.5 text-sm font-medium text-accent";

export default function BlockPage({
  occurrence,
  block,
  dateLabel,
  habits,
  tasks,
  note,
  canEdit,
}: {
  occurrence: { id: string; date: string; start: string; end: string; status: string };
  block: { name: string; color: string };
  dateLabel: string;
  habits: { id: string; name: string; state: HabitState | null }[];
  tasks: { id: string; title: string; status: string }[];
  note: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [title, setTitle] = useState("");

  async function run(fn: () => Promise<Res>) {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    setMsg(r.error ? { ok: false, text: r.error } : r.notice ? { ok: true, text: r.notice } : null);
    router.refresh();
    return r;
  }

  const add = async () => {
    const r = await run(() => blockAddTask({ occurrenceId: occurrence.id, title }));
    if (!r.error) setTitle("");
  };

  return (
    <div className="space-y-5">
      <header className="band border-2 p-4" style={{ ["--c" as string]: block.color, borderColor: block.color }}>
        <p className="text-sm text-muted">{dateLabel}</p>
        <h1 className="font-display text-3xl font-bold leading-tight tracking-tight">
          {occurrence.status === "done" ? "✓ " : ""}
          {block.name}
        </h1>
        <p className="text-muted">
          {occurrence.start} – {occurrence.end}
        </p>
      </header>

      <section className="card space-y-2 p-4">
        <h2 className="font-semibold">Habits</h2>
        {!habits.length && <p className="text-sm text-faint">No habits in this block.</p>}
        <ul className="space-y-2">
          {habits.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className={h.state === "done" ? "text-muted line-through" : ""}>{h.name}</span>
              <span className="flex gap-1">
                {([["done", "✓"], ["skipped", "Skip"], ["missed", "✗"]] as [HabitState, string][]).map(([s, label]) => (
                  <button
                    key={s}
                    type="button"
                    disabled={busy || !canEdit}
                    className={h.state === s ? on : chip}
                    onClick={() => run(() => blockHabit({ habitId: h.id, occurrenceId: occurrence.id, date: occurrence.date, state: h.state === s ? null : s }))}
                    aria-label={`${label} ${h.name}`}
                  >
                    {label}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card space-y-2 p-4">
        <h2 className="font-semibold">Tasks</h2>
        {!tasks.length && <p className="text-sm text-faint">No tasks in this block yet.</p>}
        <ul className="space-y-1">
          {tasks.map((t) => {
            const done = t.status === "completed";
            return (
              <li key={t.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(() => blockTask({ taskId: t.id, done: !done }))}
                  className="flex min-h-11 w-full items-center gap-3 rounded-md px-1 text-left hover:bg-subtle"
                >
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs ${done ? "border-success bg-success-solid text-white" : "border-line-strong"}`}>
                    {done ? "✓" : ""}
                  </span>
                  <span className={done ? "text-muted line-through" : ""}>{t.title}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {canEdit && (
          <div className="flex gap-2 pt-1">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && title.trim()) add();
              }}
              placeholder="Add a task to this block…"
              className="min-w-0 flex-1 rounded-md border border-line-strong px-3 py-2 text-sm"
            />
            <button type="button" disabled={busy || !title.trim()} onClick={add} className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-fg disabled:opacity-50">
              Add
            </button>
          </div>
        )}
      </section>

      <section className="card space-y-2 p-4">
        <h2 className="font-semibold">✏️ Note · shared by every “{block.name}”</h2>
        <BlockNoteEditor name={block.name} content={note} minRows={6} />
      </section>

      {msg && <p className={`text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>}
      <Link href="/" className="block text-center text-sm text-accent hover:underline">
        Go to Today
      </Link>
    </div>
  );
}
