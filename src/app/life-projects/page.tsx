import { createClient } from "@/lib/supabase/server";
import { currentUserId } from "@/lib/calendar/model";
import { userTimezone } from "@/lib/calendar/load";
import { isMobileRequest } from "@/lib/device";
import { localNow } from "@/lib/time";
import { getProjects, weekStartOf } from "@/lib/days/model";
import { getWeeklyPlan, projectWeeks } from "@/lib/days/projects";
import ProjectsEditor from "@/components/days/ProjectsEditor";

export const dynamic = "force-dynamic";

const h = (m: number) => (m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);

/** Smarter days (BL-136): life projects with a rank and a weekly minimum, and the week's plan. */
export default async function LifeProjectsPage() {
  const supabase = await createClient();
  const userId = await currentUserId(supabase);
  if (!userId) return null;
  const tz = await userTimezone(supabase, userId);
  const today = localNow(tz).date;
  const weekStart = weekStartOf(today);
  const [projects, plan, weeks, mobile] = await Promise.all([
    getProjects(supabase, userId, { all: true }),
    getWeeklyPlan(supabase, userId, weekStart),
    projectWeeks(supabase, userId, today, tz),
    isMobileRequest(),
  ]);
  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-8 lg:py-9">
      <header>
        <h1 className="font-display text-3xl font-bold tracking-tight">Life projects</h1>
        <p className="mt-1 text-muted">
          Every project gets its weekly minimum; the rest of your time goes by rank. Hours count from the estimates of tasks you finish (S 15m · M 45m · L 90m+)
          plus timer minutes.
        </p>
      </header>
      {weeks.length > 0 && (
        <section className="card space-y-2 p-4">
          <h2 className="font-display text-lg font-bold">So far this week</h2>
          <ul className="space-y-1 text-sm">
            {weeks.map((w) => (
              <li key={w.project.id} className="flex justify-between gap-2">
                <span>{w.project.name}</span>
                <span className="tabular-nums text-muted">
                  {h(w.minutes)}
                  {w.target ? ` of ${h(w.target)}` : ""}
                  {w.short ? ` · ${h(w.short)} to go` : w.target ? " · ✓" : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ProjectsEditor projects={projects} week={{ weekStart, plan: plan?.plan ?? [], approved: plan?.approved ?? false }} readOnly={mobile} />
    </main>
  );
}
