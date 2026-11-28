"use client";

// Read aloud (BL-126): "This note looks Spanish" — shown when the note is set to English (the default) but
// its text reads like Spanish. One tap switches it; "Keep English" hides the hint for this note for good.
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { extractReadable, guessLang, type ReadLang } from "@/lib/tts/extract";
import { setNoteValue } from "@/app/notes-db-actions";
import { savePageSettings } from "@/app/note-actions";

export default function LanguageHint({ noteId, lang, langPropId, content, dismissed }: { noteId: string; lang: ReadLang; langPropId: string | null; content: string; dismissed: boolean }) {
  const router = useRouter();
  const [gone, setGone] = useState(dismissed);
  const [busy, setBusy] = useState(false);
  const looks = useMemo(() => (lang === "en" && !dismissed ? guessLang(extractReadable(content.slice(0, 20000), "en").sentences.map((x) => x.text).join(" ")) : null), [lang, dismissed, content]);
  if (gone || !langPropId || looks !== "es") return null;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-line bg-subtle px-3 py-1.5 text-xs">
      <span className="min-w-0 flex-1 text-muted">🔊 This note looks Spanish, but Read aloud uses English for it.</span>
      <button
        type="button"
        disabled={busy}
        className="rounded border border-line bg-surface px-2 py-0.5 font-medium hover:bg-app"
        onClick={async () => {
          setBusy(true);
          await setNoteValue(noteId, langPropId, "es");
          setGone(true);
          router.refresh();
        }}
      >
        Read it in Spanish
      </button>
      <button
        type="button"
        disabled={busy}
        className="rounded px-2 py-0.5 text-muted hover:text-fg"
        onClick={() => {
          setGone(true);
          void savePageSettings(noteId, { ttsHintOff: true });
        }}
      >
        Keep English
      </button>
    </div>
  );
}
