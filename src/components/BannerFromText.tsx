"use client";
// 🖼 Banner from text in the Notes bar (BL-129): for each selected note (up to 50), its first real image becomes its banner.
// Notes with a picture of their own or an AI cover are kept; colors and gradients are replaced; block notes and templates
// are skipped. One note at a time (so a slow image never times out the whole run), then one Undo for the whole run.
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { setBannerFromText, undoBanners } from "@/app/banner-actions";
import { BANNERS_PER_RUN, type BannerChange } from "@/lib/banner-shared";

type Counts = { i: number; n: number; set: number; kept: number; none: number; failed: number };
const ZERO: Counts = { i: 0, n: 0, set: 0, kept: 0, none: 0, failed: 0 };

export default function BannerFromTextButton({ getIds, count }: { getIds: () => string[]; count: number }) {
  const router = useRouter();
  const [phase, setPhase] = useState<"idle" | "ask" | "run" | "done">("idle");
  const [prog, setProg] = useState<Counts>(ZERO);
  const [changes, setChanges] = useState<BannerChange[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);
  const stop = useRef(false);

  const run = async () => {
    const ids = getIds().slice(0, BANNERS_PER_RUN);
    stop.current = false;
    setMsg(null);
    const c: Counts = { ...ZERO, n: ids.length };
    const done: BannerChange[] = [];
    setPhase("run");
    for (let i = 0; i < ids.length; i++) {
      if (stop.current) break;
      c.i = i + 1;
      setProg({ ...c });
      try {
        const r = await setBannerFromText(ids[i], { save: true });
        if (r.status === "set" && r.url) {
          c.set++;
          done.push({ id: ids[i], url: r.url, prev: r.prev ?? null, prevY: r.prevY ?? 50 });
        } else if (r.status === "kept" || r.status === "skipped") c.kept++;
        else if (r.status === "none") c.none++;
        else c.failed++;
      } catch {
        c.failed++;
      }
    }
    setProg({ ...c });
    setChanges(done);
    setPhase("done");
    router.refresh();
  };

  const undo = async () => {
    if (undoing || !changes.length) return;
    setUndoing(true);
    try {
      const r = await undoBanners(changes);
      setMsg(r.ok ? `Undone: ${r.restored} banner${r.restored === 1 ? "" : "s"} put back` : r.error);
      setChanges([]);
      router.refresh();
    } catch {
      setMsg("Couldn't undo.");
    } finally {
      setUndoing(false);
    }
  };

  if (phase === "run") {
    return (
      <span className="flex items-center gap-2 text-sm text-muted" role="status">
        Banners {prog.i}/{prog.n}…
        <button type="button" onClick={() => (stop.current = true)} className="text-xs underline underline-offset-2 hover:text-fg">
          Stop
        </button>
      </span>
    );
  }
  if (phase === "ask") {
    return (
      <span className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">
          Use the first image of {Math.min(count, BANNERS_PER_RUN)} note{count === 1 ? "" : "s"} as the banner? Notes with their own picture or an AI cover are kept.
        </span>
        <button type="button" onClick={() => void run()} className="rounded-md border border-edge bg-subtle px-3 py-1.5 transition-colors hover:bg-hover">
          Start
        </button>
        <button type="button" onClick={() => setPhase("idle")} className="text-xs text-muted underline underline-offset-2 hover:text-fg">
          Cancel
        </button>
      </span>
    );
  }
  const parts = [`${prog.set} banner${prog.set === 1 ? "" : "s"} set`];
  if (prog.kept) parts.push(`${prog.kept} kept`);
  if (prog.none) parts.push(`${prog.none} no image`);
  if (prog.failed) parts.push(`${prog.failed} couldn't load`);
  return (
    <>
      {phase === "done" && (
        <span className="flex items-center gap-2 text-sm text-muted" role="status">
          {msg ?? parts.join(" · ")}
          {!msg && changes.length > 0 && (
            <button type="button" disabled={undoing} onClick={() => void undo()} className="text-xs underline underline-offset-2 hover:text-fg">
              {undoing ? "Undoing…" : "Undo"}
            </button>
          )}
        </span>
      )}
      <button
        type="button"
        disabled={!count}
        onClick={() => setPhase("ask")}
        title={count ? `Use each selected note's first image as its banner (up to ${BANNERS_PER_RUN} at a time)` : "Select notes to set their banners"}
        className="rounded-md border border-edge px-3 py-1.5 text-sm transition-colors hover:bg-subtle disabled:opacity-40"
      >
        🖼 Banner from text
      </button>
    </>
  );
}
