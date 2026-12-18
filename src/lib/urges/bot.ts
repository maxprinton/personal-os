// Urges add-on (BL-141) on Telegram (server only, admin client: every query filters by user_id).
//  · /urge starts a check-in that asks one thing at a time with buttons, editing the same message:
//    strength → used? → trigger → mood → what I did instead → did it help? → optional note (typed or voice).
//  · "Not yet" on "Did you use?": the bot checks back 15 minutes later ("Did it pass?").
//  · /urges shows this week against the weekly limit, the top triggers and what helps.
//  · cron: the evening check-in ("Any urges today you didn't log?") and the 15-minute follow-ups.
// Buttons use the verb "ug". Neutral wording on purpose: nothing here names a substance.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Ctx } from "@/lib/bot/core";
import { ask, btn, pk, remember, upk, type Kb } from "@/lib/bot/tg";
import { isOneOf } from "@/lib/bot/text";
import { timeToMinutes } from "@/lib/time";
import {
  FOLLOWUP_MINUTES, HELPED_LABEL, INSTEAD, loadSettings, loadWeek, MOODS, ranked, TRIGGERS, URGE_COLUMNS, USED_LABEL,
  weekLine, weekStats, whatHelps, whenLabel, type Helped, type Urge, type Used,
} from "@/lib/urges/model";

export type UrgeCmd = { kind: "start" | "view" };

export function parseUrgeCommand(text: string): UrgeCmd | null {
  if (isOneOf(text, ["/urge", "urge", "/impulso", "impulso"])) return { kind: "start" };
  if (isOneOf(text, ["/urges", "urges", "/impulsos", "impulsos"])) return { kind: "view" };
  return null;
}

type View = { text: string; kb: Kb };
export type UrgeResult = { toast: string; edit?: View };

const cancelRow = (p: string): Kb => [[btn("✖ Cancel", `ug:x:${p}`)]];
const pairs = (items: readonly string[], verb: string, p: string, per = 2): Kb => {
  const rows: Kb = [];
  for (let i = 0; i < items.length; i += per) rows.push(items.slice(i, i + per).map((label, j) => btn(label, `ug:${verb}:${p}:${i + j}`)));
  return rows;
};

/** The answers so far, one short line ("Strength 7 · Didn't use · Boredom"). */
function soFar(u: Urge) {
  const parts: string[] = [];
  if (u.strength !== null) parts.push(`Strength ${u.strength}`);
  if (u.used) parts.push(USED_LABEL[u.used]);
  if (u.trigger) parts.push(u.trigger);
  if (u.mood) parts.push(u.mood);
  if (u.instead) {
    // After "Yes" the question was "Did you try anything first?"
    if (u.used === "yes") parts.push(u.instead === "Nothing" ? "Didn't try anything first" : `Tried first: ${u.instead}`);
    else parts.push(u.instead === "Nothing" ? "Did nothing else" : u.instead);
  }
  if (u.helped) parts.push(HELPED_LABEL[u.helped]);
  return parts.join(" · ");
}

function header(u: Urge, tz: string) {
  const line = soFar(u);
  return `🌊 Urge · ${whenLabel(u.happened_at, tz)}${line ? `\n${line}` : ""}`;
}

