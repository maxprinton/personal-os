// Smarter days (BL-136): the reality check and the automatic re-plan (server only).
// Re-planning only moves tasks and project time, never anchors. Order kept: protected first, then by project rank;
// whatever doesn't fit goes to the next time its block happens (counted as a move), or to tomorrow.
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, formatMinutes, minutesToTime, timeToMinutes } from "@/lib/time";
import { getOccurrences } from "@/lib/calendar/model";
import { findOrCreateBlockType } from "@/lib/calendar/edit";
import { countMove, rescheduleTarget, TASK_COLS, type TaskDb } from "@/lib/calendar/tasks";
import { planApply, span } from "@/lib/days/plan";
import { estimateMinutes, getProjects, getTemplates, pickTemplate } from "@/lib/days/model";
import { applyLoaded, type DaysResult } from "@/lib/days/templates";
import { getAnchorTypes } from "@/lib/days/projects";

type T = TaskDb & { project_id: string | null; estimate: string | null };

async function todayTasks(sb: SupabaseClient, userId: string, date: string) {
  const { data, error } = await sb
    .from("tasks")
    .select(`${TASK_COLS},project_id,estimate`)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .eq("status", "pending")
    .lte("scheduled_for", date);
  if (error) return [] as T[];
  return (data ?? []) as T[];
}

/** Minutes left today in blocks where tasks happen (non-anchor blocks), from `from` on, minus `lost`. */
async function availableMinutes(sb: SupabaseClient, userId: string, date: string, from: number) {
  const [occs, anchors] = await Promise.all([getOccurrences(sb, userId, date, date), getAnchorTypes(sb, userId)]);
  return occs
    .filter((o) => o.date === date && o.status !== "cancelled" && o.status !== "free_day" && !anchors.has(o.block_type_id))
    .reduce((sum, o) => {
      const [s, e] = span(o);
      return sum + Math.max(0, e - Math.max(s, from));
    }, 0);
}

export type Reality = { needed: number; available: number; over: number; toMove: { id: string; title: string; minutes: number }[] };

/** Do today's open tasks fit in the time left? If not, which ones (lowest priority first) would move. */
export async function realityCheck(sb: SupabaseClient, userId: string, date: string, nowMin: number, lost = 0): Promise<Reality> {
  const [tasks, projects, available] = await Promise.all([todayTasks(sb, userId, date), getProjects(sb, userId), availableMinutes(sb, userId, date, nowMin)]);
  const avail = Math.max(0, available - lost);
  const needed = tasks.reduce((s, t) => s + estimateMinutes(t.estimate), 0);
  const over = Math.max(0, needed - avail);
  if (!over) return { needed, available: avail, over: 0, toMove: [] };
  const rank = new Map(projects.map((p) => [p.id, p]));
  // Lowest priority first: no project, then the lowest rank; projects with a protected rule last
  const order = tasks
    .slice()
    .sort((a, b) => score(b) - score(a))
    .map((t) => ({ id: t.id, title: t.title, minutes: estimateMinutes(t.estimate) }));
  function score(t: T) {
    const p = t.project_id ? rank.get(t.project_id) : undefined;
    if (!p) return 1000;
    return (p.protect_rule ? 0 : 500) + p.rank;
  }
  const toMove: Reality["toMove"] = [];
  let left = over;
  for (const t of order) {
    if (left <= 0) break;
    toMove.push(t);
    left -= t.minutes;
  }
  return { needed, available: avail, over, toMove };
}

/** Moves tasks to the next time their block happens (or tomorrow, out of any block). Each counts as a move. */
export async function pushTasks(sb: SupabaseClient, userId: string, ids: string[], date: string) {
  if (!ids.length) return 0;
  const { data } = await sb.from("tasks").select(TASK_COLS).eq("user_id", userId).in("id", ids).eq("status", "pending");
  let moved = 0;
  for (const t of (data ?? []) as TaskDb[]) {
    const { next } = await rescheduleTarget(sb, userId, t, date);
    await countMove(sb, userId, t, date);
    await sb
      .from("tasks")
      .update(next ? { scheduled_for: next.date, occurrence_id: next.id } : { scheduled_for: addDays(date, 1), occurrence_id: null })
      .eq("id", t.id)
      .eq("user_id", userId);
    moved++;
  }
  return moved;
}

