// Smarter days (BL-136): the protected items of a day and whether they are done (server only).
// Protected = saved first when the day breaks. Blocks marked protected (Morning Routine, GYM) are done when their
// block is done; projects with a rule: "tasks" = 1 L task or 3 others finished that day, "minutes" = timer minutes.
// On a low-energy day each one has its 5-minute version: 1 task of any size, 5 timer minutes, the block's tiny text.
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, zonedToUtc } from "@/lib/time";
import { getBlockTypes, getOccurrences } from "@/lib/calendar/model";
import { getProjects, isLowEnergy, weekStartOf } from "@/lib/days/model";
import { projectWeeks, timerMinutes } from "@/lib/days/projects";
import { span } from "@/lib/days/plan";

export type ProtectedItem = {
  key: string;
  label: string;
  /** The 5-minute version, shown on low-energy days. */
  tiny: string | null;
  done: boolean;
  detail: string;
  kind: "block" | "tasks" | "minutes";
  projectId?: string;
  occurrenceId?: string;
  /** Ticked by hand today (project items only). */
  manual?: boolean;
  /** Not done today, but the week's target can still be reached: a rest (buffer) day. Counts for the reward. */
  rest?: boolean;
  /** "2 of 4 this week" / "3h 10m of 7h this week". */
  week?: string;
};

