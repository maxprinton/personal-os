// Smarter days (BL-136): the protected items of a day and whether they are done (server only).
// Protected = saved first when the day breaks. Blocks marked protected (Morning Routine, GYM) are done when their
// block is done; projects with a rule: "tasks" = 1 L task or 3 others finished that day, "minutes" = timer minutes.
// On a low-energy day each one has its 5-minute version: 1 task of any size, 5 timer minutes, the block's tiny text.
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, zonedToUtc } from "@/lib/time";
import { getBlockTypes, getOccurrences } from "@/lib/calendar/model";
import { getProjects, isLowEnergy } from "@/lib/days/model";
import { timerMinutes } from "@/lib/days/projects";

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
};

export async function protectedStatus(sb: SupabaseClient, userId: string, date: string, tz: string) {
  const [types, projects, occs, low] = await Promise.all([
    protectedTypes(sb, userId),
    getProjects(sb, userId),
    getOccurrences(sb, userId, date, date),
    isLowEnergy(sb, userId, date),
  ]);
  const items: ProtectedItem[] = [];
  const live = occs.filter((o) => o.date === date && o.status !== "cancelled" && o.status !== "free_day");
  for (const t of types) {
    const mine = live.filter((o) => o.block_type_id === t.id).sort((a, b) => a.start_time.localeCompare(b.start_time));
    if (!mine.length) continue; // not on the calendar today (e.g. no gym on weekends)
    const done = mine.some((o) => o.status === "done");
    items.push({
      key: `b:${t.id}`,
      label: t.name,
      tiny: t.tiny_text,
      done,
      detail: done ? "Done" : mine.some((o) => o.status === "partial") ? "Partly done" : `${mine[0].start_time.slice(0, 5)}`,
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
        items.push({
          key: `p:${p.id}`,
          label: `${p.name}: ${need} min`,
          tiny: p.tiny_text,
          done: got >= need,
          detail: `${got} of ${need} min`,
          kind: "minutes",
          projectId: p.id,
        });
      }
    }
  }
  return { items, allDone: items.length > 0 && items.every((i) => i.done), low };
}

export async function protectedTypes(sb: SupabaseClient, userId: string) {
  const { data, error } = await sb
    .from("block_types")
    .select("id,name,tiny_text,is_anchor,is_protected")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .eq("is_protected", true)
    .order("name");
  if (error) return [] as { id: string; name: string; tiny_text: string | null }[];
  return (data ?? []) as { id: string; name: string; tiny_text: string | null }[];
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
