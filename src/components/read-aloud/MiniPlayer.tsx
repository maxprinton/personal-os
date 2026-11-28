"use client";

// Read aloud (BL-126): the mini player. Stays at the bottom while you move around the app (above the tab
// bar on the phone). Play/pause, previous/next sentence, speed, the queue, download MP3, stop.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useReadAloud } from "@/components/read-aloud/useReadAloud";
import { getPlayer } from "@/lib/tts/player";
import { SPEEDS } from "@/lib/tts/settings";
import { MenuItem, MenuLabel, Popover } from "@/components/editor/ui";

type Rect = { left: number; top: number; bottom: number; right?: number };
const rectOf = (e: React.MouseEvent): Rect => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { left: r.left, top: r.top, bottom: r.bottom, right: r.right };
};

export default function MiniPlayer() {
  const { state: s, player } = useReadAloud();
  const [pop, setPop] = useState<null | { kind: "menu" | "queue" | "speed"; rect: Rect }>(null);
  const [dl, setDl] = useState<string | null>(null);
  const router = useRouter();

  // The PC makes audio the phone asked for, and cleans old audio (once a day)
  useEffect(() => getPlayer().startBackground(), []);

  // Alt+P plays / pauses from anywhere in the app
  useEffect(() => {
    if (!s.item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        player.toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s.item, player]);

  if (!s.item) return null;
  const total = s.doc?.sentences.length ?? 0;
  const sentence = s.doc?.sentences[s.index]?.text ?? "";
  const playing = s.status === "playing" || s.status === "loading";
  const pct = total ? Math.round(((s.index + (s.status === "ended" ? 1 : 0)) / total) * 100) : 0;
  const noteHref = s.item.noteId ? `/notes/${s.item.noteId}` : null;

  async function download() {
    setPop(null);
    setDl("Preparing the MP3…");
    try {
      await player.downloadMp3((d, t) => setDl(`Preparing the MP3… ${d}/${t}`));
      setDl(null);
    } catch (e) {
      setDl(e instanceof Error ? e.message : "Download failed.");
      setTimeout(() => setDl(null), 6000);
    }
  }

  const note =
    s.error ??
    dl ??
    (s.editing ? "The note is unlocked. Fix what you need, then press ▶ to keep reading from the same sentence." : null) ??
    (s.progress ? `Getting the ${s.progress.label.toLowerCase()} (first time only)… ${s.progress.pct}%` : null) ??
    s.message ??
    (s.made ? `Making the audio on this computer… ${s.made.done}/${s.made.total}` : null);

  return (
    <>
      {/* room at the end of the page so the player never covers the last lines */}
      <div aria-hidden className="h-24 lg:h-20" />
      <div
        role="region"
        aria-label="Read aloud player"
        className="fixed inset-x-2 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-[45] rounded-xl border border-line bg-surface/95 shadow-card backdrop-blur lg:inset-x-auto lg:bottom-4 lg:right-4 lg:w-[440px]"
      >
        <div className="h-0.5 overflow-hidden rounded-t-xl bg-subtle">
          <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
        <div className="flex items-center gap-1.5 px-3 py-2">
          <div className="min-w-0 flex-1">
            {noteHref ? (
              <Link href={noteHref} className="block truncate text-sm font-medium hover:text-accent" title="Open the note">
                🔊 {s.item.title}
              </Link>
            ) : (
              <p className="truncate text-sm font-medium">🔊 {s.item.title}</p>
            )}
            <p className="truncate text-xs text-muted" title={sentence}>
              {s.status === "loading" && !sentence ? "Getting ready…" : sentence}
            </p>
          </div>
          <button type="button" className="h-8 w-8 rounded-md text-lg hover:bg-subtle disabled:opacity-40" aria-label="Previous sentence" title="Previous sentence" disabled={s.index <= 0} onClick={() => player.prev()}>
            ⏮
          </button>
          <button
            type="button"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-accent text-accent-fg hover:bg-accent-hover"
            aria-label={playing ? "Pause" : "Play"}
            title={playing ? "Pause (Alt+P)" : "Play (Alt+P)"}
            onClick={() => player.toggle()}
          >
            {s.status === "loading" ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent-fg border-t-transparent" /> : playing ? "⏸" : "▶"}
          </button>
          <button type="button" className="h-8 w-8 rounded-md text-lg hover:bg-subtle disabled:opacity-40" aria-label="Next sentence" title="Next sentence" disabled={s.index >= total - 1} onClick={() => player.next()}>
            ⏭
          </button>
          <button type="button" className="h-8 min-w-10 rounded-md px-1 text-xs font-semibold hover:bg-subtle" title="Speed" onClick={(e) => setPop({ kind: "speed", rect: rectOf(e) })}>
            {s.speed}×
          </button>
          <button type="button" className="relative h-8 w-8 rounded-md hover:bg-subtle" title="Queue" aria-label={`Queue (${s.queue.length})`} onClick={(e) => setPop({ kind: "queue", rect: rectOf(e) })}>
            ☰
            {s.queue.length > 0 && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-accent px-1 text-[10px] leading-4 text-accent-fg">{s.queue.length}</span>}
          </button>
          <button type="button" className="h-8 w-8 rounded-md hover:bg-subtle" title="More" aria-label="More" onClick={(e) => setPop({ kind: "menu", rect: rectOf(e) })}>
            ⋯
          </button>
          <button type="button" className="h-8 w-8 rounded-md text-muted hover:bg-subtle hover:text-fg" title="Stop and close" aria-label="Stop" onClick={() => player.stop()}>
            ✕
          </button>
        </div>
        {(note || s.resumedFrom != null) && (
          <div className="flex items-start gap-2 border-t border-line px-3 py-1.5 text-xs">
            <p className={`min-w-0 flex-1 ${s.error ? "text-danger" : "text-muted"}`}>
              {note ?? `Continuing where you stopped (sentence ${(s.resumedFrom ?? 0) + 1} of ${total}).`}
            </p>
            {s.resumedFrom != null && !note && (
              <button type="button" className="shrink-0 font-medium text-accent hover:underline" onClick={() => player.seek(0)}>
                Start over
              </button>
            )}
            {(s.message || s.error) && (
              <button type="button" className="shrink-0 text-faint hover:text-fg" aria-label="Dismiss" onClick={() => player.dismissMessage()}>
                ✕
              </button>
            )}
          </div>
        )}
      </div>

      {pop?.kind === "speed" && (
        <Popover rect={pop.rect} onClose={() => setPop(null)} width={150} placement="above" className="n-menu">
          <div className="p-1">
            <MenuLabel>Speed</MenuLabel>
            {SPEEDS.map((v) => (
              <MenuItem key={v} label={`${v}×`} active={v === s.speed} right={v === s.speed ? <span>✓</span> : undefined} onClick={() => (player.setSpeed(v), setPop(null))} />
            ))}
          </div>
        </Popover>
      )}
      {pop?.kind === "queue" && (
        <Popover rect={pop.rect} onClose={() => setPop(null)} width={300} placement="above" className="n-menu">
          <div className="p-1">
            <MenuLabel>Up next</MenuLabel>
            {s.queue.length === 0 && <p className="px-2 py-1.5 text-sm text-faint">Nothing queued. Add notes with 🔊 → Add to queue, or ▶ Play on a notes view.</p>}
            <div className="max-h-72 overflow-y-auto">
              {s.queue.map((q, i) => (
                <div key={q.noteId} className="flex items-center gap-1 rounded px-2 py-1 text-sm hover:bg-subtle">
                  <span className="w-5 shrink-0 text-xs text-faint">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate">{q.title || "Untitled"}</span>
                  <button type="button" className="text-xs text-faint hover:text-danger" aria-label="Remove from queue" onClick={() => player.removeFromQueue(q.noteId)}>
                    ✕
                  </button>
                </div>
              ))}
            </div>
            {s.queue.length > 0 && (
              <>
                <MenuItem icon="⏭" label="Play the next note now" onClick={() => (player.playNext(), setPop(null))} />
                <MenuItem icon="🗑" label="Clear the queue" danger onClick={() => (player.clearQueue(), setPop(null))} />
              </>
            )}
          </div>
        </Popover>
      )}
      {pop?.kind === "menu" && (
        <Popover rect={pop.rect} onClose={() => setPop(null)} width={280} placement="above" className="n-menu">
          <div className="p-1">
            <MenuLabel>{s.voiceLabel || "Voice"}</MenuLabel>
            {s.status === "ended" || s.index > 0 ? <MenuItem icon="↺" label="Start over" onClick={() => (player.seek(0), setPop(null))} /> : null}
            {s.mode === "files" && <MenuItem icon="⬇" label="Download MP3" onClick={() => void download()} />}
            {noteHref && <MenuItem icon="📄" label="Open the note" onClick={() => (setPop(null), router.push(noteHref))} />}
            <MenuItem icon="⚙" label="Voices and settings" onClick={() => (setPop(null), router.push("/settings?tab=writing#read-aloud"))} />
          </div>
        </Popover>
      )}
    </>
  );
}