/** The next question for an entry, from what it already has. null = everything answered. */
function nextStep(u: Urge, tz: string): View | null {
  const p = pk(u.id);
  const h = header(u, tz);
  if (u.strength === null) {
    return {
      text: `${h}\n\nHow strong is it, from 1 to 10?`,
      kb: [
        [1, 2, 3, 4, 5].map((n) => btn(String(n), `ug:s:${p}:${n}`)),
        [6, 7, 8, 9, 10].map((n) => btn(String(n), `ug:s:${p}:${n}`)),
        ...cancelRow(p),
      ],
    };
  }
  if (!u.used) {
    return {
      text: `${h}\n\nDid you use?`,
      kb: [[btn("No", `ug:u:${p}:n`), btn("Not yet", `ug:u:${p}:w`), btn("Yes", `ug:u:${p}:y`)], ...cancelRow(p)],
    };
  }
  if (!u.trigger) return { text: `${h}\n\nWhat set it off?`, kb: [...pairs(TRIGGERS, "t", p), ...cancelRow(p)] };
  if (!u.mood) return { text: `${h}\n\nHow do you feel right now?`, kb: [...pairs(MOODS, "m", p, 3), ...cancelRow(p)] };
  if (!u.instead) {
    if (u.used === "yes") {
      // You used: no "instead" — what you tried before (if anything) shows which alternatives don't hold up
      const tried = INSTEAD.map((label) => (label === "Nothing" ? "Didn't try anything" : label));
      return { text: `${h}\n\nDid you try anything first?`, kb: [...pairs(tried, "i", p), ...cancelRow(p)] };
    }
    return { text: `${h}\n\nWhat did you do instead?`, kb: [...pairs(INSTEAD, "i", p), ...cancelRow(p)] };
  }
  if (u.used !== "yes" && u.instead !== "Nothing" && !u.helped) {
    return {
      text: `${h}\n\nDid it help?`,
      kb: [[btn("Yes", `ug:h:${p}:y`), btn("A bit", `ug:h:${p}:b`), btn("No", `ug:h:${p}:n`)], ...cancelRow(p)],
    };
  }
  return null;
}

async function getUrge(c: Ctx, id: string): Promise<Urge | null> {
  const { data } = await c.admin.from("urges").select(URGE_COLUMNS).eq("user_id", c.userId).eq("id", id).is("deleted_at", null).maybeSingle();
  return (data as unknown as Urge | null) ?? null;
}

async function patch(c: Ctx, id: string, fields: Record<string, unknown>): Promise<Urge | null> {
  const { data } = await c.admin
    .from("urges")
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("user_id", c.userId)
    .eq("id", id)
    .select(URGE_COLUMNS)
    .maybeSingle();
  return (data as unknown as Urge | null) ?? null;
}

/** The note question, or the finish when the note was already asked. */
function noteStep(u: Urge, tz: string): View {
  const p = pk(u.id);
  return { text: `${header(u, tz)}\n\nWant to add a note? (type it or send a voice note)`, kb: [[btn("✍️ Add a note", `ug:n:${p}`), btn("Skip", `ug:k:${p}`)]] };
}

async function finished(c: Ctx, u: Urge): Promise<View> {
  const s = await loadSettings(c.admin, c.userId);
  const week = weekStats(await loadWeek(c.admin, c.userId, c.today, c.tz), s.weekly_limit);
  const waiting = u.used === "waiting" ? `\n⏳ I'll check back in ${FOLLOWUP_MINUTES} minutes.` : "";
  return { text: `✅ Saved.\n${header(u, c.tz)}${u.note ? `\n📝 ${u.note}` : ""}\n\n${weekLine(week)}${waiting}`, kb: [] };
}

/** /urge: a new entry and its first question. */
export async function startUrge(c: Ctx): Promise<View> {
  const { data, error } = await c.admin
    .from("urges")
    .insert({ user_id: c.userId, source: "telegram" })
    .select(URGE_COLUMNS)
    .single();
  if (error || !data) return { text: "Sorry, I couldn't start that. Try again in a minute.", kb: [] };
  return nextStep(data as unknown as Urge, c.tz) as View;
}

