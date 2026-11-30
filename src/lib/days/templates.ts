// Smarter days (BL-136): save a day as a template, edit templates, apply one to a day, and use one as the weekly
// default (server only). Applying never rewrites the weekly pattern: it uses one-day changes, like the ones made by
// hand. Every query filters by user_id explicitly (admin client from Telegram and the cron).
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, formatMinutes, isTime, isoWeekday, timeToMinutes } from "@/lib/time";
import { ensureOccurrences, freeDatesBetween, getOccurrences, getSlots, slotActiveOn } from "@/lib/calendar/model";
import { findOrCreateBlockType, normalizeName, removeSlotForward } from "@/lib/calendar/edit";
import { planApply, span, templateClash, type TplBlock } from "@/lib/days/plan";
import { getTemplate, getTemplates, hm, type DayKind, type DayTemplate, type TemplateKind } from "@/lib/days/model";

export type DaysResult = { ok?: boolean; error?: string; notice?: string };

const KINDS: TemplateKind[] = ["covered", "counter", "low", "other"];
const DAY_KINDS: DayKind[] = ["weekday", "weekend", "any"];

function cleanRange(start?: string | null, end?: string | null) {
  if (!start && !end) return { range_start: null, range_end: null };
  if (!start || !end || !isTime(start) || !isTime(end)) return { error: "Pick a start and an end for the time range." };
  if (hm(start) === hm(end)) return { error: "The range's start and end can't be the same." };
  return { range_start: hm(start), range_end: hm(end) };
}

function inRange(b: { start_time: string; end_time: string }, rs: string | null, re: string | null) {
  if (!rs || !re) return { start_time: hm(b.start_time), end_time: hm(b.end_time) };
  const [s, e] = span(b);
  const a = timeToMinutes(rs);
  let z = timeToMinutes(re);
  if (z <= a) z += 1440;
  const ns = Math.max(s, a);
  const ne = Math.min(e, z);
  if (ne - ns < 5) return null;
  const f = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return { start_time: f(ns), end_time: f(ne) };
}

/**
 * "Save this day as a template": copies the day's blocks (or only the part inside the range). Saving with the name
 * of an existing template replaces its blocks (that is how a template is edited from a day).
 */
export async function saveDayAsTemplate(
  sb: SupabaseClient,
  userId: string,
  input: { date: string; name: string; kind: string; dayKind: string; rangeStart?: string | null; rangeEnd?: string | null }
): Promise<DaysResult> {
  const name = normalizeName(input.name ?? "");
  if (!name) return { error: "Give the template a name." };
  const range = cleanRange(input.rangeStart, input.rangeEnd);
  if ("error" in range) return { error: range.error };
  const occs = (await getOccurrences(sb, userId, input.date, input.date)).filter(
    (o) => o.date === input.date && o.status !== "cancelled" && o.status !== "free_day"
  );
  const blocks = occs
    .map((o) => {
      const r = inRange(o, range.range_start, range.range_end);
      return r ? { block_type_id: o.block_type_id, ...r } : null;
    })
    .filter((b): b is TplBlock => Boolean(b));
  if (!blocks.length) return { error: range.range_start ? "There are no blocks in that time range on this day." : "This day has no blocks to save." };
  const existing = (await getTemplates(sb, userId)).find((t) => t.name.toLowerCase() === name.toLowerCase());
  const res = await writeTemplate(sb, userId, {
    id: existing?.id,
    name,
    kind: input.kind,
    dayKind: input.dayKind,
    rangeStart: range.range_start,
    rangeEnd: range.range_end,
    blocks,
  });
  if (res.error) return res;
  return { ok: true, notice: `${existing ? "Updated" : "Saved"} “${name}” with ${blocks.length} block${blocks.length === 1 ? "" : "s"}.` };
}

