"use client";

// Smarter days (BL-136): "Templates" on the calendar's day header and on Today. Apply one of your templates to the
// day (today: from now on), or save the day (or part of it) as a template. The phone can only apply.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Modal, { btnPrimary, btnSecondary, inputCls } from "@/components/calendar/Modal";
import { emitCalendarChanged } from "@/components/calendar/util";
import { applyDayTemplate, listDayTemplates, saveDayTemplateFromDay } from "@/app/day-actions";
import type { DayTemplate } from "@/lib/days/model";

export default function TemplateMenu({ date, readOnly = false, className = "" }: { date: string; readOnly?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className || "rounded-md border border-line-strong px-2 py-0.5 text-xs whitespace-nowrap hover:bg-subtle"}
        title="Apply a day template, or save this day as one"
      >
        📋 Templates
      </button>
      {open && <TemplateWindow date={date} readOnly={readOnly} onClose={() => setOpen(false)} />}
    </>
  );
}

function TemplateWindow({ date, readOnly, onClose }: { date: string; readOnly: boolean; onClose: () => void }) {
  const router = useRouter();
  const [tab, setTab] = useState<"apply" | "save">("apply");
  const [list, setList] = useState<DayTemplate[] | null>(null);
  const [today, setToday] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("covered");
  const [dayKind, setDayKind] = useState("weekday");
  const [part, setPart] = useState(false);
  const [rs, setRs] = useState("10:00");
  const [re, setRe] = useState("18:00");

  useEffect(() => {
    listDayTemplates().then((r) => {
      setList(r.templates);
      setToday(r.today);
    });
  }, []);

  async function act(fn: () => Promise<{ ok?: boolean; error?: string; notice?: string }>) {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    setMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: r.notice ?? "Done." });
    if (!r.error) {
      emitCalendarChanged();
      router.refresh();
      listDayTemplates().then((x) => setList(x.templates));
    }
  }

  const isToday = date === today;
  return (
    <Modal title={`Day templates · ${date}`} onClose={onClose} wide>
      <div className="mb-3 flex gap-1 text-sm">
        <button type="button" onClick={() => setTab("apply")} className={tab === "apply" ? btnPrimary : btnSecondary}>
          Apply to this day
        </button>
        {!readOnly && (
          <button type="button" onClick={() => setTab("save")} className={tab === "save" ? btnPrimary : btnSecondary}>
            Save this day as a template
          </button>
        )}
        <Link href="/day-templates" className="ml-auto self-center text-xs text-accent hover:underline" onClick={onClose}>
          Edit templates →
        </Link>
      </div>

      {tab === "apply" && (
        <div className="space-y-2">
          <p className="text-xs text-muted">
            {isToday ? "Today: it replaces the rest of the day from now on (earlier stays as it was)." : "A future day: the whole template (or its time range)."}{" "}
            The template wins where blocks clash; tasks of removed blocks go to the unassigned list. To go back, apply another one.
          </p>
          {list === null && <p className="text-sm text-faint">Loading…</p>}
          {list?.length === 0 && <p className="text-sm text-muted">No templates yet. Save a day as one first.</p>}
          <ul className="space-y-1.5">
            {list?.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
                <span>
                  <b>{t.name}</b>{" "}
                  <span className="text-xs text-faint">
                    {t.range_start ? `${t.range_start}–${t.range_end}` : "whole day"} · {t.blocks.length} blocks
                  </span>
                </span>
                <button type="button" disabled={busy} className={btnPrimary} onClick={() => act(() => applyDayTemplate({ templateId: t.id, date }))}>
                  Apply
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === "save" && !readOnly && (
        <div className="space-y-3">
          <label className="block text-sm">
            Name <span className="text-faint">(an existing name replaces that template)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className={`mt-1 ${inputCls}`} placeholder="Weekday counter" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              Kind
              <select value={kind} onChange={(e) => setKind(e.target.value)} className={`mt-1 ${inputCls}`}>
                <option value="covered">Covered (someone is at the counter)</option>
                <option value="counter">Counter (I&apos;m at the counter)</option>
                <option value="low">Low energy</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="block text-sm">
              For
              <select value={dayKind} onChange={(e) => setDayKind(e.target.value)} className={`mt-1 ${inputCls}`}>
                <option value="weekday">Weekdays</option>
                <option value="weekend">Weekends</option>
                <option value="any">Any day</option>
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={part} onChange={(e) => setPart(e.target.checked)} /> Only part of the day (a time range)
          </label>
          {part && (
            <div className="flex items-center gap-2 text-sm">
              <input type="time" value={rs} onChange={(e) => setRs(e.target.value)} className={inputCls} /> to
              <input type="time" value={re} onChange={(e) => setRe(e.target.value)} className={inputCls} />
            </div>
          )}
          <button
            type="button"
            disabled={busy || !name.trim()}
            className={btnPrimary}
            onClick={() => act(() => saveDayTemplateFromDay({ date, name, kind, dayKind, rangeStart: part ? rs : undefined, rangeEnd: part ? re : undefined }))}
          >
            Save template
          </button>
        </div>
      )}
      {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>}
    </Modal>
  );
}
