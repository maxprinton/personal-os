"use client";
// Read aloud (BL-126): the player. One per app (it keeps playing while you move between pages).
// Files mode: one saved MP3 per sentence, played one after another (works with the phone locked).
// Live mode: the browser's own voice (Edge Natural on the PC; the phone's voice while the PC hasn't made the audio).
// The PC makes missing audio as it reads (next sentences first) and, in the background, for notes the phone asked for.
import { extractPlain, extractReadable, type ReadDoc, type ReadLang } from "@/lib/tts/extract";
import { clipHash, voiceFor, type FileEngine, type TtsSettings, KOKORO_VOICES, PIPER_VOICES } from "@/lib/tts/settings";
import { clipBlob, cleanupOldClips, findClips, saveClip, touchClips, type ClipRow } from "@/lib/tts/clips";
import { makeAudio, onEngineProgress, type EngineProgress } from "@/lib/tts/engines";
import { checkLive, speak, stopSpeaking, speechAvailable } from "@/lib/tts/speech";
import { deviceMakesAudio, finishRequest, getProgress, loadNote, loadTtsSettings, pendingRequests, requestAudio, saveProgress } from "@/lib/tts/data";

export type QueueEntry = { noteId: string; title: string };
export type Item = { kind: "note" | "text"; noteId: string | null; title: string; lang: ReadLang; text?: string };
export type Status = "idle" | "loading" | "playing" | "paused" | "ended" | "error";
export type PlayerState = {
  item: Item | null;
  doc: ReadDoc | null;
  index: number;
  status: Status;
  mode: "files" | "live" | null;
  /** Audio being made on this device: how many sentences of this note have audio. */
  made: { done: number; total: number } | null;
  /** A voice is downloading (first time only). */
  progress: EngineProgress | null;
  message: string | null;
  error: string | null;
  speed: number;
  queue: QueueEntry[];
  /** The note is unlocked for a fix (Edit pressed); Resume reads the new text. */
  editing: boolean;
  /** Started where you stopped last time (so the player offers "Start over"). */
  resumedFrom: number | null;
  voiceLabel: string;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- one job at a time for the voice; the player's next sentences jump the line ------------------------
type Job = { run: () => Promise<void>; urgent: boolean };
const jobs: Job[] = [];
let running = false;
function schedule<T>(fn: () => Promise<T>, urgent: boolean): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const job: Job = { urgent, run: () => fn().then(resolve, reject) };
    if (urgent) {
      const at = jobs.findIndex((j) => !j.urgent);
      if (at < 0) jobs.push(job);
      else jobs.splice(at, 0, job);
    } else jobs.push(job);
    void pump();
  });
}
async function pump() {
  if (running) return;
  running = true;
  try {
    while (jobs.length) {
      const j = jobs.shift()!;
      await j.run().catch(() => {});
    }
  } finally {
    running = false;
  }
}

const voiceName = (engine: string, voice: string) =>
  engine === "kokoro" ? `Kokoro · ${KOKORO_VOICES.find((v) => v.id === voice)?.name ?? voice}` : engine === "piper" ? `Piper · ${PIPER_VOICES.find((v) => v.id === voice)?.name ?? voice}` : voice || "Browser voice";

export class ReadAloudPlayer {
  state: PlayerState = {
    item: null,
    doc: null,
    index: 0,
    status: "idle",
    mode: null,
    made: null,
    progress: null,
    message: null,
    error: null,
    speed: 1,
    queue: [],
    editing: false,
    resumedFrom: null,
    voiceLabel: "",
  };
  private subs = new Set<() => void>();
  private token = 0;
  private audio: HTMLAudioElement | null = null;
  private endWait: ((r: "ended" | "stopped") => void) | null = null;
  private engine: FileEngine | null = null;
  private voice = "";
  private liveVoice: SpeechSynthesisVoice | null = null;
  private hashes: string[] = [];
  private rows = new Map<string, ClipRow>();
  private making = new Map<string, Promise<ClipRow>>();
  private urls = new Map<string, string>();
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private bgTimer: ReturnType<typeof setInterval> | null = null;
  private bgBusy = false;

