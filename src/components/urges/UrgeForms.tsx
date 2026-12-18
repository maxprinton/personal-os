"use client";
// Urges add-on (BL-141): the page's forms — log an urge, the settings, and the delete button of a row.
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { addUrge, deleteUrge, saveUrgeSettings, type UrgeResult } from "@/app/urges-actions";
import { INSTEAD, MOODS, TRIGGERS, type UrgeSettings } from "@/lib/urges/model";

const INPUT = "rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm text-fg";
const PRIMARY = "rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-50";
const CHIP = "rounded-full border px-3 py-1 text-sm transition-colors";
const chip = (on: boolean) => `${CHIP} ${on ? "border-accent bg-accent text-accent-fg" : "border-line-strong hover:bg-subtle"}`;

/** One row of tap-to-pick answers (like the bot's buttons), kept in a hidden input. */
function Pick({ name, label, options, value, onChange }: { name: string; label: string; options: readonly { v: string; t: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs text-muted">{label}</legend>
      <input type="hidden" name={name} value={value} />
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button key={o.v} type="button" onClick={() => onChange(value === o.v ? "" : o.v)} className={chip(value === o.v)}>
            {o.t}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const opts = (list: readonly string[]) => list.map((v) => ({ v, t: v }));

export function LogUrgeForm({ today, nowTime }: { today: string; nowTime: string }) {
  const [state, action, pending] = useActionState<UrgeResult, FormData>(addUrge, {});
  const [strength, setStrength] = useState("");
  const [used, setUsed] = useState("");
  const [trigger, setTrigger] = useState("");
  const [mood, setMood] = useState("");
  const [instead, setInstead] = useState("");
  const [helped, setHelped] = useState("");
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) {
      form.current?.reset();
      setStrength("");
      setUsed("");
      setTrigger("");
      setMood("");
      setInstead("");
      setHelped("");
    }
  }, [state]);
  return (
    <form ref={form} action={action} className="space-y-4">
      <Pick name="strength" label="How strong, 1 to 10?" options={Array.from({ length: 10 }, (_, i) => ({ v: String(i + 1), t: String(i + 1) }))} value={strength} onChange={setStrength} />
      <Pick name="used" label="Did you use?" options={[{ v: "no", t: "No" }, { v: "yes", t: "Yes" }]} value={used} onChange={setUsed} />
      <Pick name="trigger" label="What set it off?" options={opts(TRIGGERS)} value={trigger} onChange={setTrigger} />
      <Pick name="mood" label="How did you feel?" options={opts(MOODS)} value={mood} onChange={setMood} />
      <Pick
        name="instead"
        label={used === "yes" ? "Did you try anything first?" : "What did you do instead?"}
        options={used === "yes" ? INSTEAD.map((v) => ({ v, t: v === "Nothing" ? "Didn't try anything" : v })) : opts(INSTEAD)}
        value={instead}
        onChange={setInstead}
      />
      {used !== "yes" && instead && instead !== "Nothing" && (
        <Pick name="helped" label="Did it help?" options={[{ v: "yes", t: "Yes" }, { v: "a_bit", t: "A bit" }, { v: "no", t: "No" }]} value={helped} onChange={setHelped} />
      )}
      <div className="grid gap-3 sm:grid-cols-[auto_auto_1fr]">
        <label className="space-y-1 text-xs text-muted">
          Day
          <input type="date" name="date" defaultValue={today} max={today} className={`${INPUT} w-full`} />
        </label>
        <label className="space-y-1 text-xs text-muted">
          Time
          <input type="time" name="time" defaultValue={nowTime} className={`${INPUT} w-full`} />
        </label>
        <label className="space-y-1 text-xs text-muted">
          Note (optional)
          <input name="note" maxLength={2000} placeholder="Anything worth remembering" className={`${INPUT} w-full`} />
        </label>
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending || !strength || !used} className={PRIMARY}>
          {pending ? "Saving…" : "Save"}
        </button>
        {state.error && <p className="text-sm text-danger">{state.error}</p>}
        {state.ok && <p className="text-sm text-success">Saved ✓</p>}
      </div>
    </form>
  );
}

export function UrgeSettingsForm({ settings }: { settings: UrgeSettings }) {
  const [state, action, pending] = useActionState<UrgeResult, FormData>(saveUrgeSettings, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-4">
      <label className="space-y-1 text-xs text-muted">
        Weekly limit (times)
        <input type="number" name="weekly_limit" min={0} max={70} step={1} defaultValue={settings.weekly_limit ?? ""} placeholder="none" className={`${INPUT} block w-28`} />
      </label>
      <label className="flex items-center gap-2 pb-2 text-sm">
        <input type="checkbox" name="checkin_enabled" defaultChecked={settings.checkin_enabled} />
        Evening check-in on Telegram
      </label>
      <label className="space-y-1 text-xs text-muted">
        At
        <input type="time" name="checkin_time" defaultValue={settings.checkin_time} className={`${INPUT} block`} />
      </label>
      <button type="submit" disabled={pending} className={PRIMARY}>
        {pending ? "Saving…" : "Save settings"}
      </button>
      {state.error && <p className="text-sm text-danger">{state.error}</p>}
      {state.ok && <p className="text-sm text-success">Saved ✓</p>}
    </form>
  );
}

export function DeleteUrge({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const [sure, setSure] = useState(false);
  if (!sure) {
    return (
      <button type="button" onClick={() => setSure(true)} className="text-xs text-faint hover:text-danger">
        Delete
      </button>
    );
  }
  return (
    <span className="flex gap-2 text-xs">
      <button type="button" disabled={pending} onClick={() => start(async () => void (await deleteUrge(id)))} className="font-medium text-danger">
        {pending ? "…" : "Delete it"}
      </button>
      <button type="button" onClick={() => setSure(false)} className="text-faint">
        Keep
      </button>
    </span>
  );
}
