// 🖼 Banner from the note's first image (BL-129). The banner IS the note's cover (page.cover).
// Picks the first real image in the note's text (icons and logos under BANNER_MIN_WIDTH px are skipped), saves a copy
// in the user's files when it comes from another website (those links often expire, e.g. Coursera), and sets it as the cover.
// Notes whose cover is a picture of their own or an AI cover are kept (isReplaceableCover), unless `force` (the cover menu of
// an open note, where you choose it on purpose). Block notes and templates are never touched. Button only: nothing automatic.
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchRemoteImage } from "@/lib/remote-image";
import { isReplaceableCover } from "@/lib/cover-art";

import { BANNER_MAX_TRIES, BANNER_MIN_WIDTH, BANNERS_PER_RUN, imageUrlsIn, imageWidth, ownFilePath, type BannerChange, type BannerResult } from "@/lib/banner-shared";
export { BANNERS_PER_RUN, imageUrlsIn, ownFilePath, type BannerChange, type BannerResult, type BannerStatus } from "@/lib/banner-shared";

const urlFor = (path: string) => `/api/files/${path.split("/").map(encodeURIComponent).join("/")}`;
const extFor = (type: string) => (type === "image/webp" ? "webp" : type === "image/png" ? "png" : type === "image/gif" ? "gif" : type === "image/avif" ? "avif" : type === "image/svg+xml" ? "svg" : "jpg");
const withTimeout: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(12_000) });

/** Width in pixels: from the file header, else from sharp when it is available. null when unknown (then the image is accepted). */
async function widthOf(bytes: Uint8Array): Promise<number | null> {
  const w = imageWidth(bytes);
  if (w !== null) return w;
  try {
    const sharp = (await import("sharp")).default;
    const m = await sharp(bytes).metadata();
    return typeof m.width === "number" ? m.width : null;
  } catch {
    return null;
  }
}

type Loaded = { bytes: Uint8Array; type: string; ownPath: string | null };

/** The image's bytes: from the user's own files, or downloaded (safely) from the web. null when it can't be loaded. */
async function loadImage(sb: SupabaseClient, userId: string, url: string): Promise<Loaded | null> {
  const own = ownFilePath(url);
  if (own) {
    if (!own.startsWith(`${userId}/`)) return null;
    const { data, error } = await sb.storage.from("note-files").download(own);
    if (error || !data) return null;
    const type = data.type || "image/jpeg";
    if (!type.startsWith("image/")) return null;
    return { bytes: new Uint8Array(await data.arrayBuffer()), type, ownPath: own };
  }
  if (!/^https?:\/\//i.test(url)) return null;
  const img = await fetchRemoteImage(url, withTimeout).catch(() => ({ error: "fetch" }) as const);
  if ("error" in img) return null;
  return { bytes: img.bytes, type: img.type, ownPath: null };
}

/** Finds the note's first real image and (with save) makes it the cover. */
export async function bannerFromText(sb: SupabaseClient, userId: string, noteId: string, opts: { force?: boolean; save?: boolean } = {}): Promise<BannerResult> {
  const { data: note, error } = await sb.from("notes").select("id,content,page,block_name,is_template").eq("id", noteId).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  if (error) return { status: "failed", error: error.message };
  if (!note) return { status: "skipped", error: "Note not found." };
  const n = note as { id: string; content: string | null; page: Record<string, unknown> | null; block_name: string | null; is_template: boolean | null };
  if (n.block_name || n.is_template) return { status: "skipped" };
  const page = { ...(n.page ?? {}) } as { cover?: string | null; coverY?: number | null } & Record<string, unknown>;
  if (!opts.force && !isReplaceableCover(page.cover ?? null)) return { status: "kept" };
  const urls = imageUrlsIn(n.content ?? "");
  if (!urls.length) return { status: "none" };

  let loaded = 0;
  for (const u of urls.slice(0, BANNER_MAX_TRIES)) {
    const img = await loadImage(sb, userId, u);
    if (!img) continue; // expired or broken link: try the next image
    loaded++;
    const w = await widthOf(img.bytes);
    if (w !== null && w < BANNER_MIN_WIDTH) continue; // an icon or a logo
    let url: string;
    if (img.ownPath) url = urlFor(img.ownPath);
    else {
      const path = `${userId}/covers/text-${noteId.slice(0, 8)}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${extFor(img.type)}`;
      const up = await sb.storage.from("note-files").upload(path, img.bytes, { contentType: img.type, upsert: false, cacheControl: "31536000" });
      if (up.error) return { status: "failed", error: `Couldn't save the picture: ${up.error.message}` };
      url = urlFor(path);
    }
    const result: BannerResult = { status: "set", url, prev: page.cover ?? null, prevY: typeof page.coverY === "number" ? page.coverY : 50 };
    if (opts.save) {
      const { error: e2 } = await sb.from("notes").update({ page: { ...page, cover: url, coverY: 50 } }).eq("id", noteId).eq("user_id", userId);
      if (e2) return { status: "failed", error: e2.message };
    }
    return result;
  }
  return loaded ? { status: "none" } : { status: "failed", error: "Couldn't load its images." };
}

/** Puts the old covers back, only on notes whose cover is still the one this run set. Returns how many were restored. */
export async function undoBannerChanges(sb: SupabaseClient, userId: string, changes: BannerChange[]): Promise<number> {
  let restored = 0;
  for (const c of changes.slice(0, BANNERS_PER_RUN)) {
    const { data } = await sb.from("notes").select("page").eq("id", c.id).eq("user_id", userId).maybeSingle();
    const page = { ...(((data as { page?: Record<string, unknown> | null } | null)?.page) ?? {}) } as Record<string, unknown>;
    if (page.cover !== c.url) continue; // changed again since: leave it
    const { error } = await sb.from("notes").update({ page: { ...page, cover: c.prev, coverY: c.prevY ?? 50 } }).eq("id", c.id).eq("user_id", userId);
    if (!error) restored++;
  }
  return restored;
}
