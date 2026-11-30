// Smarter days (BL-136): the honest night review (server only).
// Opens at the review time (20:45) and stays open until 10:00 the next morning. A day without a review is
// "not reviewed": its unmarked habits count as a skip (3 allowed, the 4th breaks the streak) instead of a miss,
// and Today shows how many days were not reviewed. Finishing a review turns what was left unanswered into "missed".
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, dateRange, timeToMinutes } from "@/lib/time";
import { freeDatesBetween, getBlockTypes, getOccurrences } from "@/lib/calendar/model";
import { getChecks, getHabits, recomputeOccurrenceStatus, setHabitCheck } from "@/lib/calendar/habits";
import { habitsForOccurrence } from "@/lib/calendar/habitview";
import type { HabitState } from "@/lib/calendar/types";
import { getDaysSettings } from "@/lib/days/model";

/** Review morning cut-off: until 10:00 you can still review yesterday. */
export const REVIEW_UNTIL = 10 * 60;

export type ReviewHabit = { habitId: string; occurrenceId: string; name: string; block: string; time: string; state: HabitState | null; auto: boolean };
export type MovedTask = { id: string; title: string; moved: number };

export async function isReviewed(sb: SupabaseClient, userId: string, date: string) {
  const { data, error } = await sb.from("day_reviews").select("date").eq("user_id", userId).eq("date", date).maybeSingle();
  if (error) return true; // no migration: never nag
  return Boolean(data);
}

/** Which day the review is about right now (null = no review open). */
export async function openReviewDate(sb: SupabaseClient, userId: string, today: string, nowMin: number) {
  const s = await getDaysSettings(sb, userId);
  if (!s.enabled) return null;
  if (nowMin >= timeToMinutes(s.reviewTime)) return (await isReviewed(sb, userId, today)) ? null : today;
  const y = addDays(today, -1);
  if (nowMin < REVIEW_UNTIL && (!s.since || y >= s.since) && !(await isReviewed(sb, userId, y))) return y;
  return null;
}

export async function reviewItems(sb: SupabaseClient, userId: string, date: string) {
  const [occs, habits, checks, types] = await Promise.all([
    getOccurrences(sb, userId, date, date),
    getHabits(sb, userId, { includeRemoved: true }),
    sb.from("habit_checks").select("habit_id,occurrence_id,date,state,source").eq("user_id", userId).eq("date", date),
    getBlockTypes(sb, userId, { includeDeleted: true }),
  ]);
  const name = new Map(types.map((t) => [t.id, t.name]));
  const marks = (checks.data ?? []) as { habit_id: string; occurrence_id: string; date: string; state: HabitState; source: string }[];
  const out: ReviewHabit[] = [];
  for (const o of occs.filter((x) => x.date === date && x.status !== "cancelled" && x.status !== "free_day")) {
    for (const h of habitsForOccurrence(o, habits, marks, date)) {
      const m = marks.find((c) => c.habit_id === h.habit.id && c.occurrence_id === o.id);
      out.push({
        habitId: h.habit.id,
        occurrenceId: o.id,
        name: h.habit.name,
        block: name.get(o.block_type_id) ?? "Block",
        time: o.start_time.slice(0, 5),
        state: m && m.source !== "auto" ? m.state : null,
        auto: Boolean(m && m.source === "auto"),
      });
    }
  }
  out.sort((a, b) => a.time.localeCompare(b.time));
  const { data: moved } = await sb
    .from("tasks")
    .select("id,title,rolled_over_count")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .eq("status", "pending")
    .gte("rolled_over_count", 3)
    .order("rolled_over_count", { ascending: false })
    .limit(10);
  return {
    habits: out,
    moved: ((moved ?? []) as { id: string; title: string; rolled_over_count: number }[]).map((t) => ({ id: t.id, title: t.title, moved: t.rolled_over_count })),
  };
}

