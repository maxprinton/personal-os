"use server";

// Smarter days (BL-136) server actions. Applying a template, the re-plan taps, the night review and the timer also
// work from the phone (user decision: the phone may apply templates; logging is like Telegram). Editing templates,
// projects and block flags is computer only, like the rest of the calendar.
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { addDays, localNow, isDate, isTime } from "@/lib/time";
import { userTimezone } from "@/lib/calendar/load";
import { isMobileRequest, READ_ONLY_MESSAGE } from "@/lib/device";
import type { HabitState } from "@/lib/calendar/types";
import { getTemplates, getProjects, pickTemplate, weekStartOf, type TemplateKind } from "@/lib/days/model";
import { applyTemplate, deleteTemplate, saveDayAsTemplate, setWeeklyDefault, writeTemplate, type DaysResult } from "@/lib/days/templates";
import { errand, fitToday, lateNight, pushTasks, runningLate, tired } from "@/lib/days/replan";
import { answerHabit, decideTask, finishReview } from "@/lib/days/review";
import { approveWeek, startTimer, stopTimer, suggestWeek, type PlanItem } from "@/lib/days/projects";

async function ctx(opts: { desktopOnly?: boolean } = {}) {
  const mobile = await isMobileRequest();
  if (opts.desktopOnly && mobile) throw new Error(READ_ONLY_MESSAGE);
  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) throw new Error("You are signed out. Sign in again.");
  const tz = await userTimezone(sb, user.id);
  const now = localNow(tz);
  return { sb, userId: user.id, tz, today: now.date, nowMin: now.minutes, mobile };
}

function done(r: DaysResult): DaysResult {
  if (!r.error) revalidatePath("/", "layout");
  return r;
}

async function run(fn: () => Promise<DaysResult>): Promise<DaysResult> {
  try {
    return done(await fn());
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Something went wrong." };
  }
}

// ---- Templates ----------------------------------------------------------------------------------

export async function listDayTemplates() {
  try {
    const c = await ctx();
    return { templates: await getTemplates(c.sb, c.userId), today: c.today, mobile: c.mobile };
  } catch {
    return { templates: [], today: "", mobile: false };
  }
}

export async function saveDayTemplateFromDay(input: { date: string; name: string; kind: string; dayKind: string; rangeStart?: string; rangeEnd?: string }) {
  return run(async () => {
    const c = await ctx({ desktopOnly: true });
    if (!isDate(input.date)) return { error: "Pick a day." };
    return saveDayAsTemplate(c.sb, c.userId, input);
  });
}

export async function saveDayTemplate(input: Parameters<typeof writeTemplate>[2]) {
  return run(async () => {
    const c = await ctx({ desktopOnly: true });
    const r = await writeTemplate(c.sb, c.userId, input);
    return r.error ? r : { ok: true, notice: "Template saved." };
  });
}

export async function removeDayTemplate(input: { id: string }) {
  return run(async () => {
    const c = await ctx({ desktopOnly: true });
    return deleteTemplate(c.sb, c.userId, input.id);
  });
}

export async function applyDayTemplate(input: { templateId: string; date?: string }) {
  return run(async () => {
    const c = await ctx();
    const date = input.date && isDate(input.date) ? input.date : c.today;
    return applyTemplate(c.sb, c.userId, { templateId: input.templateId, date, today: c.today, nowMin: c.nowMin, source: c.mobile ? "phone" : "web" });
  });
}

/** The one-tap switch: the template of a kind that fits today (weekday / weekend). */
export async function switchDay(input: { kind: TemplateKind }) {
  return run(async () => {
    const c = await ctx();
    const tpl = pickTemplate(await getTemplates(c.sb, c.userId), input.kind, c.today);
    if (!tpl) return { error: "No template of that kind for today yet. Make one in Day templates." };
    return applyTemplate(c.sb, c.userId, { templateId: tpl.id, date: c.today, today: c.today, nowMin: c.nowMin, source: c.mobile ? "phone" : "web" });
  });
}

export async function makeWeeklyDefault(input: { templateId: string; weekdays: number[]; from: string }) {
  return run(async () => {
    const c = await ctx({ desktopOnly: true });
    const from = isDate(input.from) && input.from >= c.today ? input.from : c.today;
    return setWeeklyDefault(c.sb, c.userId, { templateId: input.templateId, weekdays: input.weekdays, from });
  });
}

// ---- Block flags (anchor / protected / 5-minute version) -------------------------------------------

