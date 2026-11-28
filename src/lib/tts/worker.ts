// Read aloud (BL-126): the background worker that runs Kokoro (English voice) and turns sound into MP3.
// It is built from this text at run time (a Blob URL) and loads its libraries from public CDNs, so the app
// build does not carry the voice model (it downloads once into the browser's cache: about 90 MB).
// Messages in:  { id, type: "kokoro", voice, text } · { id, type: "encode", pcm: Int16Array, rate } · { id, type: "load" }
// Messages out: { id, ok: true, mp3?: ArrayBuffer, pcm?, rate, duration } · { id, ok: false, error } · { type: "progress", pct, label }

export const KOKORO_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";

export const WORKER_SOURCE = `
const KOKORO_URLS = ["https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js", "https://esm.sh/kokoro-js@1.2.1", "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm"];
const LAME_URLS = ["https://cdn.jsdelivr.net/npm/@breezystack/lamejs@1.2.7/dist/lamejs.js", "https://esm.sh/@breezystack/lamejs@1.2.7", "https://cdn.jsdelivr.net/npm/@breezystack/lamejs@1.2.7/+esm"];
const MODEL = "${KOKORO_MODEL}";
let kokoro = null;
let kokoroLoading = null;
let lame = null;

async function importFirst(urls) {
  let last = null;
  for (const u of urls) {
    try { return await import(u); } catch (e) { last = e; }
  }
  throw last || new Error("Could not load a library");
}

function progress(label) {
  return (p) => {
    if (!p || p.status !== "progress" || !p.total) return;
    self.postMessage({ type: "progress", label, pct: Math.round((p.loaded / p.total) * 100), file: p.file || "" });
  };
}

async function loadKokoro() {
  if (kokoro) return kokoro;
  if (kokoroLoading) return kokoroLoading;
  kokoroLoading = (async () => {
    const mod = await importFirst(KOKORO_URLS);
    let device = "wasm";
    try {
      if (self.navigator && self.navigator.gpu && (await self.navigator.gpu.requestAdapter())) device = "webgpu";
    } catch (e) {}
    try {
      kokoro = await mod.KokoroTTS.from_pretrained(MODEL, { dtype: device === "webgpu" ? "fp32" : "q8", device, progress_callback: progress("English voice") });
    } catch (e) {
      if (device !== "webgpu") throw e;
      kokoro = await mod.KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "wasm", progress_callback: progress("English voice") });
    }
    self.postMessage({ type: "progress", label: "English voice", pct: 100, device });
    return kokoro;
  })();
  try { return await kokoroLoading; } finally { kokoroLoading = null; }
}

async function loadLame() {
  if (lame) return lame;
  const mod = await importFirst(LAME_URLS);
  lame = mod.Mp3Encoder ? mod : (mod.default && mod.default.Mp3Encoder ? mod.default : null);
  if (!lame) throw new Error("The MP3 encoder did not load");
  return lame;
}

function toInt16(f32) {
  const out = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) {
    const s = Math.max(-1, Math.min(1, f32[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

async function encode(pcm, rate) {
  const L = await loadLame();
  const enc = new L.Mp3Encoder(1, rate, 48);
  const parts = [];
  const step = 1152;
  for (let i = 0; i < pcm.length; i += step) {
    const buf = enc.encodeBuffer(pcm.subarray(i, i + step));
    if (buf.length) parts.push(new Uint8Array(buf));
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  let size = 0;
  for (const p of parts) size += p.length;
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out.buffer;
}

self.onmessage = async (ev) => {
  const m = ev.data || {};
  try {
    if (m.type === "load") {
      await loadKokoro();
      self.postMessage({ id: m.id, ok: true });
      return;
    }
    if (m.type === "kokoro") {
      const tts = await loadKokoro();
      const audio = await tts.generate(m.text, { voice: m.voice, speed: 1 });
      const pcm = toInt16(audio.audio);
      const rate = audio.sampling_rate || 24000;
      const duration = pcm.length / rate;
      try {
        const mp3 = await encode(pcm, rate);
        self.postMessage({ id: m.id, ok: true, mp3, rate, duration }, [mp3]);
      } catch (e) {
        self.postMessage({ id: m.id, ok: true, pcm, rate, duration }, [pcm.buffer]);
      }
      return;
    }
    if (m.type === "encode") {
      const mp3 = await encode(m.pcm, m.rate);
      self.postMessage({ id: m.id, ok: true, mp3, rate: m.rate, duration: m.pcm.length / m.rate }, [mp3]);
      return;
    }
    self.postMessage({ id: m.id, ok: false, error: "Unknown job" });
  } catch (e) {
    self.postMessage({ id: m.id, ok: false, error: (e && e.message) || String(e) });
  }
};
`;
