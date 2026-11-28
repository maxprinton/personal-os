"use client";

// Read aloud (BL-126): the 🔊 button in a note's top bar. Read the note (continues where you stopped),
// read from the paragraph the cursor is in, read the selected text, add to the queue, switch language.
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Editor } from "@tiptap/core";
import { MenuItem, MenuLabel, Popover } from "@/components/editor/ui";
import { useReadAloud } from "@/components/read-aloud/useReadAloud";
import { setNoteValue } from "@/app/notes-db-actions";
import type { ReadLang } from "@/lib/tts/extract";

type Rect = { left: number; top: number; bottom: number; right?: number };

export default function ReadAloudButton({ noteId, title, lang, langPropId, editor }: { noteId: string; title: string; lang: ReadLang; langPropId: string | null; editor: Editor | null }) {
  const { state: s, player } = useReadAloud();
  const router = useRouter();
  const [pop, setPop] = useState<null | { rect: Rect; selection: string; here: string }>(null);
  const [busy, setBusy] = useState(false);
  const thisNote = s.item?.kind === "note" && s.item.noteId === noteId && s.status !== "idle" && s.status !== "ended";

  function open(e: React.MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    let selection = "";
    let here = "";
    try {
      if (editor && !editor.isDestroyed) {
        const sel = editor.state.selection;
        if (!sel.empty) selection = editor.state.doc.textBetween(sel.from, sel.to, "\n\n", " ").trim();
        here = sel.$from.parent.textContent.trim();
      }
    } catch {
      // no editor yet
    }
    setPop({ rect: { left: r.left, top: r.top, bottom: r.bottom, right: r.right }, selection, here });
  }

  async function switchLang(to: ReadLang) {
    if (!langPropId) return;
    setBusy(true);
    await setNoteValue(noteId, langPropId, to);
    setBusy(false);
    setPop(null);
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        className={`n-icon-btn flex items-center justify-center border-0 text-base ${thisNote ? "text-accent" : ""}`}
        title="Read aloud"
        aria-label="Read aloud"
        onClick={(e) => (thisNote ? player.toggle() : open(e))}
        onContextMenu={(e) => (e.preventDefault(), open(e))}
      >
        {thisNote && (s.status === "playing" || s.status === "loading") ? "⏸" : "🔊"}
      </button>
      {pop && (
        <Popover rect={pop.rect} onClose={() => setPop(null)} width={290} className="n-menu">
          <div className="p-1">
            <MenuLabel>Read aloud · {lang === "es" ? "Spanish" : "English"}</MenuLabel>
            <MenuItem icon="▶" label="Read this note" hint="Continues where you stopped" onClick={() => (setPop(null), void player.playNote(noteId))} />
            {pop.here && !pop.selection && (
              <MenuItem icon="↧" label="Read from the cursor" hint="Starts at the paragraph you're in" onClick={() => (setPop(null), void player.playNote(noteId, { startNear: pop.here }))} />
            )}
            {pop.selection && <MenuItem icon="❝" label="Read the selection" onClick={() => (setPop(null), void player.playText(pop.selection, lang, `${title || "Untitled"} · selection`, noteId))} />}
            <MenuItem icon="＋" label="Add to the queue" onClick={() => (player.enqueue([{ noteId, title: title || "Untitled" }]), setPop(null))} />
            {langPropId && (
              <MenuItem icon="🌐" label={lang === "es" ? "Read in English instead" : "Read in Spanish instead"} hint="Changes the note's Language" onClick={() => void switchLang(lang === "es" ? "en" : "es")} />
            )}
            {busy && <p className="px-2 py-1 text-xs text-muted">Saving…</p>}
          </div>
        </Popover>
      )}
    </>
  );
}