export async function setBlockFlags(input: { id: string; isAnchor?: boolean; isProtected?: boolean; tinyText?: string | null }) {
  return run(async () => {
    const c = await ctx({ desktopOnly: true });
    const values: Record<string, unknown> = {};
    if (input.isAnchor !== undefined) values.is_anchor = input.isAnchor;
    if (input.isProtected !== undefined) values.is_protected = input.isProtected;
    if (input.tinyText !== undefined) values.tiny_text = (input.tinyText ?? "").trim().slice(0, 200) || null;
    const { error } = await c.sb.from("block_types").update(values).eq("id", input.id).eq("user_id", c.userId);
    return error ? { error: error.message } : { ok: true };
  });
}

// ---- Re-plan taps ----------------------------------------------------------------------------------

export async function replanTap(input: { kind: "late" | "errand" | "tired" | "fit"; minutes?: number }) {
  return run(async () => {
    const c = await ctx();
    const m = Math.min(600, Math.max(5, Math.round(input.minutes ?? 30)));
    if (input.kind === "late") return runningLate(c.sb, c.userId, c.today, c.nowMin, m);
    if (input.kind === "errand") return errand(c.sb, c.userId, c.today, c.nowMin, m);
    if (input.kind === "tired") return tired(c.sb, c.userId, c.today, c.nowMin, c.mobile ? "phone" : "web");
    return fitToday(c.sb, c.userId, c.today, c.nowMin);
  });
}

export async function moveTasksAway(input: { ids: string[] }) {
  return run(async () => {
    const c = await ctx();
    const n = await pushTasks(c.sb, c.userId, input.ids.slice(0, 50), c.today);
    return { ok: true, notice: `${n} task${n === 1 ? "" : "s"} moved to ${n === 1 ? "its" : "their"} next block.` };
  });
}

export async function setLateNight(input: { bedtime: string }) {
  return run(async () => {
    const c = await ctx();
    if (!isTime(input.bedtime)) return { error: "Pick a time." };
    return lateNight(c.sb, c.userId, c.today, input.bedtime);
  });
}

// ---- Night review ------------------------------------------------------------------------------------

export async function reviewAnswer(input: { habitId: string; occurrenceId: string; date: string; state: HabitState | null }) {
  return run(async () => {
    const c = await ctx();
    if (!isDate(input.date) || input.date > c.today) return { error: "Pick today or an earlier day." };
    await answerHabit(c.sb, c.userId, { ...input, today: c.today, source: "web" });
    return { ok: true };
  });
}

export async function reviewFinish(input: { date: string }) {
  return run(async () => {
    const c = await ctx();
    if (!isDate(input.date)) return { error: "Pick a day." };
    const r = await finishReview(c.sb, c.userId, input.date, c.today, "web");
    return r.error ? { error: r.error } : { ok: true, notice: r.missed ? `Review saved. ${r.missed} not done.` : "Review saved." };
  });
}

export async function taskDecision(input: { taskId: string; action: "date" | "shrink" | "archive"; date?: string; title?: string }) {
  return run(async () => {
    const c = await ctx();
    return decideTask(c.sb, c.userId, input);
  });
}

// ---- Timer and life projects ---------------------------------------------------------------------------

export async function timerToggle(input: { projectId: string }) {
  return run(async () => {
    const c = await ctx();
    const { data } = await c.sb.from("project_timers").select("project_id").eq("user_id", c.userId).is("ended_at", null).limit(1);
    const running = (data ?? [])[0] as { project_id: string } | undefined;
    if (running?.project_id === input.projectId) {
      const s = await stopTimer(c.sb, c.userId);
      return { ok: true, notice: `Timer stopped: ${s?.minutes ?? 0} min.` };
    }
    const r = await startTimer(c.sb, c.userId, input.projectId, c.today);
    return r.error ? { error: r.error } : { ok: true, notice: "Timer started." };
  });
}

export type ProjectInput = {
  id?: string;
  name: string;
  color?: string;
  rank: number;
  weeklyMinHours: number;
  goal?: string;
  status?: string;
  protectRule?: "tasks" | "minutes" | "";
  protectMinutes?: number | null;
  tinyText?: string;
};

