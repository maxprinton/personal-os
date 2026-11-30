"use client";

// Smarter days (BL-136): the switch and the re-plan taps in the Focus panel. Shows nothing until you have templates.
import { useEffect, useState } from "react";
import { listDayTemplates } from "@/app/day-actions";
import { DayTaps } from "@/components/days/DayPanel";
import { TEMPLATE_KIND_LABEL, type TemplateKind } from "@/lib/days/model";

export default function FocusDayTaps() {
  const [kinds, setKinds] = useState<TemplateKind[] | null>(null);
  useEffect(() => {
    listDayTemplates().then((r) => setKinds([...new Set(r.templates.map((t) => t.kind))].filter((k) => k !== "other")));
  }, []);
  if (!kinds || !kinds.length) return null;
  return (
    <div className="border-t border-line pt-2">
      <DayTaps compact view={{ switches: kinds.map((k) => ({ kind: k, label: TEMPLATE_KIND_LABEL[k] })), templates: [], applied: null }} />
    </div>
  );
}
