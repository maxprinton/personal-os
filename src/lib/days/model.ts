// Smarter days (BL-136): shared types and loaders (server only). Works with the signed-in client (RLS) and with the
// admin client used by Telegram and the cron, so every query filters by user_id explicitly.
// Every loader tolerates a missing migration 0085 (it returns empty data), so nothing breaks before it is run.
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, isoWeekday, startOfWeek, timeToMinutes } from "@/lib/time";

export type TemplateKind = "covered" | "counter" | "low" | "other";
export type DayKind = "weekday" | "weekend" | "any";

export type TemplateBlock = { id: string; block_type_id: string; start_time: string; end_time: string };

export type DayTemplate = {
  id: string;
  name: string;
  kind: TemplateKind;
  day_kind: DayKind;
  /** null = the whole day; otherwise only this time range is replaced */
  range_start: string | null;
  range_end: string | null;
  blocks: TemplateBlock[];
};

export type LifeProject = {
  id: string;
  name: string;
  color: string;
  rank: number;
  weekly_min_minutes: number;
  goal: string | null;
  status: "active" | "paused" | "done";
  protect_rule: "tasks" | "minutes" | null;
  protect_minutes: number | null;
  tiny_text: string | null;
  /** Tasks finished inside this block count for the project (Counter → Family business). */
  counts_block_type_id?: string | null;
  /** Counted by the week: a day without it is fine while the week can still reach weekly_min_minutes. */
  protect_weekly?: boolean;
};

export type Estimate = "S" | "M" | "L";
/** S / M / L in minutes (L means 90 or more). No estimate = M. */
export const ESTIMATE_MINUTES: Record<Estimate, number> = { S: 15, M: 45, L: 90 };
export const ESTIMATE_LABEL: Record<Estimate, string> = { S: "S · 15m", M: "M · 45m", L: "L · 90m+" };
export function estimateMinutes(e: string | null | undefined) {
  return ESTIMATE_MINUTES[(e === "S" || e === "L" ? e : "M") as Estimate];
}

export type DaysSettings = {
  enabled: boolean;
  since: string | null;
  questionTime: string;
  reviewTime: string;
  planTime: string;
};

export const TEMPLATE_KIND_LABEL: Record<TemplateKind, string> = {
  covered: "Covered",
  counter: "Counter",
  low: "Low energy",
  other: "Other",
};

/** Is the date a weekend (Saturday or Sunday)? */
export function isWeekend(date: string) {
  return isoWeekday(date) >= 6;
}

/** Monday of the week (ISO) of a date. */
export function weekStartOf(date: string) {
  return startOfWeek(date);
}

export function hm(t: string | null | undefined) {
  return (t ?? "").slice(0, 5);
}

/** Minutes of a block from its start, overnight blocks wrap past midnight (22:00–05:00 = 420). */
export function blockLength(start: string, end: string) {
  const s = timeToMinutes(start);
  const e = timeToMinutes(end);
  return e > s ? e - s : e + 1440 - s;
}

export async function getDaysSettings(sb: SupabaseClient, userId: string): Promise<DaysSettings> {
  const { data, error } = await sb
    .from("user_settings")
    .select("days_v2,days_v2_since,day_question_time,review_time,plan_time")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return { enabled: false, since: null, questionTime: "08:30", reviewTime: "20:45", planTime: "09:00" };
  const d = data as Record<string, unknown>;
  return {
    enabled: Boolean(d.days_v2),
    since: (d.days_v2_since as string | null) ?? null,
    questionTime: hm((d.day_question_time as string) ?? "08:30"),
    reviewTime: hm((d.review_time as string) ?? "20:45"),
    planTime: hm((d.plan_time as string) ?? "09:00"),
  };
}

export async function getTemplates(sb: SupabaseClient, userId: string): Promise<DayTemplate[]> {
  const { data, error } = await sb
    .from("day_templates")
    .select("id,name,kind,day_kind,range_start,range_end,day_template_blocks(id,block_type_id,start_time,end_time)")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .order("name");
  if (error) return [];
  return ((data ?? []) as unknown as (Omit<DayTemplate, "blocks"> & { day_template_blocks: TemplateBlock[] })[]).map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind,
    day_kind: t.day_kind,
    range_start: t.range_start ? hm(t.range_start) : null,
    range_end: t.range_end ? hm(t.range_end) : null,
    blocks: (t.day_template_blocks ?? [])
      .map((b) => ({ ...b, start_time: hm(b.start_time), end_time: hm(b.end_time) }))
      .sort((a, b) => a.start_time.localeCompare(b.start_time)),
  }));
}

export async function getTemplate(sb: SupabaseClient, userId: string, id: string) {
  return (await getTemplates(sb, userId)).find((t) => t.id === id) ?? null;
}

/** The template of a kind that fits the date (weekday / weekend first, then "any"). */
export function pickTemplate(templates: DayTemplate[], kind: TemplateKind, date: string) {
  const want: DayKind = isWeekend(date) ? "weekend" : "weekday";
  return (
    templates.find((t) => t.kind === kind && t.day_kind === want) ??
    templates.find((t) => t.kind === kind && t.day_kind === "any") ??
    null
  );
}

export async function getProjects(sb: SupabaseClient, userId: string, opts: { all?: boolean } = {}): Promise<LifeProject[]> {
  let q = sb
    .from("life_projects")
    .select("id,name,color,rank,weekly_min_minutes,goal,status,protect_rule,protect_minutes,tiny_text,counts_block_type_id,protect_weekly")
    .eq("user_id", userId)
    .is("deleted_at", null);
  if (!opts.all) q = q.eq("status", "active");
  const { data, error } = await q.order("rank").order("name");
  if (error) return [];
  return (data ?? []) as LifeProject[];
}

export type Application = { id: string; date: string; template_id: string | null; template_name: string; template_kind: TemplateKind; from_minute: number; source: string; created_at: string };

/** The last template applied to a date (null = the day is just its weekly pattern). */
export async function currentApplication(sb: SupabaseClient, userId: string, date: string): Promise<Application | null> {
  const { data, error } = await sb
    .from("day_applications")
    .select("id,date,template_id,template_name,template_kind,from_minute,source,created_at")
    .eq("user_id", userId)
    .eq("date", date)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) return null;
  return ((data ?? []) as Application[])[0] ?? null;
}

/** Was the day a "low energy" day from some point on? */
export async function isLowEnergy(sb: SupabaseClient, userId: string, date: string) {
  return (await currentApplication(sb, userId, date))?.template_kind === "low";
}

export function yesterdayOf(date: string) {
  return addDays(date, -1);
}
