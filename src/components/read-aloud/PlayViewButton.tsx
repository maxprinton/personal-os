"use client";

// Read aloud (BL-126): ▶ Play on a notes view — reads every note the view shows, in its order
// (the first now, the rest in the queue), or adds them to the queue.
import { useState } from "react";
import { MenuItem, MenuLabel, Popover } from "@/components/editor/ui";
import { useReadAloud } from "@/components/read-aloud/useReadAloud";

type Rect = { left: number; top: number; bottom: number; right?: number };
const MAX = 100;

export default function PlayViewButton({ notes }: { notes: { id: string; title: string }[] }) {
  const { player } = useReadAloud();
  const [pop, setPop] = useState<Rect | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const list = notes.slice(0, MAX).map((n) => ({ noteId: n.id, title: n.title || "Untitled" }));
  const flash = (t: string) => {
    setToast(t);
    setTimeout(() => setToast(null), 2500);
  };

  return (
    <>
      <button
        type="button"
        className="db-tool"
        title="Read these notes aloud"
        disabled={!list.length}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPop({ left: r.left, top: r.top, bottom: r.bottom, right: r.right });
        }}
      >
        🔊 Play
      </button>
      {toast && <span className="text-xs text-muted">{toast}</span>}
      {pop && (
        <Popover rect={pop} onClose={() => setPop(null)} width={280} className="n-menu">
          <div className="p-1">
            <MenuLabel>Read aloud · {list.length} note{list.length === 1 ? "" : "s"}{notes.length > MAX ? ` (first ${MAX})` : ""}</MenuLabel>
            <MenuItem icon="▶" label="Play this view in order" hint="Replaces the queue" onClick={() => (setPop(null), player.playList(list))} />
            <MenuItem
              icon="＋"
              label="Add them to the queue"
              onClick={() => {
                setPop(null);
                const n = player.enqueue(list);
                flash(n ? `${n} added to the queue` : "Already in the queue");
              }}
            />
          </div>
        </Popover>
      )}
    </>
  );
}
