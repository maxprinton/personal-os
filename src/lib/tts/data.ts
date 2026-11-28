"use client";
// Read aloud (BL-126): settings, notes, where you stopped, and "make this note's audio" requests.
import { createClient } from "@/lib/supabase/client";
import { getLiveNote } from "@/lib/note-export/live";
import type { ReadLang } from "@/lib/tts/extract";
import { normalizeSettings, noteLang, type TtsSettings } from "@/lib/tts/settings";
import { userId } from "@/lib/tts/clips";

let settingsCache: { at: number; s: TtsSettings } | null = null;

export async function loadTtsSettings(fresh = false): Promise<TtsSettings> {
  if (!fresh && settingsCache && Date.now() - settingsCache.at < 60_000) return settingsCache.s;
  const { data } = await createClient().from("tts_settings").select("settings").maybeSingle();
  const s = normalizeSettings((data as { settings?: unknown } | null)?.settings);
  settingsCache = { at: Date.now(), s };
  return s;
}

export async function saveTtsSettings(s: TtsSettings) {
  const uid = await userId();
  if (!uid) return { error: "Sign in again." };
  const clean = normalizeSettings(s);
  const { error } = await createClient().from("tts_settings").upsert({ user_id: uid, settings: clean, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) return { error: error.message.includes("tts_settings") ? "Run MIGRACION-0081-read-aloud.sql in Supabase first." : error.message };
  settingsCache = { at: Date.now(), s: clean };
  return { ok: true as const };
}

let langPropCache: string | null | undefined;
/** The id of the built-in "Language" property (created by the notes database on its next load). */
export async function languagePropId(): Promise<string | null> {
  if (langPropCache !== undefined) return langPropCache;
  const { data } = await createClient().from("note_properties").select("id").eq("key", "language").eq("builtin", true).is("deleted_at", null).limit(1);
  langPropCache = ((data ?? []) as { id: string }[])[0]?.id ?? null;
  return langPropCache;
}

export type LoadedNote = { id: string; title: string; content: string; lang: ReadLang; blockName: string | null };

/** A note to read: the text on screen if it is open (newest), otherwise the saved one. */
export async function loadNote(id: string): Promise<LoadedNote | null> {
  const sb = createClient();
  const [{ data }, propId] = await Promise.all([sb.from("notes").select("id,title,content,props,block_name").eq("id", id).is("deleted_at", null).maybeSingle(), languagePropId()]);
  const row = data as { id: string; title: string; content: string; props: Record<string, unknown> | null; block_name: string | null } | null;
  if (!row) return null;
  const live = getLiveNote(row.block_name ? `block:${row.block_name}` : row.id);
  return {
    id: row.id,
    title: (live?.title ?? row.block_name ?? row.title) || "Untitled",
    content: live?.content ?? row.content ?? "",
    lang: noteLang(propId ? row.props?.[propId] : null),
    blockName: row.block_name,
  };
}

export async function getProgress(noteId: string): Promise<{ sentence: number; total: number } | null> {
  try {
    const raw = localStorage.getItem(`tts:pos:${noteId}`);
    if (raw) return JSON.parse(raw);
  } catch {
    // fall through to the database
  }
  const { data } = await createClient().from("tts_progress").select("sentence,total").eq("note_id", noteId).maybeSingle();
  return (data as { sentence: number; total: number } | null) ?? null;
}

export async function saveProgress(noteId: string, sentence: number, total: number) {
  try {
    localStorage.setItem(`tts:pos:${noteId}`, JSON.stringify({ sentence, total }));
  } catch {
    // the database copy is enough
  }
  const uid = await userId();
  if (!uid) return;
  await createClient().from("tts_progress").upsert({ user_id: uid, note_id: noteId, sentence, total, updated_at: new Date().toISOString() }, { onConflict: "user_id,note_id" });
}

/** The phone found no audio: ask the PC to make it. */
export async function requestAudio(noteId: string) {
  const uid = await userId();
  if (!uid) return;
  await createClient().from("tts_requests").upsert({ user_id: uid, note_id: noteId, requested_at: new Date().toISOString(), done_at: null, error: null }, { onConflict: "user_id,note_id" });
}

export async function pendingRequests(): Promise<string[]> {
  const { data } = await createClient().from("tts_requests").select("note_id").is("done_at", null).is("error", null).order("requested_at").limit(20);
  return ((data ?? []) as { note_id: string }[]).map((r) => r.note_id);
}

export async function finishRequest(noteId: string, error?: string) {
  await createClient()
    .from("tts_requests")
    .update({ done_at: error ? null : new Date().toISOString(), error: error ?? null })
    .eq("note_id", noteId);
}

/** Does this device make audio files? Yes on a computer, no on a phone, unless changed in Settings. */
export function deviceMakesAudio(): boolean {
  try {
    const v = localStorage.getItem("tts:maker");
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    // default below
  }
  if (typeof navigator === "undefined") return false;
  const uaMobile = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
  if (typeof uaMobile === "boolean") return !uaMobile;
  return !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

export function setDeviceMakesAudio(on: boolean) {
  try {
    localStorage.setItem("tts:maker", on ? "1" : "0");
  } catch {
    // nothing to keep
  }
}
