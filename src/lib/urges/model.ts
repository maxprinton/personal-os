// Urges add-on (BL-141): the shared model — answer lists, labels, the week and the stats.
// Used by the Telegram flow (lib/urges/bot.ts), the cron and the Urges page. No network here except the loaders.
// Neutral on purpose: no text in this add-on names a substance.
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, startOfWeek, utcToLocal, zonedToUtc } from "@/lib/time";

export const TRIGGERS = [
  "After family conflict",
  "Stress at work",
  "Boredom",
  "Alone at night",
  "Can't sleep",
  "With friends",
  "Habit or routine",
  "Other",
] as const;

export const MOODS = ["Angry", "Sad", "Anxious", "Bored", "Tired", "Okay", "Good"] as const;

export const INSTEAD = [
  "Gym or walk",
  "Texted or called someone",
  "Journaled",
  "Shower",
  "Waited 15 min",
  "Worked on a project",
  "Nothing",
] as const;

export type Used = "yes" | "no" | "waiting";
export type Helped = "yes" | "a_bit" | "no";

export const USED_LABEL: Record<Used, string> = { yes: "Used", no: "Didn't use", waiting: "Waiting" };
export const HELPED_LABEL: Record<Helped, string> = { yes: "Helped", a_bit: "Helped a bit", no: "Didn't help" };

/** Minutes after "Not yet" before the bot checks back. */
export const FOLLOWUP_MINUTES = 15;

export type Urge = {
  id: string;
  happened_at: string;
  strength: number | null;
  used: Used | null;
  trigger: string | null;
  mood: string | null;
  instead: string | null;
  helped: Helped | null;
  note: string | null;
  status: "draft" | "done";
  source: string;
};

export type UrgeSettings = { weekly_limit: number | null; checkin_enabled: boolean; checkin_time: string };

export const DEFAULT_SETTINGS: UrgeSettings = { weekly_limit: null, checkin_enabled: true, checkin_time: "21:00" };

export const URGE_COLUMNS = "id,happened_at,strength,used,trigger,mood,instead,helped,note,status,source";

/** Monday..Sunday of the local week that holds `date`, plus its UTC bounds. */
export function weekOf(date: string, tz: string) {
  const from = startOfWeek(date);
  const to = addDays(from, 6);
  return { from, to, fromUtc: zonedToUtc(from, "00:00", tz).toISOString(), toUtc: zonedToUtc(addDays(to, 1), "00:00", tz).toISOString() };
}

/** An entry counts once it has a strength (a flow left half-way still counts what it has). */
export const counts = (u: Urge) => u.strength !== null;

export function weekStats(rows: Urge[], limit: number | null) {
  const list = rows.filter(counts);
  const used = list.filter((u) => u.used === "yes").length;
  const resisted = list.filter((u) => u.used === "no").length;
  const avg = list.length ? Math.round((list.reduce((s, u) => s + (u.strength ?? 0), 0) / list.length) * 10) / 10 : null;
  return { entries: list.length, used, resisted, avg, limit, left: limit === null ? null : Math.max(0, limit - used), over: limit !== null && used > limit };
}

/** Most frequent values first (ties keep first-seen order). */
export function ranked(values: (string | null)[]) {
  const m = new Map<string, number>();
  for (const v of values) if (v) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([label, n]) => ({ label, n }));
}

/** Which alternatives help: for each "instead", how often it helped (yes = 1, a bit = 0.5) and how often it ended without using. */
export function whatHelps(rows: Urge[]) {
  const m = new Map<string, { tries: number; score: number; noUse: number }>();
  for (const u of rows.filter(counts)) {
    if (!u.instead || u.instead === "Nothing") continue;
    const e = m.get(u.instead) ?? { tries: 0, score: 0, noUse: 0 };
    e.tries++;
    e.score += u.helped === "yes" ? 1 : u.helped === "a_bit" ? 0.5 : 0;
    if (u.used === "no") e.noUse++;
    m.set(u.instead, e);
  }
  return [...m.entries()]
    .map(([label, e]) => ({ label, tries: e.tries, helpedPct: Math.round((e.score / e.tries) * 100), noUsePct: Math.round((e.noUse / e.tries) * 100) }))
    .sort((a, b) => b.helpedPct - a.helpedPct || b.tries - a.tries);
}

/** "Mon 14 Dec · 21:40" in the user's time zone. */
export function whenLabel(iso: string, tz: string) {
  const l = utcToLocal(iso, tz);
  const d = new Date(`${l.date}T12:00:00Z`);
  const day = d.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const hh = String(Math.floor(l.minutes / 60)).padStart(2, "0");
  const mm = String(l.minutes % 60).padStart(2, "0");
  return `${day} · ${hh}:${mm}`;
}

// ---- Loaders (any Supabase client: the page's or the bot's admin client — both filter by user_id) ----

export async function loadSettings(sb: SupabaseClient, userId: string): Promise<UrgeSettings> {
  const { data } = await sb.from("urge_settings").select("weekly_limit,checkin_enabled,checkin_time").eq("user_id", userId).maybeSingle();
  return data ? { weekly_limit: data.weekly_limit as number | null, checkin_enabled: Boolean(data.checkin_enabled), checkin_time: String(data.checkin_time) } : DEFAULT_SETTINGS;
}

export async function loadWeek(sb: SupabaseClient, userId: string, date: string, tz: string): Promise<Urge[]> {
  const w = weekOf(date, tz);
  const { data } = await sb
    .from("urges")
    .select(URGE_COLUMNS)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .gte("happened_at", w.fromUtc)
    .lt("happened_at", w.toUtc)
    .order("happened_at", { ascending: false });
  return (data ?? []) as unknown as Urge[];
}

/** "This week: 2 of your 4" (or just the count when no limit is set). */
export function weekLine(stats: ReturnType<typeof weekStats>) {
  if (stats.limit === null) return `This week: used ${stats.used} time${stats.used === 1 ? "" : "s"}, resisted ${stats.resisted}.`;
  const base = `This week: ${stats.used} of your ${stats.limit}.`;
  if (stats.over) return `${base} Over the limit — that's information, not failure. Keep logging.`;
  return stats.left === 0 ? `${base} That's the limit for this week.` : `${base} ${stats.left} left.`;
}
