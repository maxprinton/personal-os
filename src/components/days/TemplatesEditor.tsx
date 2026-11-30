"use client";

// Smarter days (BL-136): the Day templates page. Edit a template in its own mini calendar (a 24-hour strip plus one
// row per block), use one as the weekly default, mark blocks as anchors / protected with their 5-minute version,
// and turn Smarter days on.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { removeDayTemplate, saveDayTemplate, setBlockFlags, setSmarterDays, makeWeeklyDefault } from "@/app/day-actions";
import { emitCalendarChanged } from "@/components/calendar/util";
import type { DayTemplate } from "@/lib/days/model";

type Flag = { id: string; name: string; color: string; is_anchor: boolean; is_protected: boolean; tiny_text: string | null };
type Row = { key: string; block_type_id: string; name: string; start_time: string; end_time: string };

const input = "rounded-md border border-line-strong px-2 py-1 text-sm";
const primary = "rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-50";
const secondary = "rounded-md border border-line-strong px-3 py-1.5 text-sm hover:bg-subtle disabled:opacity-50";
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(fn: () => Promise<{ ok?: boolean; error?: string; notice?: string }>) {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    setMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: r.notice ?? "Saved." });
    if (!r.error) {
      emitCalendarChanged();
      router.refresh();
    }
    return r;
  }
  return { busy, msg, run };
}

