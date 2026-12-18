"use server";
// Urges add-on (BL-141): the page's actions — log an urge, change the weekly limit and the evening check-in, delete.
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSettings } from "@/lib/agenda";
import { zonedToUtc } from "@/lib/time";
import { HELPED_LABEL, INSTEAD, MOODS, TRIGGERS, type Helped, type Used } from "@/lib/urges/model";

export type UrgeResult = { ok?: true; error?: string };

async function ctx() {
  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) throw new Error("You are signed out. Sign in again.");
  return { sb, userId: user.id };
}

const fail = (e: unknown): UrgeResult => ({ error: e instanceof Error ? e.message : "Something went wrong." });
const pick = <T extends string>(v: FormDataEntryValue | null, list: readonly T[]): T | null => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null);

export async function addUrge(_prev: UrgeResult, form: FormData): Promise<UrgeResult> {
  try {
    const { sb, userId } = await ctx();
    const strength = Number(form.get("strength"));
    if (!(strength >= 1 && strength <= 10)) return { error: "Pick how strong it was (1–10)." };
    const used = pick<Used>(form.get("used"), ["yes", "no"]);
    if (!used) return { error: "Say whether you used." };
    const instead = pick(form.get("instead"), INSTEAD);
    const helped = used !== "yes" && instead && instead !== "Nothing" ? pick<Helped>(form.get("helped"), Object.keys(HELPED_LABEL) as Helped[]) : null;
    const { timezone } = await getSettings(sb);
    const date = String(form.get("date") ?? "");
    const time = String(form.get("time") ?? "");
    const happened = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) ? zonedToUtc(date, time, timezone).toISOString() : new Date().toISOString();
    const note = String(form.get("note") ?? "").trim().slice(0, 2000) || null;
    const { error } = await sb.from("urges").insert({
      user_id: userId,
      happened_at: happened,
      strength,
      used,
      trigger: pick(form.get("trigger"), TRIGGERS),
      mood: pick(form.get("mood"), MOODS),
      instead,
      helped,
      note,
      status: "done",
      source: "web",
    });
    if (error) return { error: error.message };
    revalidatePath("/urges");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function saveUrgeSettings(_prev: UrgeResult, form: FormData): Promise<UrgeResult> {
  try {
    const { sb, userId } = await ctx();
    const raw = String(form.get("weekly_limit") ?? "").trim();
    const limit = raw === "" ? null : Number(raw);
    if (limit !== null && !(Number.isInteger(limit) && limit >= 0 && limit <= 70)) return { error: "The weekly limit is a whole number from 0 to 70 (or empty for none)." };
    const time = String(form.get("checkin_time") ?? "21:00");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { error: "Pick a time for the evening check-in." };
    const { error } = await sb.from("urge_settings").upsert({
      user_id: userId,
      weekly_limit: limit,
      checkin_enabled: form.get("checkin_enabled") === "on",
      checkin_time: time,
      updated_at: new Date().toISOString(),
    });
    if (error) return { error: error.message };
    revalidatePath("/urges");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteUrge(id: string): Promise<UrgeResult> {
  try {
    const { sb, userId } = await ctx();
    const { error } = await sb.from("urges").update({ deleted_at: new Date().toISOString() }).eq("user_id", userId).eq("id", id);
    if (error) return { error: error.message };
    revalidatePath("/urges");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
