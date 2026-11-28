"use client";

// Read aloud (BL-126): while a note is read, its page shows this locked reader instead of the editor
// (so the highlight and the audio never get out of step). The sentence being read is highlighted; tap any
// sentence to jump there. ✏️ Edit pauses and unlocks the note; ▶ then keeps reading the new text.
import { useEffect, useRef } from "react";
import { useReadAloud } from "@/components/read-aloud/useReadAloud";

export default function ReaderView() {
  const { state: s, player } = useReadAloud();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current?.querySelector<HTMLElement>(`[data-s="${s.index}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const bottomLimit = window.innerHeight - 140; // the mini player covers the bottom
    if (r.top < 70 || r.bottom > bottomLimit) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [s.index]);

  if (!s.doc) return null;
  const { blocks, sentences } = s.doc;
  const playing = s.status === "playing" || s.status === "loading";

  return (
    <div ref={root} className="pb-24">
      <div className="sticky top-14 z-10 -mx-2 mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft/90 px-3 py-2 text-sm backdrop-blur">
        <span className="min-w-0 flex-1">
          🔊 <b>Reading aloud</b> <span className="text-muted">· the note is locked while it reads. Tap a sentence to jump there.</span>
        </span>
        <button type="button" className="rounded-md border border-line bg-surface px-2.5 py-1 font-medium hover:bg-subtle" onClick={() => player.toggle()}>
          {playing ? "⏸ Pause" : "▶ Play"}
        </button>
        <button type="button" className="rounded-md border border-line bg-surface px-2.5 py-1 font-medium hover:bg-subtle" title="Pause and unlock the note to fix something" onClick={() => player.pauseForEdit()}>
          ✏️ Edit
        </button>
        <button type="button" className="rounded-md px-2 py-1 text-muted hover:bg-subtle hover:text-fg" onClick={() => player.stop()}>
          ■ Stop
        </button>
      </div>
      <div className="rich-prose space-y-3 text-[16px] leading-7">
        {blocks.map((b, bi) => {
          const parts = sentences.slice(b.first, b.first + b.count).map((x) => (
            <span
              key={x.i}
              data-s={x.i}
              role="button"
              tabIndex={0}
              onClick={() => player.seek(x.i)}
              onKeyDown={(e) => (e.key === "Enter" ? player.seek(x.i) : undefined)}
              className={`cursor-pointer rounded px-0.5 transition-colors ${x.i === s.index ? "bg-accent-soft text-fg ring-1 ring-accent/40" : x.i < s.index ? "text-muted hover:bg-subtle" : "hover:bg-subtle"}`}
            >
              {x.text}{" "}
            </span>
          ));
          if (b.kind === "heading") {
            const size = (b.level ?? 2) <= 1 ? "text-2xl" : b.level === 2 ? "text-xl" : "text-lg";
            return (
              <p key={bi} className={`font-display ${size} pt-2 font-semibold`}>
                {parts}
              </p>
            );
          }
          if (b.kind === "item") return <p key={bi} className="pl-5 -indent-4">• {parts}</p>;
          if (b.kind === "quote") return <p key={bi} className="border-l-2 border-line-strong pl-3 italic">{parts}</p>;
          if (b.kind === "row") return <p key={bi} className="rounded bg-subtle px-2 py-1 text-sm">{parts}</p>;
          return <p key={bi}>{parts}</p>;
        })}
      </div>
      <p className="mt-6 text-xs text-faint">Code, diagrams, equations, images and files are skipped when reading.</p>
    </div>
  );
}