function Msg({ msg }: { msg: { ok: boolean; text: string } | null }) {
  return msg ? <p className={`text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p> : null;
}

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
};

/** The mini calendar: a 24-hour strip with the template's blocks. */
function Strip({ rows, colors }: { rows: Row[]; colors: Map<string, string> }) {
  return (
    <div className="relative h-8 overflow-hidden rounded-md bg-subtle" aria-hidden>
      {[6, 12, 18].map((hr) => (
        <span key={hr} className="absolute top-0 h-full border-l border-line text-[9px] text-faint" style={{ left: `${(hr / 24) * 100}%` }}>
          {hr}
        </span>
      ))}
      {rows.flatMap((r) => {
        if (!/^\d\d:\d\d$/.test(r.start_time) || !/^\d\d:\d\d$/.test(r.end_time)) return [];
        const s = toMin(r.start_time);
        let e = toMin(r.end_time);
        if (e <= s) e += 1440;
        const parts: [number, number][] = e > 1440 ? [[s, 1440], [0, e - 1440]] : [[s, e]];
        return parts.map(([a, b], i) => (
          <span
            key={`${r.key}-${i}`}
            className="absolute top-1 bottom-1 overflow-hidden rounded px-1 text-[10px] font-medium text-white"
            style={{ left: `${(a / 1440) * 100}%`, width: `${((b - a) / 1440) * 100}%`, background: colors.get(r.block_type_id) ?? "#6366f1" }}
            title={`${r.name} ${r.start_time}–${r.end_time}`}
          >
            {r.name}
          </span>
        ));
      })}
    </div>
  );
}

function Editor({ tpl, flags, onDone }: { tpl: DayTemplate | null; flags: Flag[]; onDone?: () => void }) {
  const { busy, msg, run } = useRun();
  const names = new Map(flags.map((f) => [f.id, f.name]));
  const colors = new Map(flags.map((f) => [f.id, f.color]));
  const [name, setName] = useState(tpl?.name ?? "");
  const [kind, setKind] = useState<string>(tpl?.kind ?? "covered");
  const [dayKind, setDayKind] = useState<string>(tpl?.day_kind ?? "weekday");
  const [part, setPart] = useState(Boolean(tpl?.range_start));
  const [rs, setRs] = useState(tpl?.range_start ?? "10:00");
  const [re, setRe] = useState(tpl?.range_end ?? "18:00");
  const [rows, setRows] = useState<Row[]>(
    (tpl?.blocks ?? []).map((b) => ({ key: b.id, block_type_id: b.block_type_id, name: names.get(b.block_type_id) ?? "Block", start_time: b.start_time, end_time: b.end_time }))
  );
  const [days, setDays] = useState<number[]>(tpl?.day_kind === "weekend" ? [6, 7] : [1, 2, 3, 4, 5]);
  const [from, setFrom] = useState("");

  const set = (k: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Template name" className={input} />
        <select value={kind} onChange={(e) => setKind(e.target.value)} className={input} aria-label="Kind">
          <option value="covered">Covered</option>
          <option value="counter">Counter</option>
          <option value="low">Low energy</option>
          <option value="other">Other</option>
        </select>
        <select value={dayKind} onChange={(e) => setDayKind(e.target.value)} className={input} aria-label="For">
          <option value="weekday">Weekdays</option>
          <option value="weekend">Weekends</option>
          <option value="any">Any day</option>
        </select>
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <input type="checkbox" checked={part} onChange={(e) => setPart(e.target.checked)} /> Only a time range
        {part && (
          <>
            <input type="time" value={rs} onChange={(e) => setRs(e.target.value)} className={input} /> to
            <input type="time" value={re} onChange={(e) => setRe(e.target.value)} className={input} />
          </>
        )}
      </label>
      <Strip rows={rows} colors={colors} />
      <ul className="space-y-1.5">
        {rows
          .slice()
          .sort((a, b) => a.start_time.localeCompare(b.start_time))
          .map((r) => (
            <li key={r.key} className="flex flex-wrap items-center gap-2">
              <select
                value={r.block_type_id}
                onChange={(e) => set(r.key, { block_type_id: e.target.value, name: names.get(e.target.value) ?? r.name })}
                className={input}
                aria-label="Block"
              >
                {!r.block_type_id && <option value="">New block…</option>}
                {flags.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              {!r.block_type_id && <input value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} placeholder="New block name" className={input} />}
              <input type="time" value={r.start_time} onChange={(e) => set(r.key, { start_time: e.target.value })} className={input} aria-label="Start" />
              <input type="time" value={r.end_time} onChange={(e) => set(r.key, { end_time: e.target.value })} className={input} aria-label="End" />
              <button type="button" className="text-xs text-danger hover:underline" onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}>
                Remove
              </button>
            </li>
          ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={secondary}
          onClick={() => setRows((x) => [...x, { key: `n${Date.now()}`, block_type_id: flags[0]?.id ?? "", name: flags[0]?.name ?? "", start_time: "09:00", end_time: "10:00" }])}
        >
          + Block
        </button>
        <button
          type="button"
          disabled={busy || !name.trim()}
          className={primary}
          onClick={async () => {
            const r = await run(() =>
              saveDayTemplate({
                id: tpl?.id,
                name,
                kind,
                dayKind,
                rangeStart: part ? rs : null,
                rangeEnd: part ? re : null,
                blocks: rows.map((x) => ({ block_type_id: x.block_type_id || undefined, name: x.name, start_time: x.start_time, end_time: x.end_time })),
              })
            );
            if (!r.error && !tpl) onDone?.();
          }}
        >
          Save template
        </button>
        {tpl && (
          <button
            type="button"
            disabled={busy}
            className="text-sm text-danger hover:underline"
            onClick={() => {
              if (confirm(`Delete the template “${tpl.name}”? Days it was applied to keep their blocks.`)) run(() => removeDayTemplate({ id: tpl.id }));
            }}
          >
            Delete
          </button>
        )}
      </div>
      {tpl && !tpl.range_start && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-subtle px-3 py-2 text-sm">
          <span className="font-medium">Use as the weekly pattern for</span>
          {DAYS.map((d, i) => (
            <label key={d} className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={days.includes(i + 1)}
                onChange={(e) => setDays((x) => (e.target.checked ? [...x, i + 1] : x.filter((y) => y !== i + 1)))}
              />
              {d}
            </label>
          ))}
          <span className="text-xs text-muted">from</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={input} />
          <button
            type="button"
            disabled={busy || !days.length}
            className={secondary}
            onClick={() => {
              if (confirm(`Make “${tpl.name}” the weekly pattern for those days? Their current weekly blocks stop the day before (past days stay as they were).`))
                run(() => makeWeeklyDefault({ templateId: tpl.id, weekdays: days, from }));
            }}
          >
            Set as weekly default
          </button>
        </div>
      )}
      <Msg msg={msg} />
    </div>
  );
}

function FlagsRow({ f }: { f: Flag }) {
  const { busy, msg, run } = useRun();
  const [tiny, setTiny] = useState(f.tiny_text ?? "");
  return (
    <li className="space-y-1 rounded-md border border-line px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="h-3 w-3 rounded-full" style={{ background: f.color }} />
        <span className="min-w-32 font-medium">{f.name}</span>
        <label className="flex items-center gap-1 text-xs" title="Anchors are never moved by a re-plan and are the only blocks that remind you">
          <input type="checkbox" disabled={busy} defaultChecked={f.is_anchor} onChange={(e) => run(() => setBlockFlags({ id: f.id, isAnchor: e.target.checked }))} />
          ⚓ Anchor
        </label>
        <label className="flex items-center gap-1 text-xs" title="Protected items are saved first when the day breaks">
          <input type="checkbox" disabled={busy} defaultChecked={f.is_protected} onChange={(e) => run(() => setBlockFlags({ id: f.id, isProtected: e.target.checked }))} />
          🛡 Protected
        </label>
        <input value={tiny} onChange={(e) => setTiny(e.target.value)} placeholder="5-minute version (e.g. 10 push-ups at home)" className={`${input} min-w-0 flex-1 text-xs`} />
        <button type="button" disabled={busy || tiny === (f.tiny_text ?? "")} className="text-xs text-accent hover:underline disabled:opacity-40" onClick={() => run(() => setBlockFlags({ id: f.id, tinyText: tiny }))}>
          Save
        </button>
      </div>
      <Msg msg={msg} />
    </li>
  );
}

export default function TemplatesEditor({ templates, flags, enabled, readOnly }: { templates: DayTemplate[]; flags: Flag[]; enabled: boolean; readOnly: boolean }) {
  const { busy, msg, run } = useRun();
  const [adding, setAdding] = useState(false);
  if (readOnly) {
    return <p className="text-sm text-muted">Templates are edited on the computer. On the phone you can apply them from Today or the calendar.</p>;
  }
  return (
    <div className="space-y-8">
      <section className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="font-display text-lg font-bold">Smarter days {enabled ? "is on" : "is off"}</h2>
          <p className="text-sm text-muted">
            On: the 8:30 question on Telegram, protected items, the night review (20:45 to 10:00), the Sunday plan, the re-plan and only anchors remind you.
          </p>
        </div>
        <button type="button" disabled={busy} className={enabled ? secondary : primary} onClick={() => run(() => setSmarterDays({ enabled: !enabled }))}>
          {enabled ? "Turn off" : "Turn on"}
        </button>
        <div className="w-full">
          <Msg msg={msg} />
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Your templates</h2>
          <button type="button" className={secondary} onClick={() => setAdding((x) => !x)}>
            {adding ? "Cancel" : "+ New template"}
          </button>
        </div>
        {adding && (
          <div className="card p-4">
            <Editor tpl={null} flags={flags} onDone={() => setAdding(false)} />
          </div>
        )}
        {!templates.length && !adding && <p className="text-sm text-muted">No templates yet. Save a day as one from the calendar (📋 Templates), or start a new one here.</p>}
        {templates.map((t) => (
          <details key={t.id} className="card p-4" open={templates.length <= 2}>
            <summary className="cursor-pointer font-semibold">
              {t.name} <span className="text-xs font-normal text-faint">· {t.kind} · {t.day_kind} · {t.range_start ? `${t.range_start}–${t.range_end}` : "whole day"}</span>
            </summary>
            <div className="mt-3">
              <Editor tpl={t} flags={flags} />
            </div>
          </details>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold">Blocks: anchors and protected</h2>
        <p className="text-sm text-muted">
          ⚓ Anchors are never moved by a re-plan and are the only blocks that remind you. 🛡 Protected blocks are saved first and count for the reward. The
          5-minute version shows on low-energy days.
        </p>
        <ul className="space-y-1.5">
          {flags.map((f) => (
            <FlagsRow key={f.id} f={f} />
          ))}
        </ul>
      </section>
    </div>
  );
}
