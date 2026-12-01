// The night, with no sleep block (user decision, 1 Dec 2026). Pure: browser and server.
// The night starts at the end of the day's last block if that is 21:00 or later (otherwise at 21:00), and ends at the
// next day's first block. Overnight blocks (old sleep blocks of past days) are the night itself and are ignored.
import { timeToMinutes } from "@/lib/time";

export const NIGHT_FROM = 21 * 60;
/** When the next morning is unknown (no blocks loaded): 6:00. */
export const DEFAULT_MORNING = 6 * 60;

type Occ = { date: string; start_time: string; end_time: string; status: string };

function dayBlocks(occs: Occ[], date: string) {
  return occs
    .filter((o) => o.date === date && o.status !== "cancelled" && o.status !== "free_day")
    .map((o) => ({ s: timeToMinutes(o.start_time.slice(0, 5)), e: timeToMinutes(o.end_time.slice(0, 5)) }))
    .filter((b) => b.e > b.s); // overnight blocks are the night itself
}

/** Minute of `date` when its night starts. */
export function nightStart(occs: Occ[], date: string) {
  const last = dayBlocks(occs, date).reduce((m, b) => Math.max(m, b.e), 0);
  return last >= NIGHT_FROM ? last : NIGHT_FROM;
}

/** Minute of `date` when its first block starts (null = no blocks). */
export function morningStart(occs: Occ[], date: string) {
  const blocks = dayBlocks(occs, date);
  return blocks.length ? blocks.reduce((m, b) => Math.min(m, b.s), 1440) : null;
}

/** The night after `date`, in minutes from `date`'s midnight: [start, end) (end > 1440). */
export function nightAfter(occs: Occ[], date: string, nextDate: string): [number, number] {
  return [nightStart(occs, date), 1440 + (morningStart(occs, nextDate) ?? DEFAULT_MORNING)];
}

/**
 * Is it sleep time right now? Before today's first block (last night) or after tonight's night starts.
 * wakeAt = minute of the next first block (on its own day); bedAt = when tonight started (null for last night).
 */
export function nightNow(occs: Occ[], today: string, tomorrow: string, nowMin: number) {
  const firstToday = morningStart(occs, today) ?? DEFAULT_MORNING;
  if (nowMin < firstToday) return { asleep: true, wakeAt: firstToday, minutesLeft: firstToday - nowMin, bedAt: null as number | null };
  const start = nightStart(occs, today);
  if (nowMin >= start) {
    const wake = morningStart(occs, tomorrow) ?? DEFAULT_MORNING;
    return { asleep: true, wakeAt: wake, minutesLeft: 1440 - nowMin + wake, bedAt: start };
  }
  return { asleep: false, wakeAt: firstToday, minutesLeft: 0, bedAt: start };
}
