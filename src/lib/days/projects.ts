// Smarter days (BL-136): life projects, the week's hours per project, the start/stop timer and the Sunday plan
// (server only). Hours = the estimates of tasks finished that week + timer minutes (user decision, 29 Nov 2026).
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, localNow, zonedToUtc } from "@/lib/time";
import { getOccurrences, getBlockTypes } from "@/lib/calendar/model";
import { blockLength, estimateMinutes, getProjects, weekStartOf, type LifeProject } from "@/lib/days/model";

export type ProjectWeek = {
  project: LifeProject;
  target: number;
  minutes: number;
  /** Minutes still needed to reach the target (0 when reached). */
  short: number;
  topTasks: { id: string; title: string; estimate: string | null; scheduled_for: string | null }[];
};

export type PlanItem = { project_id: string; name: string; minutes: number };

/** Minutes of finished tasks (by estimate) per project between two local dates (inclusive). */
async function taskMinutes(sb: SupabaseClient, userId: string, from: string, to: string, tz: string, projects: LifeProject[]) {
  const { data, error } = await sb
    .from("tasks")
    .select("project_id,estimate,completed_at,occurrence_id")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .eq("status", "completed")
    .gte("completed_at", zonedToUtc(from, "00:00", tz).toISOString())
    .lt("completed_at", zonedToUtc(addDays(to, 1), "00:00", tz).toISOString());
  const out = new Map<string, number>();
  if (error) return out;
  const rows = (data ?? []) as { project_id: string | null; estimate: string | null; occurrence_id: string | null }[];
  // A task with no project counts for the project linked to the block it was finished in (Counter → business)
  const linked = new Map(projects.filter((p) => p.counts_block_type_id).map((p) => [p.counts_block_type_id as string, p.id]));
  const occIds = [...new Set(rows.filter((t) => !t.project_id && t.occurrence_id).map((t) => t.occurrence_id as string))];
  const blockOf = new Map<string, string>();
  if (linked.size && occIds.length) {
    const { data: occ } = await sb.from("block_occurrences").select("id,block_type_id").eq("user_id", userId).in("id", occIds);
    for (const o of (occ ?? []) as { id: string; block_type_id: string }[]) blockOf.set(o.id, o.block_type_id);
  }
  for (const t of rows) {
    const pid = t.project_id ?? (t.occurrence_id ? linked.get(blockOf.get(t.occurrence_id) ?? "") : undefined);
    if (pid) out.set(pid, (out.get(pid) ?? 0) + estimateMinutes(t.estimate));
  }
  return out;
}

/** Timer minutes per project between two local dates (a running timer counts until now). */
export async function timerMinutes(sb: SupabaseClient, userId: string, from: string, to: string) {
  const { data, error } = await sb
    .from("project_timers")
    .select("project_id,started_at,ended_at,minutes")
    .eq("user_id", userId)
    .gte("date", from)
    .lte("date", to);
  const out = new Map<string, number>();
  if (error) return out;
  for (const r of (data ?? []) as { project_id: string; started_at: string; ended_at: string | null; minutes: number | null }[]) {
    const m = r.ended_at ? r.minutes ?? 0 : Math.max(0, Math.round((Date.now() - Date.parse(r.started_at)) / 60000));
    out.set(r.project_id, (out.get(r.project_id) ?? 0) + m);
  }
  return out;
}

export async function getWeeklyPlan(sb: SupabaseClient, userId: string, weekStart: string) {
  const { data, error } = await sb
    .from("weekly_plans")
    .select("week_start,plan,approved_at")
    .eq("user_id", userId)
    .eq("week_start", weekStart)
    .maybeSingle();
  if (error || !data) return null;
  return { weekStart, plan: (data.plan ?? []) as PlanItem[], approved: Boolean(data.approved_at) };
}

/** Every active project's week: target (approved plan, else its weekly minimum), minutes so far, top open tasks. */
export async function projectWeeks(sb: SupabaseClient, userId: string, date: string, tz: string): Promise<ProjectWeek[]> {
  const projects = await getProjects(sb, userId);
  if (!projects.length) return [];
  const from = weekStartOf(date);
  const to = addDays(from, 6);
  const [done, timed, plan, { data: open }] = await Promise.all([
    taskMinutes(sb, userId, from, to, tz, projects),
    timerMinutes(sb, userId, from, to),
    getWeeklyPlan(sb, userId, from),
    sb
      .from("tasks")
      .select("id,title,estimate,scheduled_for,project_id")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .eq("status", "pending")
      .in("project_id", projects.map((p) => p.id))
      .order("scheduled_for", { ascending: true, nullsFirst: false })
      .limit(200),
  ]);
  const approved = plan?.approved ? new Map(plan.plan.map((i) => [i.project_id, i.minutes])) : null;
  return projects.map((p) => {
    const minutes = (done.get(p.id) ?? 0) + (timed.get(p.id) ?? 0);
    const target = approved?.get(p.id) ?? p.weekly_min_minutes;
    return {
      project: p,
      target,
      minutes,
      short: Math.max(0, target - minutes),
      topTasks: ((open ?? []) as { id: string; title: string; estimate: string | null; scheduled_for: string | null; project_id: string }[])
        .filter((t) => t.project_id === p.id)
        .slice(0, 3),
    };
  });
}