/** One answer in the review (Done / Skip / Not done, or clear). */
export async function answerHabit(
  sb: SupabaseClient,
  userId: string,
  input: { habitId: string; occurrenceId: string; date: string; state: HabitState | null; today: string; source: "web" | "telegram" }
) {
  await setHabitCheck(sb, userId, input.habitId, { id: input.occurrenceId, date: input.date }, input.state, input.source);
  await recomputeOccurrenceStatus(sb, userId, input.occurrenceId, input.today);
}

/** Finishes the review: unanswered habits become "missed" (an honest "not done"), the day counts as reviewed. */
export async function finishReview(sb: SupabaseClient, userId: string, date: string, today: string, source: "web" | "telegram") {
  const { habits } = await reviewItems(sb, userId, date);
  const left = habits.filter((h) => h.state === null);
  if (left.length) {
    await sb.from("habit_checks").upsert(
      left.map((h) => ({ user_id: userId, habit_id: h.habitId, occurrence_id: h.occurrenceId, date, state: "missed", source })),
      { onConflict: "habit_id,occurrence_id" }
    );
  }
  for (const o of [...new Set(habits.map((h) => h.occurrenceId))]) await recomputeOccurrenceStatus(sb, userId, o, today);
  const { error } = await sb.from("day_reviews").upsert({ user_id: userId, date, source }, { onConflict: "user_id,date" });
  return error ? { error: error.message } : { ok: true, missed: left.length };
}

/** Past days (since Smarter days started, last 14 at most) that had blocks and were never reviewed. Free days don't count. */
export async function notReviewedDays(sb: SupabaseClient, userId: string, today: string) {
  const s = await getDaysSettings(sb, userId);
  if (!s.enabled) return [];
  const from = [s.since ?? today, addDays(today, -14)].sort().pop()!;
  const to = addDays(today, -1);
  if (to < from) return [];
  const [{ data, error }, free, occs] = await Promise.all([
    sb.from("day_reviews").select("date").eq("user_id", userId).gte("date", from).lte("date", to),
    freeDatesBetween(sb, userId, from, to),
    getOccurrences(sb, userId, from, to),
  ]);
  if (error) return [];
  const done = new Set(((data ?? []) as { date: string }[]).map((r) => r.date));
  const withBlocks = new Set(occs.filter((o) => o.status !== "cancelled" && o.status !== "free_day").map((o) => o.date));
  return dateRange(from, to).filter((d) => !done.has(d) && !free.has(d) && withBlocks.has(d));
}

/**
 * Used by the end-of-day routine: the state an unmarked habit gets. With Smarter days on and no review for the day,
 * it is a skip (not reviewed) instead of a miss.
 */
export async function unmarkedState(sb: SupabaseClient, userId: string, date: string): Promise<HabitState> {
  const s = await getDaysSettings(sb, userId);
  if (!s.enabled || (s.since && date < s.since)) return "missed";
  return (await isReviewed(sb, userId, date)) ? "missed" : "skipped";
}

/** The 3-moves decision: give it a day, cut it down to a first step, or archive it. The moved count starts over. */
export async function decideTask(
  sb: SupabaseClient,
  userId: string,
  input: { taskId: string; action: "date" | "shrink" | "archive"; date?: string; title?: string }
) {
  if (input.action === "archive") {
    const { error } = await sb
      .from("tasks")
      .update({ status: "archived", archived_at: new Date().toISOString(), occurrence_id: null })
      .eq("id", input.taskId)
      .eq("user_id", userId);
    return error ? { error: error.message } : { ok: true };
  }
  if (input.action === "date") {
    if (!input.date || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return { error: "Pick a day." };
    const { error } = await sb
      .from("tasks")
      .update({ scheduled_for: input.date, occurrence_id: null, rolled_over_count: 0 })
      .eq("id", input.taskId)
      .eq("user_id", userId);
    return error ? { error: error.message } : { ok: true };
  }
  const title = (input.title ?? "").trim().slice(0, 300);
  if (!title) return { error: "Write the first step." };
  const { error } = await sb.from("tasks").update({ title, rolled_over_count: 0 }).eq("id", input.taskId).eq("user_id", userId);
  return error ? { error: error.message } : { ok: true };
}

export { getChecks };