/** Creates or replaces a template (the editor's Save). Blocks may come by id or by name (a new name creates a block). */
export async function writeTemplate(
  sb: SupabaseClient,
  userId: string,
  input: {
    id?: string;
    name: string;
    kind: string;
    dayKind: string;
    rangeStart?: string | null;
    rangeEnd?: string | null;
    blocks: { block_type_id?: string; name?: string; start_time: string; end_time: string }[];
  }
): Promise<DaysResult & { id?: string }> {
  const name = normalizeName(input.name ?? "");
  if (!name) return { error: "Give the template a name." };
  const kind = (KINDS as string[]).includes(input.kind) ? input.kind : "other";
  const dayKind = (DAY_KINDS as string[]).includes(input.dayKind) ? input.dayKind : "any";
  const range = cleanRange(input.rangeStart, input.rangeEnd);
  if ("error" in range) return { error: range.error };
  const blocks: TplBlock[] = [];
  for (const b of input.blocks ?? []) {
    if (!isTime(b.start_time) || !isTime(b.end_time)) return { error: "Every block needs a start and an end time." };
    if (hm(b.start_time) === hm(b.end_time)) return { error: "A block's start and end can't be the same." };
    let typeId = b.block_type_id ?? "";
    if (!typeId) {
      const n = normalizeName(b.name ?? "");
      if (!n) return { error: "Every block needs a name." };
      typeId = (await findOrCreateBlockType(sb, userId, n)).type.id;
    }
    blocks.push({ block_type_id: typeId, start_time: hm(b.start_time), end_time: hm(b.end_time) });
  }
  const clash = templateClash(blocks);
  if (clash) return { error: `Blocks in a template can't overlap (${clash[0].start_time}–${clash[0].end_time} and ${clash[1].start_time}–${clash[1].end_time}).` };

  const row = { user_id: userId, name, kind, day_kind: dayKind, range_start: range.range_start, range_end: range.range_end };
  let id = input.id;
  if (id) {
    const { error } = await sb.from("day_templates").update(row).eq("id", id).eq("user_id", userId);
    if (error) return { error: error.message };
    await sb.from("day_template_blocks").delete().eq("template_id", id).eq("user_id", userId);
  } else {
    const { data, error } = await sb.from("day_templates").insert(row).select("id").single();
    if (error || !data) return { error: error?.message ?? "Could not save the template." };
    id = data.id as string;
  }
  if (blocks.length) {
    const { error } = await sb.from("day_template_blocks").insert(blocks.map((b) => ({ ...b, user_id: userId, template_id: id })));
    if (error) return { error: error.message };
  }
  return { ok: true, id };
}

export async function deleteTemplate(sb: SupabaseClient, userId: string, id: string): Promise<DaysResult> {
  const { error } = await sb.from("day_templates").update({ deleted_at: new Date().toISOString() }).eq("id", id).eq("user_id", userId);
  return error ? { error: error.message } : { ok: true };
}

/**
 * Applies a template to a day. Today: from now on (rounded down to 5 minutes), or from the range start if later.
 * A future day: the whole template (or its range). Past days and free days are refused.
 */
export async function applyTemplate(
  sb: SupabaseClient,
  userId: string,
  input: { templateId: string; date: string; today: string; nowMin: number; source: "web" | "phone" | "telegram" | "auto" }
): Promise<DaysResult> {
  const tpl = await getTemplate(sb, userId, input.templateId);
  if (!tpl) return { error: "That template no longer exists." };
  return applyLoaded(sb, userId, tpl, input);
}

