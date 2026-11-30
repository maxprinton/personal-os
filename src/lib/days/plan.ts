// Smarter days (BL-136): what applying a template changes in a day (pure, no database, easy to test).
// Rules (user decisions, 29 Nov 2026):
//  - only the window from `from` (now, or the template's range start) to the range end changes; earlier stays as it was
//  - the template wins: blocks left in the day are cut where they clash
//  - a block in progress ends now, unless the template has the same block there (then it just continues)
//  - a block of the day identical to one of the template (same block, same times) is kept as it is (its history stays)
import { minutesToTime, timeToMinutes } from "@/lib/time";

export type DayBlock = { id: string; block_type_id: string; start_time: string; end_time: string };
export type TplBlock = { block_type_id: string; start_time: string; end_time: string };

export type ApplyPlan = {
  cancel: string[];
  update: { id: string; start_time: string; end_time: string }[];
  insert: TplBlock[];
};

const MIN_LEN = 5;

/** [start, end) in minutes from the day's midnight; overnight blocks end after 1440. */
export function span(b: { start_time: string; end_time: string }): [number, number] {
  const s = timeToMinutes(b.start_time.slice(0, 5));
  let e = timeToMinutes(b.end_time.slice(0, 5));
  if (e <= s) e += 1440;
  return [s, e];
}

const t = (m: number) => minutesToTime(m);

/**
 * @param day      the day's live blocks that START on this date
 * @param spillEnd minute until which yesterday's overnight block still runs (0 = none)
 * @param tpl      the template's blocks
 * @param from     first minute that may change (now rounded, or the range start)
 * @param to       end of the template's range (Infinity = the whole day, overnight blocks included)
 */
export function planApply(day: DayBlock[], spillEnd: number, tpl: TplBlock[], from: number, to: number): ApplyPlan {
  const plan: ApplyPlan = { cancel: [], update: [], insert: [] };
  // The template's blocks clipped to the window (and after yesterday's overnight block)
  const lo = Math.max(from, spillEnd);
  const wanted = tpl
    .map((b) => {
      const [s, e] = span(b);
      return { b, s: Math.max(s, lo), e: Math.min(e, to) };
    })
    .filter((x) => x.e - x.s >= MIN_LEN)
    .sort((a, b) => a.s - b.s);
  const used = new Set<number>();

  for (const o of day) {
    const [s, e] = span(o);
    if (e <= from || s >= to) continue; // outside the window: untouched

    // Same block in the template, overlapping this one: it continues (keeps its row, history and tasks)
    const i = wanted.findIndex((w, k) => !used.has(k) && w.b.block_type_id === o.block_type_id && w.s < e && s < w.e);
    if (i >= 0) {
      used.add(i);
      const w = wanted[i];
      const ns = s < from ? s : w.s;
      const ne = w.e;
      if (ns !== s || ne !== e) plan.update.push({ id: o.id, start_time: t(ns), end_time: t(ne) });
      continue;
    }
    if (s < from) {
      // In progress (or started before the range): it ends at `from`
      if (from - s >= MIN_LEN) plan.update.push({ id: o.id, start_time: t(s), end_time: t(from) });
      else plan.cancel.push(o.id);
      continue;
    }
    if (e > to) {
      // Starts inside a range template and runs past its end: what is after the range stays
      if (e - to >= MIN_LEN) plan.update.push({ id: o.id, start_time: t(to), end_time: t(e) });
      else plan.cancel.push(o.id);
      continue;
    }
    plan.cancel.push(o.id);
  }

  wanted.forEach((w, k) => {
    if (used.has(k)) return;
    plan.insert.push({ block_type_id: w.b.block_type_id, start_time: t(w.s), end_time: t(w.e) });
  });
  return plan;
}

/** Template blocks must not overlap each other. Returns the first clash, or null. */
export function templateClash(blocks: TplBlock[]): [TplBlock, TplBlock] | null {
  const list = blocks.map((b) => ({ b, sp: span(b) })).sort((a, b) => a.sp[0] - b.sp[0]);
  for (let i = 1; i < list.length; i++) {
    if (list[i].sp[0] < list[i - 1].sp[1]) return [list[i - 1].b, list[i].b];
  }
  return null;
}
