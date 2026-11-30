// Smarter days (BL-136): everything the Today panel needs, in one call (server only).
// Returns null when Smarter days is off or migration 0085 has not run, so Today keeps working as before.
import type { SupabaseClient } from "@supabase/supabase-js";
import { currentApplication, getDaysSettings, getProjects, getTemplates, TEMPLATE_KIND_LABEL, type TemplateKind } from "@/lib/days/model";
import { protectedStatus } from "@/lib/days/protect";
import { projectWeeks, runningTimer } from "@/lib/days/projects";
import { realityCheck, sleepTonight } from "@/lib/days/replan";
import { notReviewedDays, openReviewDate, reviewItems } from "@/lib/days/review";

export async function getDayView(sb: SupabaseClient, userId: string, today: string, nowMin: number, tz: string) {
  try {
    const settings = await getDaysSettings(sb, userId);
    if (!settings.enabled) return null;
    const [templates, app, protect, weeks, timer, reality, reviewDate, unreviewed, sleep, projects] = await Promise.all([
      getTemplates(sb, userId),
      currentApplication(sb, userId, today),
      protectedStatus(sb, userId, today, tz),
      projectWeeks(sb, userId, today, tz),
      runningTimer(sb, userId),
      realityCheck(sb, userId, today, nowMin),
      openReviewDate(sb, userId, today, nowMin),
      notReviewedDays(sb, userId, today),
      sleepTonight(sb, userId, today),
      getProjects(sb, userId),
    ]);
    const review = reviewDate ? { date: reviewDate, ...(await reviewItems(sb, userId, reviewDate)) } : null;
    const kinds = (["covered", "counter", "low"] as TemplateKind[]).filter((k) => templates.some((t) => t.kind === k));
    return {
      today,
      applied: app ? { name: app.template_name, kind: app.template_kind, from: app.from_minute } : null,
      switches: kinds.map((k) => ({ kind: k, label: TEMPLATE_KIND_LABEL[k] })),
      templates: templates.map((t) => ({ id: t.id, name: t.name, kind: t.kind, range: t.range_start ? `${t.range_start}–${t.range_end}` : null })),
      protect,
      weeks: weeks.map((w) => ({ id: w.project.id, name: w.project.name, color: w.project.color, goal: w.project.goal, target: w.target, minutes: w.minutes })),
      timer: timer ? { projectId: timer.project_id, startedAt: timer.started_at } : null,
      timerProjects: projects.filter((p) => p.protect_rule === "minutes").map((p) => ({ id: p.id, name: p.name })),
      reality,
      review,
      unreviewed,
      sleep,
    };
  } catch (e) {
    console.error("day view", e);
    return null;
  }
}

export type DayView = NonNullable<Awaited<ReturnType<typeof getDayView>>>;