export async function applyLoaded(
  sb: SupabaseClient,
  userId: string,
  tpl: DayTemplate,
  input: { date: string; today: string; nowMin: number; source: string; keepAnchors?: Set<string> }
): Promise<DaysResult> {
  const { date, today } = input;
  if (date < today) return { error: "Templates can only be applied to today or a future day." };
  const free = await freeDatesBetween(sb, userId, date, date);
  if (free.has(date)) return { error: "That day is a free day. Templates can't be applied on free days." };

  const rs = tpl.range_start ? timeToMinutes(tpl.range_start) : 0;
  let re = tpl.range_end ? timeToMinutes(tpl.range_end) : Infinity;
  if (tpl.range_end && re <= rs) re += 1440;
  const now = Math.floor(input.nowMin / 5) * 5;
  const from = date === today ? Math.max(rs, now) : rs;
  if (from >= re) return { error: `“${tpl.name}” covers ${tpl.range_start}–${tpl.range_end}, and that time is already over today.` };

  const all = await getOccurrences(sb, userId, date, date);
  const live = all.filter((o) => o.status !== "cancelled" && o.status !== "free_day");
  // keepAnchors (the "tired" switch): anchors of the day stay (the counter, gym, sleep…) and the template fills around them
  const keep = input.keepAnchors ?? new Set<string>();
  const kept = live.filter((o) => o.date === date && keep.has(o.block_type_id));
  const dayBlocks = live.filter((o) => o.date === date && !keep.has(o.block_type_id));
  const spill = live
    .filter((o) => o.date !== date)
    .map((o) => timeToMinutes(o.end_time.slice(0, 5)))
    .reduce((a, b) => Math.max(a, b), 0);

  const keptSpans = kept.map((o) => span(o));
  const tplBlocks = tpl.blocks.filter((b) => {
    const [s, e] = span(b);
    return !keptSpans.some(([a, z]) => s < z && a < e);
  });
  const plan = planApply(dayBlocks, spill, tplBlocks, from, re);

  if (plan.cancel.length) {
    await sb.from("block_occurrences").update({ status: "cancelled" }).eq("user_id", userId).in("id", plan.cancel);
    // Decision 3: their open tasks go back to the day's unassigned list
    await sb.from("tasks").update({ occurrence_id: null }).eq("user_id", userId).in("occurrence_id", plan.cancel).eq("status", "pending");
  }
  for (const u of plan.update) {
    await sb
      .from("block_occurrences")
      .update({ start_time: u.start_time, end_time: u.end_time, is_override: true })
      .eq("id", u.id)
      .eq("user_id", userId);
  }
  if (plan.insert.length) {
    const { error } = await sb.from("block_occurrences").insert(
      plan.insert.map((b) => ({
        user_id: userId,
        block_type_id: b.block_type_id,
        slot_id: null,
        origin_date: null,
        date,
        start_time: b.start_time,
        end_time: b.end_time,
        is_override: true,
      }))
    );
    if (error) return { error: error.message };
  }
  await sb.from("day_applications").insert({
    user_id: userId,
    date,
    template_id: tpl.id,
    template_name: tpl.name,
    template_kind: tpl.kind,
    from_minute: from,
    source: input.source,
  });

  const parts = [
    plan.insert.length ? `${plan.insert.length} added` : "",
    plan.cancel.length ? `${plan.cancel.length} removed` : "",
    plan.update.length ? `${plan.update.length} adjusted` : "",
  ].filter(Boolean);
  const when = date === today ? `from ${formatMinutes(from % 1440)}` : `on ${date}`;
  return { ok: true, notice: `“${tpl.name}” applied ${when}${parts.length ? ` (${parts.join(", ")})` : ""}.` };
}

/**
 * Makes a whole-day template the weekly pattern of some weekdays from a date on (Mon–Fri = "Weekday covered"…).
 * The old weekly blocks of those weekdays stop the day before (past days stay as they were).
 */
export async function setWeeklyDefault(
  sb: SupabaseClient,
  userId: string,
  input: { templateId: string; weekdays: number[]; from: string }
): Promise<DaysResult> {
  const tpl = await getTemplate(sb, userId, input.templateId);
  if (!tpl) return { error: "That template no longer exists." };
  if (tpl.range_start) return { error: "Only a whole-day template can be the weekly default." };
  const weekdays = [...new Set(input.weekdays.map(Number))].filter((w) => w >= 1 && w <= 7);
  if (!weekdays.length) return { error: "Pick at least one weekday." };
  const slots = await getSlots(sb, userId, input.from);
  for (const w of weekdays) {
    let first = input.from;
    while (isoWeekday(first) !== w) first = addDays(first, 1);
    for (const s of slots.filter((x) => x.weekday === w && (!x.valid_to || x.valid_to >= first))) {
      await removeSlotForward(sb, userId, s, first);
    }
    if (tpl.blocks.length) {
      const { error } = await sb.from("block_slots").insert(
        tpl.blocks.map((b) => ({
          user_id: userId,
          block_type_id: b.block_type_id,
          weekday: w,
          start_time: b.start_time,
          end_time: b.end_time,
          valid_from: first,
          valid_to: null,
        }))
      );
      if (error) return { error: error.message };
    }
  }
  await ensureOccurrences(sb, userId, input.from, addDays(input.from, 13));
  return { ok: true, notice: `“${tpl.name}” is now the weekly pattern for ${weekdays.length} weekday${weekdays.length === 1 ? "" : "s"} from ${input.from}.` };
}

/** Is a slot still generating that weekday (used by the template page to show the current defaults)? */
export async function weeklyPatternOf(sb: SupabaseClient, userId: string, date: string) {
  const slots = await getSlots(sb, userId, date, date);
  return slots.filter((s) => slotActiveOn(s, date));
}