export async function protectedStatus(sb: SupabaseClient, userId: string, date: string, tz: string) {
  const weekStart = weekStartOf(date);
  const weekEnd = addDays(weekStart, 6);
  const [types, projects, weekOccs, low] = await Promise.all([
    protectedTypes(sb, userId),
    getProjects(sb, userId),
    getOccurrences(sb, userId, weekStart, weekEnd),
    isLowEnergy(sb, userId, date),
  ]);
  const occs = weekOccs.filter((o) => o.date === date);
  const items: ProtectedItem[] = [];
  const liveWeek = weekOccs.filter((o) => o.date >= weekStart && o.status !== "cancelled" && o.status !== "free_day");
  const live = liveWeek.filter((o) => o.date === date);
  for (const t of types) {
    const mine = live.filter((o) => o.block_type_id === t.id).sort((a, b) => a.start_time.localeCompare(b.start_time));
    if (!mine.length) continue; // not on the calendar today (e.g. no gym on weekends)
    const done = mine.some((o) => o.status === "done");
    let rest = false;
    let week: string | undefined;
    if (t.weekly_target) {
      // Weekly buffer (GYM 4 of 5): days done before today + days still to come must reach the target without today
      const days = (pred: (d: string) => boolean) =>
        new Set(liveWeek.filter((o) => o.block_type_id === t.id && pred(o.date) && (o.date > date || o.status === "done")).map((o) => o.date)).size;
      const doneDays = new Set(liveWeek.filter((o) => o.block_type_id === t.id && o.status === "done").map((o) => o.date)).size;
      const before = days((d) => d < date);
      const after = days((d) => d > date);
      rest = !done && before + after >= t.weekly_target;
      week = `${doneDays} of ${t.weekly_target} this week`;
    }
    items.push({
      key: `b:${t.id}`,
      label: t.name,
      tiny: t.tiny_text,
      done,
      rest,
      week,
      detail: done ? "Done" : rest ? "Rest day OK" : mine.some((o) => o.status === "partial") ? "Partly done" : `${mine[0].start_time.slice(0, 5)}`,
      kind: "block",
      occurrenceId: mine[0].id,
    });
  }
  const ruled = projects.filter((p) => p.protect_rule);
  if (ruled.length) {
    const [{ data }, timed, { data: marks }] = await Promise.all([
      // Every task finished that day: it counts for a project by its project, or by the block it was in (Counter → business)
      sb
        .from("tasks")
        .select("project_id,estimate,occurrence_id")
        .eq("user_id", userId)
        .is("deleted_at", null)
        .eq("status", "completed")
        .gte("completed_at", zonedToUtc(date, "00:00", tz).toISOString())
        .lt("completed_at", zonedToUtc(addDays(date, 1), "00:00", tz).toISOString()),
      timerMinutes(sb, userId, date, date),
      sb.from("protected_marks").select("item_key").eq("user_id", userId).eq("date", date),
    ]);
    const finished = (data ?? []) as { project_id: string | null; estimate: string | null; occurrence_id: string | null }[];
    const ticked = new Set(((marks ?? []) as { item_key: string }[]).map((m) => m.item_key));
    const blockOf = new Map(occs.map((o) => [o.id, o.block_type_id]));
    for (const p of ruled) {
      if (p.protect_rule === "tasks") {
        const mine = finished.filter(
          (t) => t.project_id === p.id || (!t.project_id && p.counts_block_type_id && t.occurrence_id && blockOf.get(t.occurrence_id) === p.counts_block_type_id)
        );
        const large = mine.filter((t) => t.estimate === "L").length;
        const byTasks = low ? mine.length >= 1 : large >= 1 || mine.length >= 3;
        const manual = ticked.has(`p:${p.id}`);
        items.push({
          key: `p:${p.id}`,
          label: low ? `${p.name}: 1 small task` : `${p.name}: 1 large or 3 small tasks`,
          tiny: p.tiny_text,
          done: byTasks || manual,
          detail: manual && !byTasks ? "Ticked by hand" : large ? `${large} large, ${mine.length - large} other done` : `${mine.length} of 3 done`,
          kind: "tasks",
          projectId: p.id,
          manual,
        });
      } else {
        const need = low ? 5 : p.protect_minutes ?? 30;
        const got = timed.get(p.id) ?? 0;
        let rest = false;
        let week: string | undefined;
        if (p.protect_weekly && p.weekly_min_minutes > 0) {
          // Counted by the week (Channel 7 h): today can be a rest day while its blocks left this week can still reach it
          const w = (await projectWeeks(sb, userId, date, tz)).find((x) => x.project.id === p.id);
          const doneWeek = w?.minutes ?? 0;
          const left = p.counts_block_type_id
            ? liveWeek
                .filter((o) => o.block_type_id === p.counts_block_type_id && o.date > date)
                .reduce((sum, o) => {
                  const [a, z] = span(o);
                  return sum + (z - a);
                }, 0)
            : 0;
          rest = got < need && (doneWeek >= p.weekly_min_minutes || doneWeek + left >= p.weekly_min_minutes);
          week = `${h(doneWeek)} of ${h(p.weekly_min_minutes)} this week${left ? ` · ${h(Math.max(0, doneWeek + left - p.weekly_min_minutes))} spare` : ""}`;
        }
        items.push({
          key: `p:${p.id}`,
          label: `${p.name}: ${need} min`,
          tiny: p.tiny_text,
          done: got >= need,
          rest,
          week,
          detail: got >= need ? `${got} of ${need} min` : rest ? `Rest day OK · ${got} of ${need} min` : `${got} of ${need} min`,
          kind: "minutes",
          projectId: p.id,
        });
      }
    }
  }
  return { items, allDone: items.length > 0 && items.every((i) => i.done || i.rest) && items.some((i) => i.done), low };
}

function h(m: number) {
  if (m < 60) return `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

export async function protectedTypes(sb: SupabaseClient, userId: string) {
  const { data, error } = await sb
    .from("block_types")
    .select("id,name,tiny_text,is_anchor,is_protected,weekly_target")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .eq("is_protected", true)
    .order("name");
  type P = { id: string; name: string; tiny_text: string | null; weekly_target: number | null };
  if (error) return [] as P[];
  return (data ?? []) as P[];
}

/** Block flags for the templates page (anchor, protected, 5-minute version). */
export async function blockFlags(sb: SupabaseClient, userId: string) {
  const types = await getBlockTypes(sb, userId);
  const { data, error } = await sb.from("block_types").select("id,is_anchor,is_protected,tiny_text").eq("user_id", userId);
  const flags = new Map(((error ? [] : data) ?? []).map((r) => [r.id as string, r as { is_anchor: boolean; is_protected: boolean; tiny_text: string | null }]));
  return types.map((t) => ({
    id: t.id,
    name: t.name,
    color: t.color,
    is_anchor: flags.get(t.id)?.is_anchor ?? false,
    is_protected: flags.get(t.id)?.is_protected ?? false,
    tiny_text: flags.get(t.id)?.tiny_text ?? null,
  }));
}
