"use server";
// 🖼 BL-129: banner (cover) from the note's first image: one note, or one note at a time from the bulk button, plus Undo.
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { bannerFromText, undoBannerChanges } from "@/lib/banner-from-text";
import type { BannerChange, BannerResult } from "@/lib/banner-shared";

async function me() {
  const sb = await createClient();
  const { data } = await sb.auth.getUser();
  return { sb, userId: data.user?.id ?? null };
}

/** save: write it as the cover now (Table cell, bulk). force: replace any cover (the cover menu of an open note). */
export async function setBannerFromText(noteId: string, opts: { force?: boolean; save?: boolean } = {}): Promise<BannerResult> {
  try {
    if (typeof noteId !== "string" || !noteId) return { status: "skipped", error: "Missing note." };
    const { sb, userId } = await me();
    if (!userId) return { status: "failed", error: "Not signed in." };
    const r = await bannerFromText(sb, userId, noteId, { force: !!opts.force, save: opts.save !== false });
    if (r.status === "set" && opts.save !== false) revalidatePath("/notes");
    return r;
  } catch (e) {
    return { status: "failed", error: e instanceof Error ? e.message : "Couldn't set the banner." };
  }
}

export async function undoBanners(changes: BannerChange[]): Promise<{ ok: true; restored: number } | { ok?: false; error: string }> {
  try {
    const { sb, userId } = await me();
    if (!userId) return { error: "Not signed in." };
    const clean = (Array.isArray(changes) ? changes : []).filter((c) => c && typeof c.id === "string" && typeof c.url === "string");
    const restored = await undoBannerChanges(sb, userId, clean);
    revalidatePath("/notes");
    return { ok: true, restored };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't undo." };
  }
}