/** /urges: this week at a glance. */
export async function urgesView(c: Ctx): Promise<View> {
  const s = await loadSettings(c.admin, c.userId);
  const rows = await loadWeek(c.admin, c.userId, c.today, c.tz);
  const week = weekStats(rows, s.weekly_limit);
  const lines = [`🌊 Urges · this week`, weekLine(week)];
  if (week.avg !== null) lines.push(`Logged: ${week.entries} · average strength ${week.avg}`);
  const top = ranked(rows.map((u) => u.trigger)).slice(0, 3);
  if (top.length) lines.push("", "Top triggers:", ...top.map((t) => `• ${t.label} (${t.n})`));
  const helps = whatHelps(rows).slice(0, 3);
  if (helps.length) lines.push("", "What helps:", ...helps.map((h) => `• ${h.label}: helped ${h.helpedPct}% (${h.tries}×)`));
  if (!week.entries) lines.push("", "Nothing logged this week yet.");
  if (s.weekly_limit === null) lines.push("", "No weekly limit set yet — set it on the Urges page in Personal OS.");
  return { text: lines.join("\n"), kb: [[btn("🌊 Log an urge", "ug:go")]] };
}

/** Every "ug" button. */
export async function urgesCallback(c: Ctx, parts: string[]): Promise<UrgeResult> {
  const [, kind = "", packed = "", val = ""] = parts;
  if (kind === "go") {
    const v = await startUrge(c);
    return { toast: "New urge", edit: v };
  }
  if (kind === "ok") return { toast: "👍", edit: { text: "🌊 Evening check-in: all good today. 👍", kb: [] } };

  const id = upk(packed) ?? "";
  const u = id ? await getUrge(c, id) : null;
  if (!u) return { toast: "That check-in is gone.", edit: { text: "This check-in was cancelled.", kb: [] } };

  let next: Urge | null = u;
  switch (kind) {
    case "s": {
      const n = Number(val);
      if (!(n >= 1 && n <= 10)) return { toast: "Pick 1 to 10." };
      next = await patch(c, id, { strength: n });
      break;
    }
    case "u": {
      const used: Used = val === "y" ? "yes" : val === "n" ? "no" : "waiting";
      next = await patch(c, id, {
        used,
        followup_at: used === "waiting" ? new Date(Date.now() + FOLLOWUP_MINUTES * 60_000).toISOString() : null,
        followup_sent_at: null,
      });
      break;
    }
    case "t":
      next = await patch(c, id, { trigger: TRIGGERS[Number(val)] ?? "Other" });
      break;
    case "m":
      next = await patch(c, id, { mood: MOODS[Number(val)] ?? null });
      break;
    case "i":
      next = await patch(c, id, { instead: INSTEAD[Number(val)] ?? "Nothing", ...(INSTEAD[Number(val)] === "Nothing" ? { helped: null } : {}) });
      break;
    case "h": {
      const helped: Helped = val === "y" ? "yes" : val === "b" ? "a_bit" : "no";
      next = await patch(c, id, { helped });
      break;
    }
    case "n": {
      // The note is the last step: the entry is done now; the reply only adds the note
      next = await patch(c, id, { status: "done" });
      const qid = await ask(c.chatId, "📝 Write your note (or send a voice note) as a reply to this message.", "Your note…");
      await remember(c.admin, c.userId, c.chatId, qid, "urge_note", { id });
      return { toast: "Reply with your note", edit: next ? await finished(c, next) : undefined };
    }
    case "k":
      next = await patch(c, id, { status: "done" });
      return { toast: "Saved ✓", edit: next ? await finished(c, next) : undefined };
    case "x":
      await c.admin.from("urges").update({ deleted_at: new Date().toISOString() }).eq("user_id", c.userId).eq("id", id);
      return { toast: "Cancelled", edit: { text: "🌊 Check-in cancelled. Nothing was saved.", kb: [] } };
    case "f": {
      // The 15-minute follow-up: it passed / I used / still fighting (another 15 minutes)
      if (val === "p") next = await patch(c, id, { used: "no", followup_at: null });
      else if (val === "u") next = await patch(c, id, { used: "yes", followup_at: null });
      else {
        await patch(c, id, { followup_at: new Date(Date.now() + FOLLOWUP_MINUTES * 60_000).toISOString(), followup_sent_at: null });
        return { toast: "Hang in there", edit: { text: `🌊 Okay. Ride the wave — I'll check again in ${FOLLOWUP_MINUTES} minutes.\nA walk, a shower or a text to someone can help right now.`, kb: [] } };
      }
      if (!next) return { toast: "Couldn't save that." };
      const msg = val === "p" ? "💪 It passed. That counts." : "Logged. Thank you for being honest — that's what makes this work.";
      const step = nextStep(next, c.tz);
      return { toast: "Saved ✓", edit: step ? { text: `${msg}\n\n${step.text}`, kb: step.kb } : await finished(c, next) };
    }
    default:
      return { toast: "That button has expired." };
  }
  if (!next) return { toast: "Couldn't save that. Try again." };
  const step = nextStep(next, c.tz);
  if (step) {
    const lead = kind === "u" && next.used === "waiting" ? `⏳ Okay — I'll check back in ${FOLLOWUP_MINUTES} minutes. Meanwhile:\n\n` : "";
    return { toast: "✓", edit: { text: `${lead}${step.text}`, kb: step.kb } };
  }
  return { toast: "✓", edit: noteStep(next, c.tz) };
}

