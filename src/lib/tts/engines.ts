"use client";
// Read aloud (BL-126): makes the audio for one sentence on this device.
// English: Kokoro, in a background worker (WebGPU when the graphics card allows it, otherwise the CPU).
// Spanish: Piper, in the page (it is light). Both become MP3 in the worker; WAV only if MP3 fails.
import { WORKER_SOURCE } from "@/lib/tts/worker";
import type { FileEngine } from "@/lib/tts/settings";

export type Made = { blob: Blob; duration: number; ext: "mp3" | "wav" };
export type EngineProgress = { label: string; pct: number };

const PIPER_URLS = ["https://cdn.jsdelivr.net/npm/@mintplex-labs/piper-tts-web@1.0.4/+esm", "https://esm.sh/@mintplex-labs/piper-tts-web@1.0.4"];

type Pending = { resolve: (v: WorkerReply) => void; reject: (e: Error) => void };
type WorkerReply = { id: number; ok: boolean; error?: string; mp3?: ArrayBuffer; pcm?: Int16Array; rate?: number; duration?: number };

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();
const listeners = new Set<(p: EngineProgress) => void>();

/** Download progress of the voices (first time only). */
export function onEngineProgress(fn: (p: EngineProgress) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const emit = (p: EngineProgress) => listeners.forEach((fn) => fn(p));

function getWorker() {
  if (worker) return worker;
  const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
  worker = new Worker(url, { type: "module", name: "read-aloud" });
  worker.onmessage = (ev: MessageEvent) => {
    const m = ev.data as WorkerReply & { type?: string; label?: string; pct?: number };
    if (m.type === "progress") return emit({ label: m.label ?? "Voice", pct: m.pct ?? 0 });
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve(m);
    else p.reject(new Error(m.error || "The voice failed"));
  };
  worker.onerror = (e) => {
    const err = new Error(e.message || "The voice worker stopped");
    pending.forEach((p) => p.reject(err));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function ask(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<WorkerReply> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ ...msg, id }, transfer);
  });
}

/** 16-bit mono WAV (when MP3 encoding is not possible). */
function wavBlob(pcm: Int16Array, rate: number) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);
  return new Blob([buf], { type: "audio/wav" });
}

/** WAV file → mono 16-bit samples (Piper gives WAV). */
export function readWav(buf: ArrayBuffer): { pcm: Int16Array; rate: number } {
  const v = new DataView(buf);
  let rate = 22050;
  let bits = 16;
  let channels = 1;
  let at = 12;
  while (at + 8 <= v.byteLength) {
    const id = String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
    const size = v.getUint32(at + 4, true);
    if (id === "fmt ") {
      channels = v.getUint16(at + 10, true);
      rate = v.getUint32(at + 12, true);
      bits = v.getUint16(at + 22, true);
    } else if (id === "data") {
      const start = at + 8;
      const end = Math.min(v.byteLength, start + size);
      if (bits === 16) {
        const all = new Int16Array(buf.slice(start, end - ((end - start) % 2)));
        if (channels === 1) return { pcm: all, rate };
        const mono = new Int16Array(Math.floor(all.length / channels));
        for (let i = 0; i < mono.length; i++) mono[i] = all[i * channels];
        return { pcm: mono, rate };
      }
      if (bits === 32) {
        const f = new Float32Array(buf.slice(start, end - ((end - start) % 4)));
        const mono = new Int16Array(Math.floor(f.length / channels));
        for (let i = 0; i < mono.length; i++) mono[i] = Math.max(-1, Math.min(1, f[i * channels])) * 0x7fff;
        return { pcm: mono, rate };
      }
      throw new Error(`Unsupported WAV (${bits} bit)`);
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("The Spanish voice gave no sound");
}

type PiperModule = { TtsSession: { create(o: { voiceId: string; progress?: (p: { loaded: number; total: number }) => void }): Promise<{ predict(text: string): Promise<Blob> }>; _instance: unknown } };
let piperMod: PiperModule | null = null;
let piperSession: { voice: string; s: { predict(text: string): Promise<Blob> } } | null = null;

async function loadPiper(voice: string) {
  if (!piperMod) {
    let last: unknown = null;
    for (const u of PIPER_URLS) {
      try {
        piperMod = (await import(/* webpackIgnore: true */ u)) as PiperModule;
        break;
      } catch (e) {
        last = e;
      }
    }
    if (!piperMod) throw last instanceof Error ? last : new Error("The Spanish voice did not load");
  }
  if (piperSession?.voice === voice) return piperSession.s;
  piperMod.TtsSession._instance = null; // one session per voice
  const s = await piperMod.TtsSession.create({
    voiceId: voice,
    progress: (p) => p?.total && emit({ label: "Spanish voice", pct: Math.round((p.loaded / p.total) * 100) }),
  });
  piperSession = { voice, s };
  return s;
}

async function finish(r: WorkerReply): Promise<Made> {
  if (r.mp3) return { blob: new Blob([r.mp3], { type: "audio/mpeg" }), duration: r.duration ?? 0, ext: "mp3" };
  if (r.pcm && r.rate) return { blob: wavBlob(r.pcm, r.rate), duration: r.duration ?? 0, ext: "wav" };
  throw new Error("No sound was made");
}

/** Makes one sentence. */
export async function makeAudio(engine: FileEngine, voice: string, text: string): Promise<Made> {
  if (engine === "kokoro") return finish(await ask({ type: "kokoro", voice, text }));
  const s = await loadPiper(voice);
  const wav = await s.predict(text);
  const { pcm, rate } = readWav(await wav.arrayBuffer());
  try {
    const copy = pcm.slice(); // the copy moves to the worker; the original stays here in case MP3 fails
    return await finish(await ask({ type: "encode", pcm: copy, rate }, [copy.buffer]));
  } catch {
    return { blob: wavBlob(pcm, rate), duration: pcm.length / rate, ext: "wav" };
  }
}

/** Downloads a voice ahead of time (Settings → "Get the voices now"). */
export async function preloadEngine(engine: FileEngine, voice: string) {
  if (engine === "kokoro") await ask({ type: "load" });
  else await loadPiper(voice);
}