  constructor() {
    if (typeof window === "undefined") return;
    try {
      const sp = Number(localStorage.getItem("tts:speed"));
      if (sp >= 0.5 && sp <= 2.5) this.state.speed = sp;
      const q = JSON.parse(localStorage.getItem("tts:queue") || "[]");
      if (Array.isArray(q)) this.state.queue = q.filter((e) => e && typeof e.noteId === "string").slice(0, 200);
    } catch {
      // fresh start
    }
    onEngineProgress((p) => this.set({ progress: p.pct >= 100 ? null : p }));
  }

  // ---- state ------------------------------------------------------------------------------------------
  subscribe = (fn: () => void) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };
  getState = () => this.state;
  private set(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    if ("queue" in patch) {
      try {
        localStorage.setItem("tts:queue", JSON.stringify(this.state.queue));
      } catch {
        // not kept
      }
    }
    this.subs.forEach((fn) => fn());
    this.updateMediaSession();
  }

  /** Is this note being read aloud (so its page shows the locked reader)? */
  isReading(noteId: string) {
    const s = this.state;
    return !!s.item && s.item.kind === "note" && s.item.noteId === noteId && !s.editing && s.status !== "idle" && s.status !== "ended" && s.status !== "error";
  }

  // ---- start ------------------------------------------------------------------------------------------
  async playNote(noteId: string, opts: { fromStart?: boolean; startAt?: number; startNear?: string } = {}) {
    const my = this.stopCurrent();
    this.set({ status: "loading", message: null, error: null, editing: false, resumedFrom: null, made: null });
    try {
      const note = await loadNote(noteId);
      if (my !== this.token) return;
      if (!note) throw new Error("That note is gone (deleted or moved to the trash).");
      const doc = extractReadable(note.content, note.lang, note.title);
      if (!doc.sentences.length) throw new Error("There is nothing to read in this note.");
      let start = 0;
      let resumedFrom: number | null = null;
      if (opts.startAt != null) start = Math.max(0, Math.min(doc.sentences.length - 1, opts.startAt));
      else if (opts.startNear) {
        const key = opts.startNear.slice(0, 60);
        const b = doc.blocks.findIndex((x) => key && (x.text.startsWith(key) || x.text.includes(key)));
        if (b >= 0) start = doc.blocks[b].first;
      } else if (!opts.fromStart) {
        const p = await getProgress(noteId);
        if (p && p.sentence > 0 && p.sentence < doc.sentences.length - 1) {
          start = p.sentence;
          resumedFrom = p.sentence;
        }
      }
      if (my !== this.token) return;
      await this.begin(my, { kind: "note", noteId, title: note.title, lang: note.lang }, doc, start);
      this.set({ resumedFrom });
    } catch (e) {
      if (my !== this.token) return;
      const more = this.state.queue.length > 0;
      this.set({ status: "error", error: (e instanceof Error ? e.message : String(e)) + (more ? " Skipping to the next note…" : "") });
      // a queued note that can't be read doesn't stop the queue
      if (more) setTimeout(() => my === this.token && this.playNext(), 2500);
    }
  }

  async playText(text: string, lang: ReadLang, title: string, noteId: string | null = null) {
    const my = this.stopCurrent();
    this.set({ status: "loading", message: null, error: null, editing: false, resumedFrom: null, made: null });
    const doc = extractPlain(text, lang);
    if (!doc.sentences.length) return this.set({ status: "error", error: "There is nothing to read in the selection." });
    await this.begin(my, { kind: "text", noteId, title, lang, text }, doc, 0);
  }

  /** Chooses files or live voice, then starts. */
  private async begin(my: number, item: Item, doc: ReadDoc, start: number) {
    const settings = await loadTtsSettings();
    if (my !== this.token) return;
    try {
      // the default speed from Settings, until you pick one on the player
      if (!localStorage.getItem("tts:speed") && settings.speed !== this.state.speed) this.set({ speed: settings.speed });
    } catch {
      // keep the current speed
    }
    const maker = deviceMakesAudio();
    let { engine, voice } = voiceFor(settings, item.lang);
    let message: string | null = null;
    this.engine = null;
    this.liveVoice = null;
    this.rows = new Map();
    this.hashes = [];
    this.making = new Map();

    if (engine === "edge") {
      const live = await checkLive(item.lang, voice || null);
      if (my !== this.token) return;
      const bad = live.broken || !live.natural;
      if (bad && maker) {
        // Edge's Natural voices are missing or broken: use the file voice instead of a robotic one
        ({ engine, voice } = fileVoice(settings, item.lang));
        message = live.broken ? "Edge's Natural voices loaded broken (update Edge to fix it). Reading with " + voiceName(engine, voice) + " instead." : "No Natural voice in this browser (open Personal OS in Edge for those). Reading with " + voiceName(engine, voice) + " instead.";
      } else {
        if (live.broken) message = "This browser's voices loaded broken; using the best one it has. Updating the browser usually fixes it.";
        this.liveVoice = live.voice;
        this.set({ item, doc, index: start, mode: "live", message, voiceLabel: live.voice?.name ?? "Browser voice" });
        return this.runLive(my, start);
      }
    }

    // A voice that makes files (Kokoro / Piper)
    const fe = engine as FileEngine;
    this.engine = fe;
    this.voice = voice;
    this.hashes = await Promise.all(doc.sentences.map((s) => clipHash(fe, voice, s.text)));
    try {
      this.rows = await findClips(this.hashes);
    } catch (e) {
      if (my === this.token) this.set({ status: "error", error: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (my !== this.token) return;
    const missing = this.hashes.filter((h) => !this.rows.has(h)).length;
    if (missing && !maker) {
      // The phone: read live now, and ask the PC to make the files
      if (item.kind === "note" && item.noteId) void requestAudio(item.noteId);
      const live = await checkLive(item.lang, null);
      if (my !== this.token) return;
      this.liveVoice = live.voice;
      this.engine = null;
      message = (missing === this.hashes.length ? "This note's audio isn't made yet" : "Part of this note changed and its audio isn't made yet") + ", so this device's own voice reads it for now. The PC makes it the next time Personal OS is open there.";
      if (!speechAvailable()) return this.set({ item, doc, index: start, status: "error", error: "This browser has no voice, and the audio isn't made yet. Open the note on the PC first." });
      this.set({ item, doc, index: start, mode: "live", message, voiceLabel: live.voice?.name ?? "This device's voice" });
      return this.runLive(my, start);
    }
    void touchClips(this.hashes.filter((h) => this.rows.has(h))).catch(() => {});
    this.set({ item, doc, index: start, mode: "files", message, voiceLabel: voiceName(fe, voice), made: missing ? { done: this.hashes.length - missing, total: this.hashes.length } : null });
    return this.runFiles(my, start);
  }

  // ---- files mode -------------------------------------------------------------------------------------
  private getAudio() {
    if (this.audio) return this.audio;
    const a = document.createElement("audio");
    a.preload = "auto";
    a.setAttribute("playsinline", "");
    a.onended = () => this.endWait?.("ended");
    a.onerror = () => this.endWait?.("ended");
    this.audio = a;
    return a;
  }

  private madeCount() {
    const total = this.hashes.length;
    const done = this.hashes.filter((h) => this.rows.has(h)).length;
    return done >= total ? null : { done, total };
  }

  /** Audio of sentence i: saved, or made now on this device. */
  private ensureRow(i: number, urgent: boolean): Promise<ClipRow> {
    const hash = this.hashes[i];
    const have = this.rows.get(hash);
    if (have) return Promise.resolve(have);
    const busy = this.making.get(hash);
    if (busy) return busy;
    const engine = this.engine!;
    const voice = this.voice;
    const text = this.state.doc!.sentences[i].text;
    const rows = this.rows;
    const p = schedule(async () => {
      const made = await makeAudio(engine, voice, text);
      const row = await saveClip({ hash, engine, voice, blob: made.blob, duration: made.duration, ext: made.ext, chars: text.length });
      rows.set(hash, row);
      if (rows === this.rows) this.set({ made: this.madeCount() });
      return row;
    }, urgent);
    this.making.set(hash, p);
    p.catch(() => this.making.delete(hash));
    return p;
  }

  private async urlFor(i: number, urgent: boolean) {
    const hash = this.hashes[i];
    const cached = this.urls.get(hash);
    if (cached) return cached;
    const row = await this.ensureRow(i, urgent);
    const blob = await clipBlob(row);
    const url = URL.createObjectURL(blob);
    this.urls.set(hash, url);
    if (this.urls.size > 40) {
      const [k, old] = this.urls.entries().next().value as [string, string];
      if (k !== hash) {
        URL.revokeObjectURL(old);
        this.urls.delete(k);
      }
    }
    return url;
  }

  private async runFiles(my: number, from: number) {
    const doc = this.state.doc!;
    const a = this.getAudio();
    this.set({ status: "loading" });
    for (let i = from; i < doc.sentences.length; i++) {
      if (my !== this.token) return;
      this.set({ index: i });
      this.saveProgressSoon();
      let url: string;
      try {
        url = await this.urlFor(i, true);
      } catch (e) {
        if (my !== this.token) return;
        // The voice could not load or a file failed: keep going with the browser's voice
        const live = await checkLive(this.state.item!.lang, null);
        if (my !== this.token) return;
        if (!live.voice) return this.set({ status: "error", error: (e instanceof Error ? e.message : String(e)) + " (and this browser has no voice to fall back on)." });
        this.liveVoice = live.voice;
        this.set({ mode: "live", voiceLabel: live.voice.name, message: `The audio couldn't be made (${e instanceof Error ? e.message : e}). Reading with the browser's voice instead.` });
        return this.runLive(my, i);
      }
      if (my !== this.token) return;
      // the next sentences get ready while this one plays
      for (let k = 1; k <= 3 && i + k < doc.sentences.length; k++) void this.urlFor(i + k, false).catch(() => {});
      a.src = url;
      a.playbackRate = this.state.speed;
      const ended = new Promise<"ended" | "stopped">((r) => (this.endWait = r));
      try {
        // paused while this sentence was getting ready: wait for Play (resume() starts this file)
        if (this.state.status === "paused") throw new Error("paused");
        await a.play();
        if (my !== this.token) return;
        if ((this.state.status as Status) !== "paused") this.set({ status: "playing" });
      } catch {
        // autoplay blocked (opened from a link): wait for Play
        if (my !== this.token) return;
        this.set({ status: "paused" });
      }
      const r = await ended;
      if (r === "stopped" || my !== this.token) return;
      const gap = doc.sentences[i].pauseAfter / this.state.speed;
      if (gap) await sleep(gap);
    }
    if (my === this.token) this.finished();
  }

  // ---- live mode --------------------------------------------------------------------------------------
  private async runLive(my: number, from: number) {
    const doc = this.state.doc!;
    const lang = this.state.item!.lang;
    this.set({ status: "playing" });
    for (let i = from; i < doc.sentences.length; i++) {
      if (my !== this.token) return;
      this.set({ index: i });
      this.saveProgressSoon();
      const r = await speak(doc.sentences[i].text, this.liveVoice, lang, this.state.speed);
      if (my !== this.token || r === "stopped") return;
      const gap = doc.sentences[i].pauseAfter / this.state.speed;
      if (gap) await sleep(gap);
    }
    if (my === this.token) this.finished();
  }

  // ---- controls ---------------------------------------------------------------------------------------
  /** Stops what is playing; returns the new token. */
  private stopCurrent() {
    this.token++;
    stopSpeaking();
    if (this.audio) this.audio.pause();
    this.endWait?.("stopped");
    this.endWait = null;
    return this.token;
  }

  pause() {
    const s = this.state;
    if (s.status !== "playing" && s.status !== "loading") return;
    if (s.mode === "live") {
      this.stopCurrent();
    } else this.audio?.pause();
    this.set({ status: "paused" });
    this.saveProgressNow();
  }

  resume() {
    const s = this.state;
    if (!s.item || !s.doc) return;
    if (s.editing) return void this.resumeAfterEdit();
    if (s.status === "ended") return this.seek(0);
    if (s.status !== "paused") return;
    if (s.mode === "live") {
      const my = this.stopCurrent();
      return void this.runLive(my, s.index);
    }
    const a = this.audio;
    if (a && a.src && this.endWait && !a.ended) {
      a.playbackRate = s.speed;
      void a.play().then(
        () => this.set({ status: "playing" }),
        () => this.set({ status: "paused" }),
      );
    } else {
      const my = this.stopCurrent();
      void this.runFiles(my, s.index);
    }
  }

  toggle() {
    const st = this.state.status;
    if (st === "playing" || st === "loading") this.pause();
    else this.resume();
  }

  seek(i: number) {
    const s = this.state;
    if (!s.doc) return;
    const to = Math.max(0, Math.min(s.doc.sentences.length - 1, i));
    const my = this.stopCurrent();
    this.set({ index: to, editing: false });
    if (s.mode === "live") void this.runLive(my, to);
    else void this.runFiles(my, to);
  }
  next() {
    this.seek(this.state.index + 1);
  }
  prev() {
    this.seek(this.state.index - 1);
  }

  setSpeed(speed: number) {
    const v = Math.max(0.5, Math.min(2.5, speed));
    try {
      localStorage.setItem("tts:speed", String(v));
    } catch {
      // not kept
    }
    if (this.audio) this.audio.playbackRate = v;
    this.set({ speed: v });
  }

  stop() {
    this.saveProgressNow();
    this.stopCurrent();
    this.set({ status: "idle", item: null, doc: null, mode: null, made: null, message: null, error: null, editing: false, resumedFrom: null });
  }

  dismissMessage() {
    this.set({ message: null, error: null });
  }

  /** ✏️ Edit: pause and unlock the note. */
  pauseForEdit() {
    this.pause();
    this.set({ editing: true });
  }

  /** Resume after a fix: read the new text, from the same sentence (only changed sentences are made again). */
  async resumeAfterEdit() {
    const s = this.state;
    if (!s.item || s.item.kind !== "note" || !s.item.noteId || !s.doc) return this.set({ editing: false });
    const oldText = s.doc.sentences[s.index]?.text ?? "";
    const oldIndex = s.index;
    const note = await loadNote(s.item.noteId);
    if (!note) return this.stop();
    const doc = extractReadable(note.content, note.lang, note.title);
    let at = doc.sentences.findIndex((x, k) => x.text === oldText && Math.abs(k - oldIndex) < 40);
    if (at < 0) at = Math.min(oldIndex, Math.max(0, doc.sentences.length - 1));
    const my = this.stopCurrent();
    this.set({ editing: false, status: "loading" });
    await this.begin(my, { ...s.item, title: note.title, lang: note.lang }, doc, at);
  }

  private finished() {
    this.saveProgressNow(true);
    const [next, ...rest] = this.state.queue;
    if (next) {
      this.set({ queue: rest });
      void this.playNote(next.noteId);
      return;
    }
    this.set({ status: "ended" });
  }

  // ---- queue ------------------------------------------------------------------------------------------
  enqueue(entries: QueueEntry[]) {
    const have = new Set(this.state.queue.map((e) => e.noteId));
    const add = entries.filter((e) => !have.has(e.noteId) && e.noteId !== this.state.item?.noteId);
    this.set({ queue: [...this.state.queue, ...add] });
    return add.length;
  }
  /** ▶ Play a view: the first note now, the rest in the queue (replaces the queue). */
  playList(entries: QueueEntry[]) {
    const [first, ...rest] = entries;
    if (!first) return;
    this.set({ queue: rest });
    void this.playNote(first.noteId, { fromStart: true });
  }
  removeFromQueue(noteId: string) {
    this.set({ queue: this.state.queue.filter((e) => e.noteId !== noteId) });
  }
  clearQueue() {
    this.set({ queue: [] });
  }
  playNext() {
    const st = this.state;
    const [next, ...rest] = st.queue;
    if (!next) return;
    this.set({ queue: rest });
    void this.playNote(next.noteId);
  }

  // ---- download ---------------------------------------------------------------------------------------
  /** One MP3 of the whole note (files mode). Makes what is missing first on the PC. */
  async downloadMp3(onStep?: (done: number, total: number) => void) {
    const s = this.state;
    if (!s.doc || !this.engine) throw new Error("Download works with Kokoro and Piper voices (Edge reads live, without files).");
    const total = this.hashes.length;
    const blobs: Blob[] = [];
    for (let i = 0; i < total; i++) {
      if (!this.rows.has(this.hashes[i]) && !deviceMakesAudio()) throw new Error("Some audio isn't made yet. Download it on the PC, or after the PC makes it.");
      const row = await this.ensureRow(i, true);
      blobs.push(await clipBlob(row));
      onStep?.(i + 1, total);
    }
    if (blobs.some((b) => b.type !== "audio/mpeg")) throw new Error("Part of this audio was saved as WAV, so it can't be joined into one MP3.");
    const file = new Blob(blobs, { type: "audio/mpeg" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = `${(s.item?.title || "note").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80)}.mp3`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  }

  // ---- where you stopped ------------------------------------------------------------------------------
  private saveProgressSoon() {
    if (this.progressTimer) return;
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      this.saveProgressNow();
    }, 4000);
  }
  private saveProgressNow(done = false) {
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    const s = this.state;
    if (!s.item || s.item.kind !== "note" || !s.item.noteId || !s.doc) return;
    const total = s.doc.sentences.length;
    void saveProgress(s.item.noteId, done ? total : s.index, total).catch(() => {});
  }

  // ---- lock screen / headphones -----------------------------------------------------------------------
  private updateMediaSession() {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const s = this.state;
    const ms = navigator.mediaSession;
    try {
      if (!s.item) {
        ms.metadata = null;
        ms.playbackState = "none";
        return;
      }
      if (ms.metadata?.title !== s.item.title) ms.metadata = new MediaMetadata({ title: s.item.title, artist: "Personal OS · Read aloud", artwork: [{ src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }] });
      ms.playbackState = s.status === "playing" ? "playing" : "paused";
      ms.setActionHandler("play", () => this.resume());
      ms.setActionHandler("pause", () => this.pause());
      ms.setActionHandler("previoustrack", () => this.prev());
      ms.setActionHandler("nexttrack", () => this.next());
      ms.setActionHandler("seekbackward", () => this.seek(this.state.index - 2));
      ms.setActionHandler("seekforward", () => this.seek(this.state.index + 2));
      ms.setActionHandler("stop", () => this.stop());
    } catch {
      // some browsers lack some actions
    }
  }

  // ---- the PC's background work -----------------------------------------------------------------------
  /** Every few minutes on a device that makes audio: notes the phone asked for, and the 30-day clean-up. */
  startBackground() {
    if (this.bgTimer || typeof window === "undefined") return;
    const tick = () => void this.backgroundTick();
    setTimeout(tick, 20_000);
    this.bgTimer = setInterval(tick, 5 * 60_000);
  }

  async backgroundTick() {
    if (this.bgBusy || !deviceMakesAudio()) return;
    this.bgBusy = true;
    try {
      await cleanupOldClips().catch(() => 0);
      const ids = await pendingRequests().catch(() => [] as string[]);
      if (!ids.length) return;
      const settings = await loadTtsSettings(true);
      for (const id of ids) {
        try {
          const note = await loadNote(id);
          if (!note) {
            await finishRequest(id);
            continue;
          }
          const { engine, voice } = voiceFor(settings, note.lang);
          if (engine === "edge") {
            await finishRequest(id); // Edge reads live: nothing to make
            continue;
          }
          const doc = extractReadable(note.content, note.lang, note.title);
          const fe = engine as FileEngine;
          const hashes = await Promise.all(doc.sentences.map((x) => clipHash(fe, voice, x.text)));
          const have = await findClips(hashes);
          for (let i = 0; i < hashes.length; i++) {
            if (have.has(hashes[i])) continue;
            const text = doc.sentences[i].text;
            const hash = hashes[i];
            await schedule(async () => {
              const made = await makeAudio(fe, voice, text);
              await saveClip({ hash, engine: fe, voice, blob: made.blob, duration: made.duration, ext: made.ext, chars: text.length });
            }, false);
            have.set(hash, { hash, path: "", duration: 0 });
            await sleep(150);
          }
          await finishRequest(id);
        } catch (e) {
          await finishRequest(id, e instanceof Error ? e.message.slice(0, 300) : "failed").catch(() => {});
        }
      }
    } finally {
      this.bgBusy = false;
    }
  }
}

function fileVoice(s: TtsSettings, lang: ReadLang): { engine: FileEngine; voice: string } {
  return lang === "es" ? { engine: "piper", voice: s.es.piperVoice } : { engine: "kokoro", voice: s.en.kokoroVoice };
}

let single: ReadAloudPlayer | null = null;
export function getPlayer() {
  if (!single) single = new ReadAloudPlayer();
  return single;
}
