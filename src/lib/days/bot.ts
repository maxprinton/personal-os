// Smarter days (BL-136) on Telegram (server only, admin client: every query filters by user_id).
//  · commands: /counter /covered /tired /late 30 /errand 45 /replan /night /plan /timer /latenight 23:30 /days
//  · buttons (verb "dy"): the 8:30 question, the night review, the Sunday plan, the timer, the 3-moves decision
//  · cron: the 8:30 question, the 20:45 review, the Sunday 9:00 plan, the reward, the re-plan after a block ends
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, formatMinutes, timeToMinutes } from "@/lib/time";
import type { Ctx } from "@/lib/bot/core";
import { btn, pk, upk, type Kb } from "@/lib/bot/tg";
import { commandArg, isOneOf } from "@/lib/bot/text";
import { getOccurrences } from "@/lib/calendar/model";
import type { HabitState } from "@/lib/calendar/types";
import { getDaysSettings, getProjects, getTemplates, isWeekend, pickTemplate, weekStartOf, type TemplateKind } from "@/lib/days/model";
import { applyLoaded } from "@/lib/days/templates";
import { afterBlockEnded, errand, fitToday, lateNight, pushTasks, runningLate, tired } from "@/lib/days/replan";
import { answerHabit, decideTask, finishReview, openReviewDate, reviewItems } from "@/lib/days/review";
import { protectedStatus } from "@/lib/days/protect";
import { approveWeek, getAnchorTypes, planText, runningTimer, startTimer, stopTimer, suggestWeek } from "@/lib/days/projects";

export type DaysCmd =
  | { kind: "counter" | "covered" | "tired" | "replan" | "review" | "plan" | "timer" | "help" | "awake" }
  | { kind: "late" | "errand"; minutes: number }
  | { kind: "latenight"; time: string };

