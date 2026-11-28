"use client";

// Settings → Read aloud (BL-126): the voice for each language (with a preview), the default speed,
// whether this device makes audio files, and the saved audio (size, delete all).
import { useEffect, useState } from "react";
import { DEFAULT_SETTINGS, KOKORO_VOICES, PIPER_VOICES, SPEEDS, type TtsSettings } from "@/lib/tts/settings";
import { deviceMakesAudio, loadTtsSettings, saveTtsSettings, setDeviceMakesAudio } from "@/lib/tts/data";
import { CLEANUP_DAYS, deleteAllClips, storageUsed } from "@/lib/tts/clips";
import { loadVoices, voicesFor, isNatural, speak, stopSpeaking, voicesBroken } from "@/lib/tts/speech";
import { makeAudio, onEngineProgress, preloadEngine } from "@/lib/tts/engines";
import { getPlayer } from "@/lib/tts/player";
import type { ReadLang } from "@/lib/tts/extract";

const SAMPLE: Record<ReadLang, string> = {
  en: "Hi! This is how your notes will sound when Personal OS reads them to you.",
  es: "¡Hola! Así se van a escuchar tus notas cuando Personal OS te las lea.",
};

const btn = "rounded-md border border-line px-2.5 py-1 text-sm hover:bg-subtle disabled:opacity-50";

