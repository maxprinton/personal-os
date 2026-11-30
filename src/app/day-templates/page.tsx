import { createClient } from "@/lib/supabase/server";
import { currentUserId } from "@/lib/calendar/model";
import { isMobileRequest } from "@/lib/device";
import { getDaysSettings, getTemplates } from "@/lib/days/model";
import { blockFlags } from "@/lib/days/protect";
import TemplatesEditor from "@/components/days/TemplatesEditor";

export const dynamic = "force-dynamic";

/** Smarter days (BL-136): day templates built from your own blocks, the weekly default, anchors and protected blocks. */
export default async function DayTemplatesPage() {
  const supabase = await createClient();
  const userId = await currentUserId(supabase);
  if (!userId) return null;
  const [templates, flags, settings, mobile] = await Promise.all([
    getTemplates(supabase, userId),
    blockFlags(supabase, userId),
    getDaysSettings(supabase, userId),
    isMobileRequest(),
  ]);
  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-8 lg:py-9">
      <header>
        <h1 className="font-display text-3xl font-bold tracking-tight">Day templates</h1>
        <p className="mt-1 text-muted">
          Your own days, saved. When your uncle or cousin doesn&apos;t come in, one tap applies your counter day from that moment. The weekly pattern is never
          rewritten.
        </p>
      </header>
      <TemplatesEditor templates={templates} flags={flags} enabled={settings.enabled} readOnly={mobile} />
    </main>
  );
}
