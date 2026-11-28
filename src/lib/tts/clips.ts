"use client";
// Read aloud (BL-126): the saved audio. One file per sentence in the private "tts-audio" bucket, a row per
// file in tts_clips, and a copy in this browser's cache so a sentence is downloaded once per device
// (keeps Supabase egress low). Old audio (not played for 30 days) is deleted by the PC once a day.
import { createClient } from "@/lib/supabase/client";
import { clipPath, type FileEngine } from "@/lib/tts/settings";

export type ClipRow = { hash: string; path: string; duration: number };
const CACHE = "tts-audio-v1";
const cacheKey = (hash: string) => `/__read-aloud/${hash}`;
const CHUNK = 80;

let uidCache: string | null = null;
export async function userId() {
  if (uidCache) return uidCache;
  const { data } = await createClient().auth.getUser();
  uidCache = data.user?.id ?? null;
  return uidCache;
}

/** Which of these sentences already have audio. */
export async function findClips(hashes: string[]): Promise<Map<string, ClipRow>> {
  const sb = createClient();
  const out = new Map<string, ClipRow>();
  const uniq = [...new Set(hashes)];
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const { data, error } = await sb.from("tts_clips").select("hash,path,duration").in("hash", uniq.slice(i, i + CHUNK));
    if (error) throw new Error(error.message.includes("tts_clips") ? "Run MIGRACION-0081-read-aloud.sql in Supabase first." : error.message);
    for (const r of (data ?? []) as ClipRow[]) out.set(r.hash, r);
  }
  return out;
}

async function cacheGet(hash: string) {
  try {
    const c = await caches.open(CACHE);
    const hit = await c.match(cacheKey(hash));
    return hit ? await hit.blob() : null;
  } catch {
    return null;
  }
}
async function cachePut(hash: string, blob: Blob) {
  try {
    const c = await caches.open(CACHE);
    await c.put(cacheKey(hash), new Response(blob, { headers: { "Content-Type": blob.type || "audio/mpeg" } }));
  } catch {
    // no cache (private window): it is downloaded again next time
  }
}

/** The audio of one saved sentence (this device's cache first). */
export async function clipBlob(row: ClipRow): Promise<Blob> {
  const hit = await cacheGet(row.hash);
  if (hit && hit.size > 0) return hit;
  const { data, error } = await createClient().storage.from("tts-audio").download(row.path);
  if (error || !data) throw new Error("Couldn't download the audio" + (error ? `: ${error.message}` : ""));
  await cachePut(row.hash, data);
  return data;
}

/** Saves a sentence just made on this device (file + row + cache). */
export async function saveClip(input: { hash: string; engine: FileEngine; voice: string; blob: Blob; duration: number; ext: "mp3" | "wav"; chars: number }): Promise<ClipRow> {
  const uid = await userId();
  if (!uid) throw new Error("Sign in again to save audio.");
  const sb = createClient();
  const path = clipPath(uid, input.hash).replace(/\.mp3$/, `.${input.ext}`);
  const { error } = await sb.storage.from("tts-audio").upload(path, input.blob, { contentType: input.blob.type || "audio/mpeg", upsert: true, cacheControl: "31536000" });
  if (error) throw new Error(`Couldn't save the audio: ${error.message}`);
  const row = { hash: input.hash, path, duration: Math.round(input.duration * 100) / 100 };
  const { error: e2 } = await sb
    .from("tts_clips")
    .upsert({ user_id: uid, hash: input.hash, engine: input.engine, voice: input.voice, path, duration: row.duration, bytes: input.blob.size, chars: input.chars, last_played_at: new Date().toISOString() }, { onConflict: "user_id,hash" });
  if (e2) throw new Error(`Couldn't save the audio: ${e2.message}`);
  await cachePut(input.hash, input.blob);
  return row;
}

/** Played now: keeps these files from the 30-day clean-up. */
export async function touchClips(hashes: string[]) {
  const sb = createClient();
  const uniq = [...new Set(hashes)];
  const at = new Date().toISOString();
  for (let i = 0; i < uniq.length; i += CHUNK) await sb.from("tts_clips").update({ last_played_at: at }).in("hash", uniq.slice(i, i + CHUNK));
}

export const CLEANUP_DAYS = 30;

/** Deletes audio not played for 30 days (it is made again if you play that note again). Once a day per device. */
export async function cleanupOldClips(force = false): Promise<number> {
  const stamp = "tts:cleanup";
  try {
    if (!force && Date.now() - Number(localStorage.getItem(stamp) || 0) < 20 * 3600_000) return 0;
    localStorage.setItem(stamp, String(Date.now()));
  } catch {
    // keep going
  }
  const sb = createClient();
  const before = new Date(Date.now() - CLEANUP_DAYS * 86400_000).toISOString();
  let removed = 0;
  for (let round = 0; round < 10; round++) {
    const { data } = await sb.from("tts_clips").select("hash,path").lt("last_played_at", before).limit(200);
    const rows = (data ?? []) as { hash: string; path: string }[];
    if (!rows.length) break;
    await sb.storage.from("tts-audio").remove(rows.map((r) => r.path));
    await sb.from("tts_clips").delete().in("hash", rows.map((r) => r.hash));
    removed += rows.length;
    if (rows.length < 200) break;
  }
  return removed;
}

/** Settings → "Delete all saved audio". */
export async function deleteAllClips(): Promise<number> {
  const sb = createClient();
  let removed = 0;
  for (let round = 0; round < 50; round++) {
    const { data } = await sb.from("tts_clips").select("hash,path").limit(500);
    const rows = (data ?? []) as { hash: string; path: string }[];
    if (!rows.length) break;
    await sb.storage.from("tts-audio").remove(rows.map((r) => r.path));
    await sb.from("tts_clips").delete().in("hash", rows.map((r) => r.hash));
    removed += rows.length;
  }
  try {
    await caches.delete(CACHE);
  } catch {
    // nothing cached
  }
  return removed;
}

export async function storageUsed(): Promise<{ files: number; bytes: number; seconds: number }> {
  const { data } = await createClient().from("tts_clips").select("bytes,duration").limit(20000);
  const rows = (data ?? []) as { bytes: number; duration: number }[];
  return { files: rows.length, bytes: rows.reduce((a, r) => a + (r.bytes || 0), 0), seconds: rows.reduce((a, r) => a + (r.duration || 0), 0) };
}
