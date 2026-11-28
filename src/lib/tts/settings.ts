// Read aloud (BL-126): engines, voices and settings. Shared by every device (table tts_settings), so the
// phone looks for the same audio files the PC made. Speed is applied while playing, never baked into files.
import type { ReadLang } from "@/lib/tts/extract";

export type FileEngine = "kokoro" | "piper";
export type Engine = FileEngine | "edge";

export type TtsSettings = {
  en: { engine: "kokoro" | "edge"; kokoroVoice: string; edgeVoice: string | null };
  es: { engine: "piper" | "edge"; piperVoice: string; edgeVoice: string | null };
  speed: number;
};

export const KOKORO_VOICES: { id: string; name: string }[] = [
  { id: "af_heart", name: "Heart · US woman" },
  { id: "af_bella", name: "Bella · US woman" },
  { id: "af_nicole", name: "Nicole · US woman, soft" },
  { id: "af_sarah", name: "Sarah · US woman" },
  { id: "af_sky", name: "Sky · US woman" },
  { id: "am_michael", name: "Michael · US man" },
  { id: "am_fenrir", name: "Fenrir · US man" },
  { id: "am_puck", name: "Puck · US man" },
  { id: "bf_emma", name: "Emma · UK woman" },
  { id: "bm_george", name: "George · UK man" },
  { id: "bm_fable", name: "Fable · UK man" },
];

export const PIPER_VOICES: { id: string; name: string }[] = [
  { id: "es_MX-claude-high", name: "Claude · México, hombre (mejor calidad)" },
  { id: "es_MX-ald-medium", name: "Ald · México, hombre" },
  { id: "es_ES-davefx-medium", name: "Davefx · España, hombre" },
  { id: "es_ES-sharvard-medium", name: "Sharvard · España" },
];

export const DEFAULT_SETTINGS: TtsSettings = {
  en: { engine: "kokoro", kokoroVoice: "af_heart", edgeVoice: null },
  es: { engine: "piper", piperVoice: "es_MX-claude-high", edgeVoice: null },
  speed: 1,
};

export const SPEEDS = [0.75, 0.9, 1, 1.15, 1.25, 1.5, 1.75, 2];

const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
const voiceOf = (v: unknown, list: { id: string }[], d: string) => (typeof v === "string" && list.some((x) => x.id === v) ? v : d);
const nameOrNull = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);

/** Whatever is stored → valid settings (unknown values fall back to the defaults). */
export function normalizeSettings(raw: unknown): TtsSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | number | undefined>;
  const en = (typeof r.en === "object" && r.en) || {};
  const es = (typeof r.es === "object" && r.es) || {};
  const speed = typeof r.speed === "number" && r.speed >= 0.5 && r.speed <= 2.5 ? r.speed : 1;
  return {
    en: {
      engine: pick(en.engine, ["kokoro", "edge"] as const, "kokoro"),
      kokoroVoice: voiceOf(en.kokoroVoice, KOKORO_VOICES, DEFAULT_SETTINGS.en.kokoroVoice),
      edgeVoice: nameOrNull(en.edgeVoice),
    },
    es: {
      engine: pick(es.engine, ["piper", "edge"] as const, "piper"),
      piperVoice: voiceOf(es.piperVoice, PIPER_VOICES, DEFAULT_SETTINGS.es.piperVoice),
      edgeVoice: nameOrNull(es.edgeVoice),
    },
    speed,
  };
}

/** The engine and voice used for one language. */
export function voiceFor(s: TtsSettings, lang: ReadLang): { engine: Engine; voice: string } {
  if (lang === "es") return s.es.engine === "edge" ? { engine: "edge", voice: s.es.edgeVoice ?? "" } : { engine: "piper", voice: s.es.piperVoice };
  return s.en.engine === "edge" ? { engine: "edge", voice: s.en.edgeVoice ?? "" } : { engine: "kokoro", voice: s.en.kokoroVoice };
}

/** Same sentence + same engine + same voice = same file (on every device). */
export async function clipHash(engine: FileEngine, voice: string, text: string) {
  const data = new TextEncoder().encode(`v1|${engine}|${voice}|${text.trim()}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

export const clipPath = (userId: string, hash: string) => `${userId}/${hash.slice(0, 2)}/${hash}.mp3`;

/** Language stored on the note (Language property, option ids "en" / "es"); empty = English. */
export const noteLang = (v: unknown): ReadLang => (v === "es" ? "es" : "en");
