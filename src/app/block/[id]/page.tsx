import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { currentUserId, getBlockTypes, getOccurrence } from "@/lib/calendar/model";
import { userTimezone } from "@/lib/calendar/load";
import { getChecks, getHabits } from "@/lib/calendar/habits";
import { habitsForOccurrence } from "@/lib/calendar/habitview";
import { findBlockNote } from "@/lib/block-notes";
import { formatDateLong, localNow } from "@/lib/time";
import BlockPage from "@/components/days/BlockPage";

export const dynamic = "force-dynamic";

/**
 * One block's page (BL-136 follow-up, 30 Nov 2026): what the phone alarm opens on "Started" / "Done".
 * Its note, its habits and its tasks, and you can tick, write and add from the phone too.
 */
export default async function BlockOccurrencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const userId = await currentUserId(supabase);
  if (!userId) return null;
  const today = localNow(await userTimezone(supabase, userId)).date;
  const occ = await getOccurrence(supabase, userId, id);
  if (!occ || occ.status === "cancelled") {
    return (
      <main className="mx-auto max-w-xl px-4 py-10 text-center">
        <p className="text-muted">That block is no longer on the calendar.</p>
        <Link href="/" className="mt-3 inline-block text-accent hover:underline">
          Go to Today
        </Link>
      </main>
    );
  }
  const [types, habits, checks, sameDay] = await Promise.all([
    getBlockTypes(supabase, userId, { includeDeleted: true }),
    getHabits(supabase, userId, { includeRemoved: true }),
    getChecks(supabase, userId, occ.date, occ.date),
    supabase
      .from("block_occurrences")
      .select("id")
      .eq("user_id", userId)
      .eq("date", occ.date)
      .eq("block_type_id", occ.block_type_id)
      .neq("status", "cancelled"),
  ]);
  const type = types.find((t) => t.id === occ.block_type_id);
  const name = type?.name ?? "Block";
  const blockNote = await findBlockNote(supabase, userId, name);
  // A task in this block is one linked task across every appearance of the block that day
  const ids = ((sameDay.data ?? []) as { id: string }[]).map((o) => o.id);
  const { data: taskRows } = await supabase
    .from("tasks")
    .select("id,title,status")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .in("occurrence_id", ids.length ? ids : [occ.id])
    .in("status", ["pending", "completed"])
    .order("created_at");
  const list = habitsForOccurrence(occ, habits, checks, today).map((h) => ({ id: h.habit.id, name: h.habit.name, state: h.state }));

  return (
    <main className="mx-auto w-full max-w-xl space-y-5 px-4 py-6">
      <BlockPage
        occurrence={{ id: occ.id, date: occ.date, start: occ.start_time.slice(0, 5), end: occ.end_time.slice(0, 5), status: occ.status }}
        block={{ name, color: type?.color ?? "#6366f1" }}
        dateLabel={formatDateLong(occ.date)}
        habits={list}
        tasks={(taskRows ?? []) as { id: string; title: string; status: string }[]}
        note={blockNote?.content ?? ""}
        canEdit={occ.date <= today}
      />
    </main>
  );
}