/** Re-plan now: check reality (with `lost` minutes less) and push what doesn't fit. */
export async function fitToday(sb: SupabaseClient, userId: string, date: string, nowMin: number, lost = 0): Promise<DaysResult> {
  const r = await realityCheck(sb, userId, date, nowMin, lost);
  if (!r.over) return { ok: true, notice: `Everything still fits: ${h(r.needed)} of tasks, ${h(r.available)} of time left.` };
  const n = await pushTasks(sb, userId, r.toMove.map((t) => t.id), date);
  return { ok: true, notice: `Re-planned: ${n} task${n === 1 ? "" : "s"} moved to ${n === 1 ? "its" : "their"} next block (${r.toMove.map((t) => t.title).slice(0, 3).join(", ")}${n > 3 ? "…" : ""}).` };
}

export function h(m: number) {
  if (m < 60) return `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

/** "Errand": a one-day "Errand" block from now for N minutes (it wins over what was there), then re-plan. */
export async function errand(sb: SupabaseClient, userId: string, date: string, nowMin: number, minutes: number): Promise<DaysResult> {
  const from = Math.floor(nowMin / 5) * 5;
  const to = Math.min(from + Math.max(5, minutes), 24 * 60);
  const { type } = await findOrCreateBlockType(sb, userId, "Errand", "#94a3b8");
  const occs = (await getOccurrences(sb, userId, date, date)).filter((o) => o.date === date && o.status !== "cancelled" && o.status !== "free_day");
  const anchors = await getAnchorTypes(sb, userId);
  // Anchors are never moved: an errand over an anchor only takes the non-anchor time
  const plan = planApply(
    occs.filter((o) => !anchors.has(o.block_type_id)),
    0,
    [{ block_type_id: type.id, start_time: minutesToTime(from), end_time: minutesToTime(to) }],
    from,
    to
  );
  const clash = occs.some((o) => anchors.has(o.block_type_id) && (() => { const [s, e] = span(o); return s < to && from < e; })());
  if (clash) return { error: "That errand would cover an anchor (gym, sleep, study…). Make it shorter or move the anchor by hand." };
  if (plan.cancel.length) {
    await sb.from("block_occurrences").update({ status: "cancelled" }).eq("user_id", userId).in("id", plan.cancel);
    await sb.from("tasks").update({ occurrence_id: null }).eq("user_id", userId).in("occurrence_id", plan.cancel).eq("status", "pending");
  }
  for (const u of plan.update) {
    await sb.from("block_occurrences").update({ start_time: u.start_time, end_time: u.end_time, is_override: true }).eq("id", u.id).eq("user_id", userId);
  }
  for (const b of plan.insert) {
    await sb.from("block_occurrences").insert({ user_id: userId, block_type_id: b.block_type_id, slot_id: null, origin_date: null, date, start_time: b.start_time, end_time: b.end_time, is_override: true });
  }
  const fit = await fitToday(sb, userId, date, to);
  return { ok: true, notice: `Errand until ${formatMinutes(to)}. ${fit.notice ?? ""}`.trim() };
}

/** "Tired": the low-energy template from now on (protected items only, in their 5-minute versions), then re-plan. */
export async function tired(sb: SupabaseClient, userId: string, date: string, nowMin: number, source: string): Promise<DaysResult> {
  const tpl = pickTemplate(await getTemplates(sb, userId), "low", date);
  if (!tpl) return { error: "You don't have a Low-energy template yet. Make one in Day templates." };
  // Anchors stay (a counter shift, the gym, sleep); the low-energy template fills the rest of the day
  const r = await applyLoaded(sb, userId, tpl, { date, today: date, nowMin, source, keepAnchors: await getAnchorTypes(sb, userId) });
  if (r.error) return r;
  const fit = await fitToday(sb, userId, date, nowMin);
  return { ok: true, notice: `${r.notice} ${fit.notice ?? ""} Only the protected items now, in their 5-minute versions.`.trim() };
}

/** "Running late": N minutes are lost today; re-plan with less time. */
export async function runningLate(sb: SupabaseClient, userId: string, date: string, nowMin: number, minutes: number) {
  const r = await fitToday(sb, userId, date, nowMin, Math.max(0, minutes));
  return { ...r, notice: `Running ${minutes} min late. ${r.notice ?? ""}`.trim() };
}

/**
 * Automatic: a non-anchor block ended with open tasks in it. They go to a later block of the same kind today, else
 * they wait unassigned; then today is re-planned. Returns a short line for Telegram, or null when nothing changed.
 */
export async function afterBlockEnded(sb: SupabaseClient, userId: string, date: string, nowMin: number, occurrenceId: string) {
  const occs = (await getOccurrences(sb, userId, date, date)).filter((o) => o.date === date && o.status !== "cancelled" && o.status !== "free_day");
  const ended = occs.find((o) => o.id === occurrenceId);
  if (!ended) return null;
  const { data } = await sb.from("tasks").select("id,title").eq("user_id", userId).eq("occurrence_id", occurrenceId).eq("status", "pending");
  const open = (data ?? []) as { id: string; title: string }[];
  if (!open.length) return null;
  const later = occs
    .filter((o) => o.block_type_id === ended.block_type_id && timeToMinutes(o.start_time.slice(0, 5)) > nowMin)
    .sort((a, b) => a.start_time.localeCompare(b.start_time))[0];
  await sb.from("tasks").update({ occurrence_id: later?.id ?? null }).eq("user_id", userId).in("id", open.map((t) => t.id));
  const fit = await fitToday(sb, userId, date, nowMin);
  return `🔁 ${open.length} open task${open.length === 1 ? "" : "s"} left the block that ended${later ? ` (into its next one at ${later.start_time.slice(0, 5)})` : " (unassigned for now)"}. ${fit.notice ?? ""}`.trim();
}

// ---- Nap and later bedtime ---------------------------------------------------------------------------------------

/** The sleep block of a day: an anchor whose name has "sleep" (or the last anchor starting at 20:00 or later). */
async function sleepOccurrence(sb: SupabaseClient, userId: string, date: string) {
  const [occs, anchors, { data: types }] = await Promise.all([
    getOccurrences(sb, userId, date, date),
    getAnchorTypes(sb, userId),
    sb.from("block_types").select("id,name").eq("user_id", userId),
  ]);
  const name = new Map(((types ?? []) as { id: string; name: string }[]).map((t) => [t.id, t.name]));
  const live = occs.filter((o) => o.date === date && o.status !== "cancelled" && o.status !== "free_day");
  return (
    live.find((o) => /sleep|dormir/i.test(name.get(o.block_type_id) ?? "")) ??
    live
      .filter((o) => anchors.has(o.block_type_id) && timeToMinutes(o.start_time.slice(0, 5)) >= 20 * 60)
      .sort((a, b) => b.start_time.localeCompare(a.start_time))[0] ??
    null
  );
}

/** Minutes from a bedtime (minutes of `date`) to the first block of the next day. */
async function sleepUntilFirstBlock(sb: SupabaseClient, userId: string, date: string, bed: number) {
  const next = addDays(date, 1);
  const first = (await getOccurrences(sb, userId, next, next))
    .filter((o) => o.date === next && o.status !== "cancelled" && o.status !== "free_day")
    .sort((a, b) => a.start_time.localeCompare(b.start_time))[0];
  if (!first) return null;
  const wake = timeToMinutes(first.start_time.slice(0, 5)) + 1440;
  return { minutes: wake - bed, wakeAt: first.start_time.slice(0, 5) };
}

/** "Late night" (after a nap or by choice): tonight's sleep block starts later. Shows the sleep you'll get. */
export async function lateNight(sb: SupabaseClient, userId: string, date: string, bedtime: string): Promise<DaysResult> {
  const occ = await sleepOccurrence(sb, userId, date);
  if (!occ) return { error: "There is no sleep block tonight to move." };
  const [s, e] = span(occ);
  let bed = timeToMinutes(bedtime);
  if (bed < 12 * 60) bed += 1440; // after midnight
  if (bed <= s) return { error: `Pick a time after ${occ.start_time.slice(0, 5)} (tonight's sleep block already starts then).` };
  if (bed >= e - 30) return { error: "That leaves almost no sleep before the block ends." };
  await sb
    .from("block_occurrences")
    .update({ start_time: minutesToTime(bed), is_override: true })
    .eq("id", occ.id)
    .eq("user_id", userId);
  const until = await sleepUntilFirstBlock(sb, userId, date, bed);
  return {
    ok: true,
    notice: until
      ? `Sleeping at ${formatMinutes(bed % 1440)} gives you ${h(until.minutes)} before your first block (${until.wakeAt}).`
      : `Tonight's sleep block now starts at ${formatMinutes(bed % 1440)}.`,
  };
}

/** For the Today line: how much sleep the current plan gives tonight. */
export async function sleepTonight(sb: SupabaseClient, userId: string, date: string) {
  const occ = await sleepOccurrence(sb, userId, date);
  if (!occ) return null;
  const bed = timeToMinutes(occ.start_time.slice(0, 5));
  const until = await sleepUntilFirstBlock(sb, userId, date, bed);
  return until ? { bed: occ.start_time.slice(0, 5), ...until } : null;
}