/** A reply to "Write your note": adds it to the entry. */
export async function addUrgeNote(c: Ctx, id: string, note: string) {
  const u = await patch(c, id, { note: note.slice(0, 2000) });
  return u ? "📝 Note added to your urge." : "I couldn't find that check-in.";
}

// ---- Cron: the evening check-in and the 15-minute follow-ups --------------------------------------------

type CronUser = { user_id: string; timezone: string; telegram_chat_id: number };
type CronDeps = { claim: (userId: string, kind: string, ref: string) => Promise<boolean>; deliver: (chatId: number, text: string, kb?: Kb) => Promise<unknown> };

const WINDOW = 60; // minutes after the chosen time in which a late run still sends the check-in

export async function runUrgesCron(admin: SupabaseClient, s: CronUser, now: { date: string; minutes: number }, deps: CronDeps) {
  let sent = 0;
  // ⏳ Follow-ups that are due ("Not yet" 15 minutes ago)
  const { data: due } = await admin
    .from("urges")
    .select("id")
    .eq("user_id", s.user_id)
    .eq("used", "waiting")
    .is("deleted_at", null)
    .is("followup_sent_at", null)
    .lte("followup_at", new Date().toISOString())
    .limit(5);
  for (const r of (due ?? []) as { id: string }[]) {
    const { data: took } = await admin
      .from("urges")
      .update({ followup_sent_at: new Date().toISOString() })
      .eq("id", r.id)
      .is("followup_sent_at", null)
      .select("id");
    if (!took?.length) continue; // another run already sent it
    const p = pk(r.id);
    await deps.deliver(s.telegram_chat_id, `🌊 Checking in — it's been ${FOLLOWUP_MINUTES} minutes. Did it pass?`, [
      [btn("💪 It passed", `ug:f:${p}:p`), btn("I used", `ug:f:${p}:u`)],
      [btn("Still there (15 more min)", `ug:f:${p}:s`)],
    ]);
    sent++;
  }

  // 🌙 The evening check-in at the chosen time (once a day)
  const settings = await loadSettings(admin, s.user_id);
  if (settings.checkin_enabled) {
    const at = timeToMinutes(settings.checkin_time);
    if (now.minutes >= at && now.minutes < at + WINDOW && (await deps.claim(s.user_id, "urgecheckin", now.date))) {
      const rows = await loadWeek(admin, s.user_id, now.date, s.timezone);
      const week = weekStats(rows, settings.weekly_limit);
      await deps.deliver(s.telegram_chat_id, `🌙 Evening check-in: any urges today you didn't log?\n${weekLine(week)}`, [
        [btn("🌊 Log one now", "ug:go"), btn("No, all good", "ug:ok")],
      ]);
      sent++;
    }
  }
  return sent;
}
