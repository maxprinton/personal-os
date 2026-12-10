"use client";

import { useEffect, useState } from "react";
import Section from "@/components/ui/Section";
import { BulkClasses } from "@/components/WorkBulk";
import WorkTable from "@/components/WorkTable";
import type { Suggestions } from "@/components/WorkForms";
import type { WorkClass } from "@/lib/work-log";

const KEY = "teaching-hide-upcoming";
const GHOST = "rounded-md border border-line-strong px-2.5 py-1 text-xs font-medium transition-colors hover:bg-subtle";

/**
 * The month's class list and the teacher/video table, with one toggle that hides or shows the upcoming classes
 * (dated tomorrow or later). Hidden by default; the choice is remembered on this device. The Excel export is not affected.
 */
export default function TeachingClassLists({
  classes,
  today,
  endedIds,
  map,
  suggestions,
  monthLabel,
}: {
  classes: WorkClass[];
  today: string;
  endedIds: string[];
  map: Record<string, string>;
  suggestions: Suggestions;
  monthLabel: string;
}) {
  const [hide, setHide] = useState(true);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(KEY) === "0") setHide(false);
    } catch {}
  }, []);
  function toggle() {
    const next = !hide;
    setHide(next);
    try {
      window.localStorage.setItem(KEY, next ? "1" : "0");
    } catch {}
  }

  const upcoming = classes.filter((c) => c.class_date > today).length;
  const visible = hide ? classes.filter((c) => c.class_date <= today) : classes;
  const ended = new Set(endedIds);
  const button =
    upcoming > 0 ? (
      <button type="button" className={GHOST} onClick={toggle} aria-pressed={!hide}>
        {hide ? `Show upcoming (${upcoming})` : "Hide upcoming"}
      </button>
    ) : undefined;

  return (
    <>
      <Section title="Classes" count={visible.length} action={button}>
        {classes.length === 0 ? (
          <p className="text-sm text-muted">No classes in {monthLabel} yet.</p>
        ) : visible.length === 0 ? (
          <p className="text-sm text-muted">
            All {upcoming} {upcoming === 1 ? "class" : "classes"} in {monthLabel} are upcoming and hidden.
          </p>
        ) : (
          <>
            <BulkClasses items={[...visible].reverse().map((c) => ({ c, ended: ended.has(c.id) }))} suggestions={suggestions} />
            {hide && upcoming > 0 && (
              <p className="text-xs text-faint">
                {upcoming} upcoming {upcoming === 1 ? "class is" : "classes are"} hidden.
              </p>
            )}
          </>
        )}
      </Section>

      <Section title="Teacher and video for each class">
        <WorkTable classes={visible} map={map} people={suggestions.people} />
      </Section>
    </>
  );
}