export default function ReadAloudSettings() {
  const [s, setS] = useState<TtsSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [maker, setMaker] = useState(true);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [used, setUsed] = useState<{ files: number; bytes: number; seconds: number } | null>(null);
  const [dl, setDl] = useState<string | null>(null);

  useEffect(() => {
    void loadTtsSettings(true).then((x) => (setS(x), setLoaded(true)));
    setMaker(deviceMakesAudio());
    void loadVoices().then(setVoices);
    void storageUsed().then(setUsed).catch(() => setUsed(null));
    return onEngineProgress((p) => setDl(p.pct >= 100 ? null : `Downloading the ${p.label.toLowerCase()}… ${p.pct}%`));
  }, []);

  async function save(next: TtsSettings) {
    setS(next);
    const r = await saveTtsSettings(next);
    setMsg(r.error ?? "Saved ✓");
    setTimeout(() => setMsg(null), 2500);
  }

  async function preview(lang: ReadLang) {
    stopSpeaking();
    const v = lang === "en" ? s.en : s.es;
    setBusy(`preview-${lang}`);
    try {
      if (v.engine === "edge") {
        const voice = voicesFor(voices, lang).find((x) => x.name === v.edgeVoice) ?? voicesFor(voices, lang)[0] ?? null;
        await speak(SAMPLE[lang], voice, lang, s.speed);
      } else {
        const engine = lang === "en" ? "kokoro" : "piper";
        const voice = lang === "en" ? s.en.kokoroVoice : s.es.piperVoice;
        const made = await makeAudio(engine, voice, SAMPLE[lang]);
        const a = new Audio(URL.createObjectURL(made.blob));
        a.playbackRate = s.speed;
        await a.play();
      }
    } catch (e) {
      setMsg(`Preview failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(null);
    }
  }

  async function getVoicesNow() {
    setBusy("preload");
    try {
      await preloadEngine("kokoro", s.en.kokoroVoice);
      await preloadEngine("piper", s.es.piperVoice);
      setMsg("Both voices are on this device ✓");
    } catch (e) {
      setMsg(`Couldn't download the voices: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(null);
    }
  }

  const edgeFor = (lang: ReadLang) => voicesFor(voices, lang);
  const broken = voicesBroken(voices);
  const mb = used ? (used.bytes / 1024 / 1024).toFixed(1) : "…";

  return (
    <section id="read-aloud" className="space-y-4 card p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-medium">🔊 Read aloud</h2>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
      <p className="text-sm text-muted">
        Notes are read in their <b>Language</b> (a property under the title; English unless you set Spanish). Kokoro and Piper make audio files on the computer, so the phone can play them too, even locked. Edge Natural reads live in the browser (best in Edge on the PC).
      </p>
      {!loaded && <p className="text-sm text-faint">Loading…</p>}

      {/* English */}
      <div className="space-y-2 rounded-lg border border-line p-3">
        <p className="text-sm font-semibold">English</p>
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="radio" name="en-engine" checked={s.en.engine === "kokoro"} onChange={() => void save({ ...s, en: { ...s.en, engine: "kokoro" } })} /> Kokoro <span className="text-faint">(files, private)</span>
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" name="en-engine" checked={s.en.engine === "edge"} onChange={() => void save({ ...s, en: { ...s.en, engine: "edge" } })} /> Edge Natural <span className="text-faint">(live)</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {s.en.engine === "kokoro" ? (
            <select className="rounded-md border border-line bg-surface px-2 py-1 text-sm" value={s.en.kokoroVoice} onChange={(e) => void save({ ...s, en: { ...s.en, kokoroVoice: e.target.value } })}>
              {KOKORO_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          ) : (
            <EdgeSelect list={edgeFor("en")} value={s.en.edgeVoice} onChange={(name) => void save({ ...s, en: { ...s.en, edgeVoice: name } })} />
          )}
          <button type="button" className={btn} disabled={!!busy || (s.en.engine === "kokoro" && !maker)} onClick={() => void preview("en")} title={s.en.engine === "kokoro" && !maker ? "Previews of file voices run on the computer" : "Hear it"}>
            {busy === "preview-en" ? "…" : "▶ Preview"}
          </button>
        </div>
      </div>

      {/* Spanish */}
      <div className="space-y-2 rounded-lg border border-line p-3">
        <p className="text-sm font-semibold">Spanish</p>
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="radio" name="es-engine" checked={s.es.engine === "piper"} onChange={() => void save({ ...s, es: { ...s.es, engine: "piper" } })} /> Piper <span className="text-faint">(files, private, a bit robotic)</span>
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" name="es-engine" checked={s.es.engine === "edge"} onChange={() => void save({ ...s, es: { ...s.es, engine: "edge" } })} /> Edge Natural <span className="text-faint">(live)</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {s.es.engine === "piper" ? (
            <select className="rounded-md border border-line bg-surface px-2 py-1 text-sm" value={s.es.piperVoice} onChange={(e) => void save({ ...s, es: { ...s.es, piperVoice: e.target.value } })}>
              {PIPER_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          ) : (
            <EdgeSelect list={edgeFor("es")} value={s.es.edgeVoice} onChange={(name) => void save({ ...s, es: { ...s.es, edgeVoice: name } })} />
          )}
          <button type="button" className={btn} disabled={!!busy || (s.es.engine === "piper" && !maker)} onClick={() => void preview("es")}>
            {busy === "preview-es" ? "…" : "▶ Preview"}
          </button>
        </div>
      </div>

      {(s.en.engine === "edge" || s.es.engine === "edge") && (broken || !voices.some(isNatural)) && (
        <p className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
          {broken ? "This browser's voice list loaded broken (a known Edge bug; updating Edge fixes it)." : "This browser has no Natural voices (open Personal OS in Microsoft Edge for them)."} When that happens, the computer reads with Kokoro / Piper instead of a robotic voice.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          Default speed
          <select className="rounded-md border border-line bg-surface px-2 py-1" value={s.speed} onChange={(e) => (void save({ ...s, speed: Number(e.target.value) }), getPlayer().setSpeed(Number(e.target.value)))}>
            {SPEEDS.map((v) => (
              <option key={v} value={v}>
                {v}×
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="space-y-2 rounded-lg border border-line p-3 text-sm">
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={maker}
            onChange={(e) => {
              setDeviceMakesAudio(e.target.checked);
              setMaker(e.target.checked);
            }}
          />
          <span>
            <b>This device makes the audio files</b>
            <span className="block text-xs text-muted">On for the computer, off for the phone. A device that doesn&apos;t make audio reads new notes with its own voice and asks the computer to make the files (next time Personal OS is open there).</span>
          </span>
        </label>
        {maker && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={btn} disabled={!!busy} onClick={() => void getVoicesNow()}>
              {busy === "preload" ? "Downloading…" : "⬇ Get the voices now"}
            </button>
            <span className="text-xs text-muted">{dl ?? "Optional: English is about 90 MB (up to 330 MB when the graphics card does the work) and Spanish about 60 MB, downloaded once. Otherwise the first read does it."}</span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted">
          Saved audio: {used ? `${used.files} sentences · ${mb} MB · ${Math.round(used.seconds / 60)} min` : "…"}. Audio not played for {CLEANUP_DAYS} days is deleted by itself (made again if you play it).
        </span>
        <button
          type="button"
          className={`${btn} text-danger`}
          disabled={!!busy || !used?.files}
          onClick={async () => {
            if (!confirm("Delete all the saved audio? It is made again the next time you play a note.")) return;
            setBusy("delete");
            const n = await deleteAllClips().catch(() => 0);
            setUsed(await storageUsed().catch(() => null));
            setBusy(null);
            setMsg(`${n} audio files deleted`);
          }}
        >
          {busy === "delete" ? "Deleting…" : "Delete all saved audio"}
        </button>
      </div>
    </section>
  );
}

function EdgeSelect({ list, value, onChange }: { list: SpeechSynthesisVoice[]; value: string | null; onChange: (name: string | null) => void }) {
  if (!list.length) return <span className="text-sm text-faint">No voices for this language in this browser.</span>;
  const val = value && list.some((v) => v.name === value) ? value : "";
  return (
    <select className="max-w-full rounded-md border border-line bg-surface px-2 py-1 text-sm" value={val} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Best available ({list[0].name})</option>
      {list.map((v) => (
        <option key={v.name} value={v.name}>
          {isNatural(v) ? "★ " : ""}
          {v.name}
        </option>
      ))}
    </select>
  );
}
