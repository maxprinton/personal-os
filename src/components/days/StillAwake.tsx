"use client";

// "Still awake" (BL-136): each tap moves last night's bedtime to 5 minutes after the tap.
import { useState } from "react";
import { stillAwake } from "@/app/day-actions";

export default function StillAwake({ className = "" }: { className?: string }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${className}`}>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await stillAwake();
          setBusy(false);
          setNote(r.error ?? r.notice ?? null);
        }}
        className="rounded-md border border-indigo-300/60 bg-indigo-950/40 px-3 py-1.5 text-sm font-medium text-indigo-100 hover:bg-indigo-900/50 disabled:opacity-50"
        title="Tap whenever you are still awake: you fall asleep about 5 minutes after your last tap"
      >
        😴 Still awake
      </button>
      {note && <span className="text-xs text-muted">{note}</span>}
    </span>
  );
}
