// Backdated entries vs the real balance (migration 0089, decided 6 Dec 2026). Server only.
// An account's balance = its latest real balance + everything that counts after it. An expense, income or
// transfer dated BEFORE that real balance is left out, which is right only if the money was already in it.
// So the app asks: "was this already in that real balance?".
//   yes → nothing changes (counted inside the real balance)
//   no  → balance_at = now: the entry keeps its date for reports, the balance counts it from now
// Works with the signed-in client (RLS) and the admin client (Telegram): every query filters by user_id.
import type { SupabaseClient } from "@supabase/supabase-js";
import { utcToLocal } from "@/lib/time";

/** One account whose latest real balance was set at or after the entry's date. */
export type BackdatedHit = { accountId: string; accountName: string; setAt: string; label: string };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 6, 3:10 PM" in the user's timezone. */
export function shortMoment(iso: string, tz: string) {
  const { date, minutes } = utcToLocal(iso, tz);
  const [, m, d] = date.split("-").map(Number);
  const h = Math.floor(minutes / 60);
  const min = String(minutes % 60).padStart(2, "0");
  return `${MONTHS[m - 1]} ${d}, ${h % 12 || 12}:${min} ${h < 12 ? "AM" : "PM"}`;
}

/** "Dec 5" for a YYYY-MM-DD date. */
export function shortDate(date: string) {
  const [, m, d] = date.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

/**
 * The accounts (of `accountIds`) whose latest real balance is at or after `occurredAt`, i.e. where an entry
 * dated `occurredAt` would be left out of the balance. Empty = nothing to ask.
 */
export async function backdatedHits(
  sb: SupabaseClient,
  userId: string,
  accountIds: (string | null | undefined)[],
  occurredAt: string,
  tz: string
): Promise<BackdatedHit[]> {
  const ids = [...new Set(accountIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return [];
  const [{ data: snaps }, { data: accs }] = await Promise.all([
    sb.from("balance_snapshots").select("account_id,recorded_at").eq("user_id", userId).in("account_id", ids).is("deleted_at", null),
    sb.from("accounts").select("id,name").eq("user_id", userId).in("id", ids),
  ]);
  const latest = new Map<string, string>();
  for (const s of (snaps ?? []) as { account_id: string; recorded_at: string }[]) {
    const cur = latest.get(s.account_id);
    if (!cur || s.recorded_at > cur) latest.set(s.account_id, s.recorded_at);
  }
  const names = new Map(((accs ?? []) as { id: string; name: string }[]).map((a) => [a.id, a.name]));
  const at = new Date(occurredAt).getTime();
  return ids
    .filter((id) => latest.has(id) && new Date(latest.get(id)!).getTime() >= at)
    .map((id) => ({ accountId: id, accountName: names.get(id) ?? "Account", setAt: latest.get(id)!, label: shortMoment(latest.get(id)!, tz) }));
}

/** "Produbanco (set Dec 6, 3:10 PM)" / "Produbanco (…) and Pichincha (…)". */
export function hitsText(hits: BackdatedHit[]) {
  const parts = hits.map((h) => `${h.accountName} (set ${h.label})`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}

type Entity = "transaction" | "transfer";
const TABLE: Record<Entity, string> = { transaction: "transactions", transfer: "transfers" };

/** For an entry already saved (Telegram): what to ask, or null when its date is not before any real balance. */
export async function backdatedQuestion(sb: SupabaseClient, userId: string, entity: Entity, id: string, tz: string) {
  const cols = entity === "transfer" ? "occurred_at,balance_at,from_account_id,to_account_id" : "occurred_at,balance_at,account_id";
  const { data } = await sb.from(TABLE[entity]).select(cols).eq("id", id).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  const row = data as { occurred_at: string; balance_at: string | null; account_id?: string | null; from_account_id?: string; to_account_id?: string } | null;
  if (!row || row.balance_at) return null;
  const hits = await backdatedHits(sb, userId, [row.account_id, row.from_account_id, row.to_account_id], row.occurred_at, tz);
  if (hits.length === 0) return null;
  const day = shortDate(utcToLocal(row.occurred_at, tz).date);
  return {
    hits,
    text:
      `⚠️ This is dated ${day}, before the real balance you set for ${hitsText(hits)}.\n\n` +
      `Was it already in that balance? If not, it won't change the balance until you tap "Count it".\n` +
      `(No answer = it stays as already in the balance.)`,
  };
}

/** "Not in the real balance yet": the balance counts the entry from now. Safe to tap twice (the first one wins). */
export async function countFromNow(sb: SupabaseClient, userId: string, entity: Entity, id: string) {
  const { data, error } = await sb
    .from(TABLE[entity])
    .update({ balance_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .is("balance_at", null)
    .select("id");
  if (error) return false;
  if (data?.length) return true;
  const { data: row } = await sb.from(TABLE[entity]).select("balance_at").eq("id", id).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  return Boolean(row?.balance_at);
}
