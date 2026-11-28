"use client";
// Read aloud (BL-126): the browser's own voices, read live (no files). On the PC in Edge these include
// Microsoft's "Natural" voices; on the phone, Google's. Also guards against the Edge bug where the Natural
// voices load with "undefined" names and the browser silently falls back to a robotic voice.
import type { ReadLang } from "@/lib/tts/extract";

export const LANG_TAG: Record<ReadLang, string> = { en: "en-US", es: "es-MX" };

export function speechAvailable() {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

/** The voice list (it arrives late in some browsers). */
export function loadVoices(timeout = 2500): Promise<SpeechSynthesisVoice[]> {
  if (!speechAvailable()) return Promise.resolve([]);
  const now = window.speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      window.speechSynthesis.removeEventListener("voiceschanged", done);
      resolve(window.speechSynthesis.getVoices());
    };
    window.speechSynthesis.addEventListener("voiceschanged", done);
    setTimeout(done, timeout);
  });
}

export const isNatural = (v: SpeechSynthesisVoice) => /natural|online|neural/i.test(v.name);
/** The Edge bug: "Microsoft undefined Online (Natural) - undefined". */
export const voicesBroken = (list: SpeechSynthesisVoice[]) => list.some((v) => /\bundefined\b/i.test(v.name) || !v.lang);

const langOf = (v: SpeechSynthesisVoice) => (v.lang || "").toLowerCase().replace("_", "-");

/** Voices for one language, best first (Natural, then the region we prefer, then Google). */
export function voicesFor(list: SpeechSynthesisVoice[], lang: ReadLang) {
  const tag = LANG_TAG[lang].toLowerCase();
  const score = (v: SpeechSynthesisVoice) => (isNatural(v) ? 100 : 0) + (langOf(v) === tag ? 10 : 0) + (/google/i.test(v.name) ? 5 : 0) + (v.localService ? 0 : 1);
  return list.filter((v) => langOf(v).startsWith(lang) && !/\bundefined\b/i.test(v.name)).sort((a, b) => score(b) - score(a));
}

/** The voice to use: the one chosen in Settings if this device has it, otherwise the best one here. */
export function pickVoice(list: SpeechSynthesisVoice[], lang: ReadLang, preferred: string | null): SpeechSynthesisVoice | null {
  const options = voicesFor(list, lang);
  if (preferred) {
    const exact = options.find((v) => v.name === preferred);
    if (exact) return exact;
  }
  return options[0] ?? null;
}

export type LiveCheck = { voice: SpeechSynthesisVoice | null; natural: boolean; broken: boolean };

export async function checkLive(lang: ReadLang, preferred: string | null): Promise<LiveCheck> {
  const list = await loadVoices();
  const voice = pickVoice(list, lang, preferred);
  return { voice, natural: !!voice && isNatural(voice), broken: voicesBroken(list) };
}

/** Says one sentence; resolves when it ends (or is stopped). */
export function speak(text: string, voice: SpeechSynthesisVoice | null, lang: ReadLang, rate: number): Promise<"end" | "stopped" | "error"> {
  return new Promise((resolve) => {
    if (!speechAvailable()) return resolve("error");
    const u = new SpeechSynthesisUtterance(text);
    if (voice) u.voice = voice;
    u.lang = voice?.lang || LANG_TAG[lang];
    u.rate = Math.max(0.5, Math.min(2, rate));
    let settled = false;
    const end = (r: "end" | "stopped" | "error") => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    u.onend = () => end("end");
    u.onerror = (e) => end(e.error === "interrupted" || e.error === "canceled" ? "stopped" : "error");
    window.speechSynthesis.speak(u);
  });
}

export function stopSpeaking() {
  if (speechAvailable()) window.speechSynthesis.cancel();
}
