// Urges add-on (BL-141): this week against the weekly limit, the last 8 weeks, top triggers, what helps,
// the log, and a form that asks the same questions as the bot's /urge.
import { createClient } from "@/lib/supabase/server";
import { getSettings } from "@/lib/agenda";
import { currentUserId } from "@/lib/calendar/model";
import { addDays, localNow, minutesToTime } from "@/lib/time";
import Section from "@/components/ui/Section";
import { DeleteUrge, LogUrgeForm, UrgeSettingsForm } from "@/components/urges/UrgeForms";
import { counts, HELPED_LABEL, loadSettings, ranked, URGE_COLUMNS, USED_LABEL, weekLine, weekOf, weekStats, whatHelps, whenLabel, type Urge } from "@/lib/urges/model";

export const dynamic = "force-dynamic";
export const metadata = { title: "Urges · Personal OS" };

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "danger" | "success" }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-3 shadow-card">
      <p className="text-xs text-muted">{label}</p>
      <p className={`text-2xl font-semibold tabular-nums ${tone === "danger" ? "text-danger" : tone === "success" ? "text-success" : ""}`}>{value}</p>
      {sub && <p className="text-xs text-faint">{sub}</p>}
    </div>
  );
}

export default async function UrgesPage() {
  const supabase = await createClient();
  const userId = await currentUserId(supabase);
  if (!userId) return null;
  const { timezone } = await getSettings(supabase);
  const now = localNow(timezone);
  const settings = await loadSettings(supabase, userId);
  const thisWeek = weekOf(now.date, timezone);
  const first = weekOf(addDays(thisWeek.from, -7 * 7), timezone);

  const { data, error } = await supabase
    .from("urges")
    .select(URGE_COLUMNS)
    .is("deleted_at", null)
    .gte("happened_at", first.fromUtc)
    .order("happened_at", { ascending: false })
    .limit(2000);
  const missing = error?.code === "42P01";
  const all = ((data ?? []) as unknown as Urge[]).filter(counts);
  const inWeek = (u: Urge, w: { fromUtc: string; toUtc: string }) => u.happened_at >= w.fromUtc && u.happened_at < w.toUtc;
  const week = all.filter((u) => inWeek(u, thisWeek));
  const stats = weekStats(week, settings.weekly_limit);
  const last30 = all.filter((u) => u.happened_at >= new Date(Date.now() - 30 * 86400_000).toISOString());

  const weeks = Array.from({ length: 8 }, (_, i) => {
    const w = weekOf(addDays(first.from, i * 7), timezone);
    const rows = all.filter((u) => inWeek(u, w));
    return { from: w.from, used: rows.filter((u) => u.used === "yes").length, resisted: rows.filter((u) => u.used === "no").length };
  });
  const peak = Math.max(1, settings.weekly_limit ?? 0, ...weeks.map((w) => w.used + w.resisted));
  const triggers = ranked(last30.map((u) => u.trigger)).slice(0, 5);
  const moods = ranked(last30.map((u) => u.mood)).slice(0, 4);
  const helps = whatHelps(last30);

  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Urges</h1>
        <p className="text-sm text-muted">A private log. On Telegram send /urge and answer with the buttons, or log one here.</p>
      </div>

      {missing && <p className="rounded-md border border-warning p-3 text-sm text-warning">The Urges tables are not in the database yet (migration 0092).</p>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          label="Used this week"
          value={settings.weekly_limit === null ? String(stats.used) : `${stats.used} / ${settings.weekly_limit}`}
          sub={settings.weekly_limit === null ? "No limit set" : stats.over ? "Over the limit" : `${stats.left} left`}
          tone={stats.over ? "danger" : undefined}
        />
        <Stat label="Resisted this week" value={String(stats.resisted)} tone={stats.resisted ? "success" : undefined} />
        <Stat label="Logged this week" value={String(stats.entries)} />
        <Stat label="Average strength" value={stats.avg === null ? "–" : String(stats.avg)} sub="1 to 10" />
      </div>
      <p className="text-sm text-muted">{weekLine(stats)}</p>

      <Section title="Last 8 weeks">
        <div className="space-y-1.5">
          {weeks.map((w) => (
            <div key={w.from} className="flex items-center gap-3 text-xs">
              <span className="w-14 shrink-0 text-faint tabular-nums">{w.from.slice(5)}</span>
              <div className="relative h-4 flex-1 rounded bg-subtle">
                <div className="absolute inset-y-0 left-0 flex">
                  <div className="h-4 rounded-l bg-danger/70" style={{ width: `${(w.used / peak) * 100}%`, minWidth: w.used ? 4 : 0 }} />
                  <div className="h-4 bg-success/60" style={{ width: `${(w.resisted / peak) * 100}%`, minWidth: w.resisted ? 4 : 0 }} />
                </div>
                {settings.weekly_limit !== null && <div className="absolute inset-y-0 w-px bg-fg/60" style={{ left: `${(settings.weekly_limit / peak) * 100}%` }} title="Weekly limit" />}
              </div>
              <span className="w-24 shrink-0 text-muted tabular-nums">{w.used} used · {w.resisted} not</span>
            </div>
          ))}
          <p className="pt-1 text-xs text-faint">Red: used · green: resisted{settings.weekly_limit !== null ? " · line: your weekly limit" : ""}.</p>
        </div>
      </Section>

      <div className="grid gap-6 sm:grid-cols-2">
        <Section title="Top triggers" className="min-w-0">
          {triggers.length ? (
            <ul className="space-y-1 text-sm">
              {triggers.map((t) => (
                <li key={t.label} className="flex justify-between gap-3"><span>{t.label}</span><span className="text-muted tabular-nums">{t.n}</span></li>
              ))}
            </ul>
          ) : <p className="text-sm text-faint">Nothing logged in the last 30 days.</p>}
          {moods.length > 0 && <p className="mt-2 text-xs text-faint">Most common moods: {moods.map((m) => `${m.label} (${m.n})`).join(", ")}</p>}
        </Section>
        <Section title="What helps" className="min-w-0">
          {helps.length ? (
            <ul className="space-y-1 text-sm">
              {helps.map((h) => (
                <li key={h.label} className="flex justify-between gap-3">
                  <span>{h.label}</span>
                  <span className="text-muted tabular-nums">helped {h.helpedPct}% · no use {h.noUsePct}% · {h.tries}×</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-faint">Try an alternative and say if it helped — this fills in.</p>}
        </Section>
      </div>

      <Section title="Log an urge">
        <LogUrgeForm today={now.date} nowTime={minutesToTime(now.minutes)} />
      </Section>

      <Section title="Log · last 30 days" count={last30.length}>
        {last30.length ? (
          <ul className="divide-y divide-line">
            {last30.map((u) => (
              <li key={u.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <p>
                    <span className="font-medium tabular-nums">{u.strength}/10</span>
                    <span className={u.used === "yes" ? "text-danger" : u.used === "no" ? "text-success" : "text-muted"}> · {u.used ? USED_LABEL[u.used] : "—"}</span>
                    {u.trigger && <span> · {u.trigger}</span>}
                    {u.mood && <span className="text-muted"> · {u.mood}</span>}
                  </p>
                  {(u.instead || u.note) && (
                    <p className="text-xs text-muted">
                      {u.instead && (u.used === "yes"
                        ? <>{u.instead === "Nothing" ? "Didn't try anything first" : `Tried first: ${u.instead}`}</>
                        : <>{u.instead}{u.helped ? ` (${HELPED_LABEL[u.helped].toLowerCase()})` : ""}</>)}
                      {u.instead && u.note ? " · " : ""}
                      {u.note}
                    </p>
                  )}
                  <p className="text-xs text-faint">{whenLabel(u.happened_at, timezone)}{u.status === "draft" ? " · unfinished" : ""}</p>
                </div>
                <DeleteUrge id={u.id} />
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-faint">Nothing yet. Send /urge to the bot the next time one comes.</p>}
      </Section>

      <Section title="Settings">
        <UrgeSettingsForm settings={settings} />
        <p className="mt-2 text-xs text-faint">The limit counts the times you used, Monday to Sunday. Adjust it with your doctor — it's a guide, not a judgment.</p>
      </Section>
    </main>
  );
}