// ---- Timer --------------------------------------------------------------------------------------

export async function runningTimer(sb: SupabaseClient, userId: string) {
  const { data, error } = await sb
    .from("project_timers")
    .select("id,project_id,started_at")
    .eq("user_id", userId)
    .is("ended_at", null)
    .order("started_at", { ascending: false })
    .limit(1);
  if (error) return null;
  return ((data ?? []) as { id: string; project_id: string; started_at: string }[])[0] ?? null;
}

export async function stopTimer(sb: SupabaseClient, userId: string) {
  const run = await runningTimer(sb, userId);
  if (!run) return null;
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(run.started_at)) / 60000));
  await sb.from("project_timers").update({ ended_at: new Date().toISOString(), minutes }).eq("id", run.id).eq("user_id", userId);
  return { projectId: run.project_id, minutes };
}

/** Starts a project's timer (stops any other running one first). */
export async function startTimer(sb: SupabaseClient, userId: string, projectId: string, date: string) {
  await stopTimer(sb, userId);
  const { error } = await sb.from("project_timers").insert({ user_id: userId, project_id: projectId, date });
  return error ? { error: error.message } : { ok: true };
}

// ---- Sunday plan --------------------------------------------------------------------------------

/** Free minutes in a week: the non-anchor blocks (projects happen there), from the weekly pattern and one-day changes. */
async function freeMinutesInWeek(sb: SupabaseClient, userId: string, from: string) {
  const [occs, types] = await Promise.all([getOccurrences(sb, userId, from, addDays(from, 6)), getAnchorTypes(sb, userId)]);
  return occs
    .filter((o) => o.date >= from && o.status !== "cancelled" && o.status !== "free_day" && !types.has(o.block_type_id))
    .reduce((s, o) => s + blockLength(o.start_time.slice(0, 5), o.end_time.slice(0, 5)), 0);
}

export async function getAnchorTypes(sb: SupabaseClient, userId: string) {
  const { data, error } = await sb.from("block_types").select("id").eq("user_id", userId).eq("is_anchor", true);
  if (error) return new Set<string>();
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
}

/**
 * The suggestion for a week: every project gets its weekly minimum; the time left goes to #1 first (rank order).
 * Saved unapproved; approving makes its minutes the week's targets.
 */
export async function suggestWeek(sb: SupabaseClient, userId: string, weekStart: string) {
  const projects = await getProjects(sb, userId);
  const free = await freeMinutesInWeek(sb, userId, weekStart);
  const mins = projects.reduce((s, p) => s + p.weekly_min_minutes, 0);
  const extra = Math.max(0, free - mins);
  const plan: PlanItem[] = projects.map((p, i) => ({ project_id: p.id, name: p.name, minutes: p.weekly_min_minutes + (i === 0 ? extra : 0) }));
  await sb.from("weekly_plans").upsert(
    { user_id: userId, week_start: weekStart, plan, approved_at: null },
    { onConflict: "user_id,week_start" }
  );
  return { plan, free, minimums: mins, extra, overbooked: mins > free };
}

export async function approveWeek(sb: SupabaseClient, userId: string, weekStart: string, plan?: PlanItem[]) {
  const values: Record<string, unknown> = { user_id: userId, week_start: weekStart, approved_at: new Date().toISOString() };
  if (plan) values.plan = plan;
  const { error } = await sb.from("weekly_plans").upsert(values, { onConflict: "user_id,week_start" });
  return error ? { error: error.message } : { ok: true };
}

export function planText(s: Awaited<ReturnType<typeof suggestWeek>>, weekStart: string) {
  const h = (m: number) => (m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);
  const lines = [`🗓 Your week from ${weekStart}: suggested priorities`, ""];
  s.plan.forEach((i, k) => lines.push(`${k + 1}. ${i.name}: ${h(i.minutes)}`));
  lines.push("", `About ${h(s.free)} of free block time this week; minimums take ${h(s.minimums)}.`);
  if (s.overbooked) lines.push("⚠️ The minimums don't fit in your free time. Lower one in Life projects.");
  return lines.join("\n");
}

export function weekOf(tz: string) {
  const today = localNow(tz).date;
  return { today, weekStart: weekStartOf(today) };
}

/** Block names, for "why" lines and lists. */
export async function blockNames(sb: SupabaseClient, userId: string) {
  return new Map((await getBlockTypes(sb, userId, { includeDeleted: true })).map((t) => [t.id, t.name]));
}