export async function saveProject(input: ProjectInput) {
  return run(async () => {
    const c = await ctx({ desktopOnly: true });
    const name = (input.name ?? "").trim().slice(0, 80);
    if (!name) return { error: "Give the project a name." };
    const row = {
      user_id: c.userId,
      name,
      color: /^#[0-9a-f]{6}$/i.test(input.color ?? "") ? input.color : "#6366f1",
      rank: Math.max(1, Math.round(Number(input.rank) || 1)),
      weekly_min_minutes: Math.max(0, Math.round((Number(input.weeklyMinHours) || 0) * 60)),
      goal: (input.goal ?? "").trim().slice(0, 200) || null,
      status: ["active", "paused", "done"].includes(input.status ?? "") ? input.status : "active",
      protect_rule: input.protectRule === "tasks" || input.protectRule === "minutes" ? input.protectRule : null,
      protect_minutes: input.protectRule === "minutes" ? Math.max(1, Math.round(Number(input.protectMinutes) || 30)) : null,
      tiny_text: (input.tinyText ?? "").trim().slice(0, 200) || null,
    };
    const q = input.id
      ? c.sb.from("life_projects").update(row).eq("id", input.id).eq("user_id", c.userId)
      : c.sb.from("life_projects").insert(row);
    const { error } = await q;
    if (error) return { error: error.message };
    const all = await getProjects(c.sb, c.userId, { all: true });
    const total = all.filter((p) => p.status === "active").reduce((s, p) => s + p.weekly_min_minutes, 0);
    return { ok: true, notice: total > 60 * 60 ? `Saved. Your weekly minimums add up to ${Math.round(total / 60)}h. Check they fit your week.` : "Saved." };
  });
}

export async function removeProject(input: { id: string }) {
  return run(async () => {
    const c = await ctx({ desktopOnly: true });
    const { error } = await c.sb.from("life_projects").update({ deleted_at: new Date().toISOString() }).eq("id", input.id).eq("user_id", c.userId);
    return error ? { error: error.message } : { ok: true };
  });
}

export async function suggestThisWeek(input: { next?: boolean } = {}) {
  return run(async () => {
    const c = await ctx();
    const start = weekStartOf(c.today);
    const week = input.next ? addDays(start, 7) : start;
    await suggestWeek(c.sb, c.userId, week);
    return { ok: true, notice: "Suggestion ready. Change any number, then approve." };
  });
}

export async function approvePlan(input: { weekStart: string; plan: PlanItem[] }) {
  return run(async () => {
    const c = await ctx();
    if (!isDate(input.weekStart)) return { error: "Pick a week." };
    const plan = (input.plan ?? []).map((i) => ({ project_id: i.project_id, name: i.name, minutes: Math.max(0, Math.round(i.minutes)) }));
    const r = await approveWeek(c.sb, c.userId, input.weekStart, plan);
    return r.error ? { error: r.error } : { ok: true, notice: "Week approved." };
  });
}

// ---- Task meta: project + estimate ---------------------------------------------------------------------------

export async function getTaskMeta(input: { taskId: string }) {
  try {
    const c = await ctx();
    const [{ data }, projects] = await Promise.all([
      c.sb.from("tasks").select("project_id,estimate").eq("id", input.taskId).eq("user_id", c.userId).maybeSingle(),
      getProjects(c.sb, c.userId),
    ]);
    return {
      projectId: (data?.project_id as string | null | undefined) ?? null,
      estimate: (data?.estimate as string | null | undefined) ?? null,
      projects: projects.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    };
  } catch {
    return { projectId: null, estimate: null, projects: [] };
  }
}

export async function setTaskMeta(input: { taskId: string; projectId?: string | null; estimate?: string | null }) {
  return run(async () => {
    const c = await ctx();
    const values: Record<string, unknown> = {};
    if (input.projectId !== undefined) values.project_id = input.projectId || null;
    if (input.estimate !== undefined) values.estimate = input.estimate === "S" || input.estimate === "M" || input.estimate === "L" ? input.estimate : null;
    const { error } = await c.sb.from("tasks").update(values).eq("id", input.taskId).eq("user_id", c.userId);
    return error ? { error: error.message } : { ok: true };
  });
}

// ---- Turning it on --------------------------------------------------------------------------------------

export async function setSmarterDays(input: { enabled: boolean }) {
  return run(async () => {
    const c = await ctx({ desktopOnly: true });
    const { data } = await c.sb.from("user_settings").select("days_v2_since").eq("user_id", c.userId).maybeSingle();
    const values: Record<string, unknown> = { days_v2: input.enabled };
    if (input.enabled && !data?.days_v2_since) values.days_v2_since = c.today;
    const { error } = await c.sb.from("user_settings").update(values).eq("user_id", c.userId);
    return error ? { error: error.message } : { ok: true };
  });
}