const mins = (s: string, d: number) => {
  const n = parseInt(s, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(600, n) : d;
};

export function parseDaysCommand(text: string): DaysCmd | null {
  if (isOneOf(text, ["/counter", "counter", "/mostrador", "mostrador", "estoy en el mostrador"])) return { kind: "counter" };
  if (isOneOf(text, ["/covered", "covered", "/cubierto", "cubierto", "ya llego", "llego mi tio"])) return { kind: "covered" };
  if (isOneOf(text, ["/tired", "tired", "/cansado", "cansado", "estoy cansado", "im tired"])) return { kind: "tired" };
  if (isOneOf(text, ["/replan", "replan", "/replanear"])) return { kind: "replan" };
  if (isOneOf(text, ["/night", "/nightreview", "/noche", "/revisionnoche"])) return { kind: "review" };
  if (isOneOf(text, ["/plan", "/weekplan", "/plansemana"])) return { kind: "plan" };
  if (isOneOf(text, ["/timer", "/temporizador", "timer"])) return { kind: "timer" };
  if (isOneOf(text, ["/days", "/dias"])) return { kind: "help" };
  if (isOneOf(text, ["/awake", "/despierto", "still awake", "sigo despierto"])) return { kind: "awake" };
  const late = commandArg(text, ["/late", "/tarde", "running late", "voy tarde"]);
  if (late !== null) return { kind: "late", minutes: mins(late, 30) };
  const er = commandArg(text, ["/errand", "/mandado", "/diligencia"]);
  if (er !== null) return { kind: "errand", minutes: mins(er, 30) };
  const ln = commandArg(text, ["/latenight", "/trasnochar", "late night"]);
  if (ln !== null) {
    const m = /^(\d{1,2})(?::?(\d{2}))?$/.exec(ln.trim());
    const hh = m ? Number(m[1]) : 23;
    const mm = m?.[2] ? Number(m[2]) : 0;
    return { kind: "latenight", time: `${String(hh % 24).padStart(2, "0")}:${String(mm % 60).padStart(2, "0")}` };
  }
  return null;
}

const HELP = [
  "🧭 Smarter days",
  "/counter — I'm at the counter now (applies your counter template from now)",
  "/covered — someone is at the counter (back to your covered template)",
  "/tired — low-energy template from now (protected items only, 5-minute versions)",
  "/late 30 — running 30 min late: re-plan with less time",
  "/errand 45 — an errand of 45 min from now",
  "/replan — check that today's tasks fit, push what doesn't",
  "/night — tonight's review · /plan — this week's priorities",
  "/timer — start/stop the channel timer · /latenight 23:30 — sleep later tonight",
  "/awake — still awake (you fall asleep about 5 min after your last tap)",
].join("\n");

async function switchKind(c: Ctx, kind: TemplateKind) {
  const tpl = pickTemplate(await getTemplates(c.admin, c.userId), kind, c.today);
  if (!tpl) return `You don't have a ${kind} template for ${isWeekend(c.today) ? "weekends" : "weekdays"} yet. Make one in Day templates.`;
  const r = await applyLoaded(c.admin, c.userId, tpl, { date: c.today, today: c.today, nowMin: c.nowMin, source: "telegram" });
  return r.error ?? `✅ ${r.notice}`;
}

export async function handleDaysCommand(c: Ctx, cmd: DaysCmd): Promise<{ text: string; kb?: Kb }> {
  if (!(await getDaysSettings(c.admin, c.userId)).enabled && cmd.kind !== "help") {
    return { text: "Smarter days is off. Turn it on in Personal OS → Day templates." };
  }
  switch (cmd.kind) {
    case "help":
      return { text: HELP };
    case "counter":
      return { text: await switchKind(c, "counter") };
    case "covered":
      return { text: await switchKind(c, "covered") };
    case "tired": {
      const r = await tired(c.admin, c.userId, c.today, c.nowMin, "telegram");
      return { text: r.error ?? `🪫 ${r.notice}` };
    }
    case "late": {
      const r = await runningLate(c.admin, c.userId, c.today, c.nowMin, cmd.minutes);
      return { text: r.error ?? `⏰ ${r.notice}` };
    }
    case "errand": {
      const r = await errand(c.admin, c.userId, c.today, c.nowMin, cmd.minutes);
      return { text: r.error ?? `🛵 ${r.notice}` };
    }
    case "replan": {
      const r = await fitToday(c.admin, c.userId, c.today, c.nowMin);
      return { text: r.error ?? `🔁 ${r.notice}` };
    }
    case "latenight": {
      const r = await lateNight(c.admin, c.userId, c.today, cmd.time);
      return { text: r.error ?? `🌙 ${r.notice}` };
    }
    case "awake": {
      const { setBed } = await import("@/lib/bot/day");
      const note = await setBed(c, (c.nowMin + 5) % 1440);
      return { text: `😴 Still awake noted: you fall asleep about 5 min after your last tap. ${note}`, kb: [[btn("😴 Still awake", "df:a")]] };
    }
    case "timer":
      return timerView(c);
    case "review": {
      const date = (await openReviewDate(c.admin, c.userId, c.today, c.nowMin)) ?? c.today;
      return reviewView(c.admin, c.userId, date);
    }
    case "plan": {
      const week = weekStartOf(c.today);
      const s = await suggestWeek(c.admin, c.userId, week);
      return { text: planText(s, week), kb: [[btn("✅ Approve", `dy:pa:${week.replace(/-/g, "")}`)]] };
    }
  }
}

async function timerView(c: Ctx): Promise<{ text: string; kb?: Kb }> {
  const [run, projects] = await Promise.all([runningTimer(c.admin, c.userId), getProjects(c.admin, c.userId)]);
  const timed = projects.filter((p) => p.protect_rule === "minutes");
  if (!timed.length) return { text: "No project uses the timer yet. In Life projects, set one to “Timer minutes”." };
  if (run) {
    const p = projects.find((x) => x.id === run.project_id);
    const m = Math.round((Date.now() - Date.parse(run.started_at)) / 60000);
    return { text: `⏱ ${p?.name ?? "Timer"} running: ${m} min.`, kb: [[btn("⏹ Stop", `dy:t:${pk(run.project_id)}`)]] };
  }
  return { text: "⏱ Start a timer:", kb: timed.map((p) => [btn(`▶ ${p.name}`, `dy:t:${pk(p.id)}`)]) };
}

const STATE_ICON: Record<string, string> = { done: "✓", skipped: "⏭", missed: "✗" };

export async function reviewView(sb: SupabaseClient, userId: string, date: string): Promise<{ text: string; kb: Kb }> {
  const { habits, moved } = await reviewItems(sb, userId, date);
  const lines = [`🌙 Night review · ${date}`, "Be honest: ✗ is fine. Unanswered ones count as not done when you finish.", ""];
  const kb: Kb = [];
  for (const x of habits.slice(0, 20)) {
    lines.push(`${x.state ? STATE_ICON[x.state] : "•"} ${x.name} (${x.block} ${x.time})`);
    const d = (s: string) => `dy:h:${pk(x.habitId)}:${pk(x.occurrenceId)}:${s}`;
    kb.push([btn(`✓ ${x.name}`, d("d")), btn("⏭", d("s")), btn("✗", d("m"))]);
  }
  if (!habits.length) lines.push("No habits on this day.");
  if (moved.length) {
    lines.push("", "Moved 3+ times, decide:");
    for (const t of moved.slice(0, 5)) {
      lines.push(`• ${t.title} (moved ${t.moved}×)`);
      kb.push([btn(`📅 Tomorrow: ${t.title}`, `dy:mt:${pk(t.id)}`), btn("🗄 Archive", `dy:ar:${pk(t.id)}`)]);
    }
  }
  kb.push([btn("✅ Finish review", `dy:rf:${date.replace(/-/g, "")}`)]);
  return { text: lines.join("\n"), kb };
}

const unpackDay = (s: string) => (/^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : null);

/** Button taps with verb "dy". Returns the toast text and, optionally, a new text/keyboard for the message. */
export async function daysCallback(c: Ctx, parts: string[]): Promise<{ toast: string; edit?: { text: string; kb: Kb } }> {
  const [, a = "", b = "", d = "", e = ""] = parts;
  switch (a) {
    case "q": {
      if (b === "y") return { toast: "Covered: your day stays as planned.", edit: { text: "✅ Someone is at the counter. Your day stays as planned.", kb: [] } };
      const t = await switchKind(c, "counter");
      return { toast: t.slice(0, 190), edit: { text: `🏪 ${t}\nIf they arrive later, send /covered.`, kb: [] } };
    }
    case "h": {
      const habitId = upk(b);
      const occId = upk(d);
      const state = ({ d: "done", s: "skipped", m: "missed" } as Record<string, HabitState>)[e];
      if (!habitId || !occId || !state) return { toast: "This button has expired." };
      const date = (await openReviewDate(c.admin, c.userId, c.today, c.nowMin)) ?? c.today;
      const { data: occ } = await c.admin.from("block_occurrences").select("date").eq("id", occId).eq("user_id", c.userId).maybeSingle();
      const day = (occ?.date as string | undefined) ?? date;
      await answerHabit(c.admin, c.userId, { habitId, occurrenceId: occId, date: day, state, today: c.today, source: "telegram" });
      return { toast: "Saved.", edit: await reviewView(c.admin, c.userId, day) };
    }
    case "rf": {
      const date = unpackDay(b) ?? c.today;
      const r = await finishReview(c.admin, c.userId, date, c.today, "telegram");
      if (r.error) return { toast: r.error };
      return {
        toast: "Review saved.",
        edit: {
          text: `🌙 Review of ${date} saved.${r.missed ? ` ${r.missed} not done.` : ""} Good night. If you are still up later, tap 😴 Still awake.`,
          kb: [[btn("😴 Still awake", "df:a")]],
        },
      };
    }
    case "pa": {
      const week = unpackDay(b);
      if (!week) return { toast: "This button has expired." };
      const r = await approveWeek(c.admin, c.userId, week);
      return { toast: r.error ?? "Week approved." };
    }
    case "t": {
      const projectId = upk(b);
      if (!projectId) return { toast: "This button has expired." };
      const run = await runningTimer(c.admin, c.userId);
      if (run?.project_id === projectId) {
        const s = await stopTimer(c.admin, c.userId);
        return { toast: `Stopped: ${s?.minutes ?? 0} min.`, edit: await timerView(c).then((v) => ({ text: v.text, kb: v.kb ?? [] })) };
      }
      await startTimer(c.admin, c.userId, projectId, c.today);
      return { toast: "Timer started.", edit: await timerView(c).then((v) => ({ text: v.text, kb: v.kb ?? [] })) };
    }
    case "mt":
    case "ar": {
      const taskId = upk(b);
      if (!taskId) return { toast: "This button has expired." };
      const r = await decideTask(c.admin, c.userId, a === "ar" ? { taskId, action: "archive" } : { taskId, action: "date", date: addDays(c.today, 1) });
      return { toast: r.error ?? (a === "ar" ? "Archived." : "Moved to tomorrow.") };
    }
    case "mv": {
      const ids = parts.slice(2).map((x) => upk(x)).filter((x): x is string => Boolean(x));
      const n = await pushTasks(c.admin, c.userId, ids, c.today);
      return { toast: `${n} moved.` };
    }
  }
  return { toast: "This button has expired." };
}

// ---- Cron ------------------------------------------------------------------------------------------------------

type CronUser = { user_id: string; telegram_chat_id: number; timezone: string };
type Send = (text: string, kb?: Kb) => Promise<void>;
type Claim = (kind: string, ref: string) => Promise<boolean>;

const WINDOW = 60;

/** Everything Smarter days sends by itself. Errors never stop the rest of the cron. */
export async function runDaysCron(admin: SupabaseClient, s: CronUser, now: { date: string; minutes: number }, send: Send, claim: Claim) {
  const set = await getDaysSettings(admin, s.user_id);
  if (!set.enabled) return 0;
  let sent = 0;
  const due = (t: string) => {
    const at = timeToMinutes(t);
    return now.minutes >= at && now.minutes < at + WINDOW;
  };
  const free = await isFree(admin, s.user_id, now.date);

  // 8:30: is the uncle (weekday) / cousin (weekend) in? No = counter template. No answer = the covered day stays.
  if (!free && due(set.questionTime) && (await claim("dayq", now.date))) {
    const who = isWeekend(now.date) ? "cousin" : "uncle";
    await send(`🏪 Is your ${who} in today?`, [[btn("✅ Yes, covered", "dy:q:y"), btn("🏪 No, I'm at the counter", "dy:q:n")]]);
    sent++;
  }

  // 20:45: the night review
  if (!free && due(set.reviewTime) && (await claim("review", now.date))) {
    const v = await reviewView(admin, s.user_id, now.date);
    await send(v.text, v.kb);
    sent++;
  }

  // Sunday 9:00: next week's suggested priorities
  if (new Date(`${now.date}T12:00:00Z`).getUTCDay() === 0 && due(set.planTime) && (await claim("weekplan", now.date))) {
    const week = addDays(now.date, 1);
    const plan = await suggestWeek(admin, s.user_id, week);
    await send(planText(plan, week), [[btn("✅ Approve", `dy:pa:${week.replace(/-/g, "")}`)]]);
    sent++;
  }

  // The reward: all protected items done (once a day)
  if (!free && now.minutes >= 6 * 60) {
    const p = await protectedStatus(admin, s.user_id, now.date, s.timezone);
    if (p.allDone && (await claim("reward", now.date))) {
      await send("🎉 Protected done for today. Free time is yours: guilt-free rest, games or YouTube, or a treat from your Fun money.");
      sent++;
    }
  }

  // A non-anchor block ended (last 20 min) with open tasks: re-plan automatically
  if (!free) {
    const [occs, anchors] = await Promise.all([getOccurrences(admin, s.user_id, now.date, now.date), getAnchorTypes(admin, s.user_id)]);
    for (const o of occs) {
      if (o.date !== now.date || o.status === "cancelled" || o.status === "free_day" || anchors.has(o.block_type_id)) continue;
      const end = timeToMinutes(o.end_time.slice(0, 5));
      if (end <= timeToMinutes(o.start_time.slice(0, 5))) continue; // overnight: handled by the end of the day
      if (now.minutes < end || now.minutes >= end + 20) continue;
      if (!(await claim("replan", o.id))) continue;
      const line = await afterBlockEnded(admin, s.user_id, now.date, now.minutes, o.id);
      if (line) {
        await send(line);
        sent++;
      }
    }
  }
  return sent;
}

async function isFree(admin: SupabaseClient, userId: string, date: string) {
  const { data } = await admin
    .from("free_days")
    .select("id")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .lte("from_date", date)
    .gte("to_date", date)
    .limit(1);
  return Boolean(data?.length);
}

/** With Smarter days on, Telegram's "before" and "block ended" messages are only for anchors (alarm fatigue). */
export async function quietBlocks(admin: SupabaseClient, userId: string) {
  const set = await getDaysSettings(admin, userId);
  if (!set.enabled) return null;
  return getAnchorTypes(admin, userId);
}

export function formatAt(m: number) {
  return formatMinutes(m % 1440);
}
