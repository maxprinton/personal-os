// Read aloud (BL-126): turns a note's Markdown into what gets read — blocks (heading, paragraph, list item,
// quote, table row) split into sentences. Skips what can't be read well: code, diagrams, equations, images,
// files, embeds. Pure functions (no browser APIs) so they can be tested with node.

export type ReadLang = "en" | "es";
export type BlockKind = "heading" | "para" | "item" | "quote" | "row";
export type ReadBlock = { kind: BlockKind; level?: number; text: string; first: number; count: number };
export type ReadSentence = { i: number; block: number; text: string; pauseAfter: number };
export type ReadDoc = { blocks: ReadBlock[]; sentences: ReadSentence[] };

/** Longest piece sent to a voice at once (long sentences are cut at a comma or semicolon). */
export const MAX_PIECE = 260;

const MEDIA_TAGS = ["file", "pdf", "video", "audio", "embed", "bookmark", "figure", "img", "iframe", "page"];

function stripMedia(md: string) {
  let s = md;
  for (const t of MEDIA_TAGS) {
    s = s.replace(new RegExp(`<${t}\\b[^>]*>[\\s\\S]*?<\\/${t}>`, "gi"), "\n");
    s = s.replace(new RegExp(`<${t}\\b[^>]*\\/?>`, "gi"), "\n");
  }
  return s;
}

/** Inline Markdown → plain words. */
export function cleanInline(text: string) {
  return (
    text
      // images and inline equations ($x^2$, never "$22" money)
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/(^|[^\\$])\$(?=\S)((?:\\\$|[^$\n])*?\S)\$(?!\d)/g, (m, pre: string, body: string) => (/[\\^_{}=]/.test(body) ? `${pre} ` : m))
      // links: keep the words, drop the address; bare addresses are not read
      .replace(/\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g, "$1")
      .replace(/<https?:\/\/[^>]+>/g, " ")
      .replace(/https?:\/\/\S+/g, " ")
      // HTML tags (span colors, br, summary…) keep their text
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, "")
      // emphasis marks
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, "$1$2")
      .replace(/(^|[^_\w])_([^_\s][^_]*)_/g, "$1$2")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/==([^=]+)==/g, "$1")
      .replace(/\+\+([^+]+)\+\+/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      // template variables {{date}} and escapes
      .replace(/\{\{\s*([\w.-]+)\s*\}\}/g, "")
      .replace(/\\([\\`*_{}\[\]()#+\-.!|=~<>$])/g, "$1")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** Has something a voice can say (letters or digits). */
const sayable = (s: string) => /[\p{L}\p{N}]/u.test(s);

/** Cuts a long sentence at commas / semicolons / dashes so each piece stays under MAX_PIECE. */
export function cutLong(s: string, max = MAX_PIECE): string[] {
  if (s.length <= max) return [s];
  const out: string[] = [];
  let rest = s;
  while (rest.length > max) {
    const win = rest.slice(0, max);
    let at = Math.max(win.lastIndexOf("; "), win.lastIndexOf(": "), win.lastIndexOf(" – "), win.lastIndexOf(" — "));
    if (at < max * 0.4) at = win.lastIndexOf(", ");
    if (at < max * 0.3) at = win.lastIndexOf(" ");
    if (at <= 0) at = max - 1;
    out.push(rest.slice(0, at + 1).trim());
    rest = rest.slice(at + 1).trim();
  }
  if (rest) out.push(rest);
  return out.filter(sayable);
}

/** Splits text into sentences (Intl.Segmenter when there is one, a simple rule otherwise). */
export function splitSentences(text: string, lang: ReadLang = "en"): string[] {
  const t = text.trim();
  if (!t) return [];
  let parts: string[];
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) {
    parts = Array.from(new Seg(lang, { granularity: "sentence" }).segment(t), (x) => x.segment.trim());
  } else {
    parts = t.split(/(?<=[.!?…])\s+(?=[\p{Lu}¿¡"“(\d])/u).map((x) => x.trim());
  }
  // Glue tiny fragments ("e.g." cut, a lone "1.") to the sentence before
  const merged: string[] = [];
  for (const p of parts) {
    if (!p) continue;
    if (merged.length && (p.length < 4 || !sayable(p))) merged[merged.length - 1] += " " + p;
    else merged.push(p);
  }
  return merged.flatMap((p) => cutLong(p)).filter(sayable);
}

/** The note's Markdown → blocks and sentences, in reading order. */
export function extractReadable(md: string, lang: ReadLang = "en", title?: string): ReadDoc {
  let s = (md ?? "").replace(/\r\n?/g, "\n");
  // fenced code and diagrams, display equations
  s = s.replace(/^([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?\n\1\2[ \t]*$/gm, "\n");
  s = s.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*$/gm, "\n"); // an unclosed fence: the rest is code
  s = s.replace(/^[ \t]*\$\$[ \t]*\n[\s\S]*?\n[ \t]*\$\$[ \t]*$/gm, "\n");
  s = s.replace(/^[ \t]*\$\$[^\n]+\$\$[ \t]*$/gm, "\n");
  s = stripMedia(s);
  // toggles: the summary is a line of its own
  s = s.replace(/<summary>([\s\S]*?)<\/summary>/gi, "\n$1\n").replace(/<\/?(details|callout|columns|column)\b[^>]*>/gi, "\n");

  const blocks: ReadBlock[] = [];
  const sentences: ReadSentence[] = [];
  const push = (kind: BlockKind, raw: string, level?: number) => {
    const text = cleanInline(raw);
    if (!sayable(text)) return;
    const list = splitSentences(text, lang);
    if (!list.length) return;
    const b: ReadBlock = { kind, level, text, first: sentences.length, count: list.length };
    blocks.push(b);
    list.forEach((t, k) => {
      const last = k === list.length - 1;
      sentences.push({ i: sentences.length, block: blocks.length - 1, text: t, pauseAfter: last ? (kind === "heading" ? 450 : kind === "para" ? 250 : 150) : 0 });
    });
  };

  if (title && sayable(title) && title !== "Untitled") push("heading", title, 1);

  let para: string[] = [];
  let quote: string[] = [];
  const flushPara = () => {
    if (para.length) push("para", para.join(" "));
    para = [];
  };
  const flushQuote = () => {
    if (quote.length) push("quote", quote.join(" "));
    quote = [];
  };
  for (const line of s.split("\n")) {
    const l = line.replace(/\s+$/, "");
    if (!l.trim()) {
      flushPara();
      flushQuote();
      continue;
    }
    const h = /^\s*(#{1,6})\s+(.*)$/.exec(l);
    if (h) {
      flushPara();
      flushQuote();
      push("heading", h[2].replace(/\s+#+\s*$/, ""), h[1].length);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
      flushPara();
      flushQuote();
      continue;
    }
    const q = /^\s*>\s?(.*)$/.exec(l);
    if (q) {
      flushPara();
      // "> [!NOTE]" style markers are not read
      if (!/^\[![\w-]+\]\s*$/.test(q[1].trim())) quote.push(q[1]);
      continue;
    }
    flushQuote();
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(l);
    if (item) {
      flushPara();
      push("item", item[1]);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      flushPara();
      if (!l.replace(/[|:\-\s]/g, "")) continue; // the |---|---| line under the header
      const cells = l.trim().replace(/^\||\|$/g, "").split("|").map((c) => cleanInline(c)).filter(sayable);
      if (cells.length) push("row", cells.join(", "));
      continue;
    }
    para.push(l.trim());
  }
  flushPara();
  flushQuote();
  return { blocks, sentences };
}

/** Plain text (a selection) → sentences. */
export function extractPlain(text: string, lang: ReadLang = "en"): ReadDoc {
  const blocks: ReadBlock[] = [];
  const sentences: ReadSentence[] = [];
  for (const p of text.replace(/\r\n?/g, "\n").split(/\n\s*\n|\n(?=\s*[-*•])/)) {
    const t = cleanInline(p.replace(/^\s*[-*•]\s+/, ""));
    const list = splitSentences(t, lang);
    if (!list.length) continue;
    blocks.push({ kind: "para", text: t, first: sentences.length, count: list.length });
    list.forEach((x, k) => sentences.push({ i: sentences.length, block: blocks.length - 1, text: x, pauseAfter: k === list.length - 1 ? 250 : 0 }));
  }
  return { blocks, sentences };
}

const ES_WORDS = new Set("el la los las de del que y en un una es por para con no se lo su al como más pero sus le ya o este esta sí porque muy sin sobre también me hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos e esto mí antes algunos qué unos yo otro otras otra él tanto esa estos mucho quienes nada muchos cual poco ella estar estas algunas algo nosotros mi mis tú te ti tu tus ellas nosotras vosotros es son está están fue ser hacer tengo tiene cómo cuando".split(" "));
const EN_WORDS = new Set("the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an will my one all would there their what so up out if about who get which go me when make can like time no just him know take people into year your good some could them see other than then now look only come its over think also back after use two how our work first well way even new want because any these give day most us is are was were has had been does did".split(" "));

/** Rough guess of a text's language (for the "this note looks Spanish" hint). Null when unsure. */
export function guessLang(text: string): ReadLang | null {
  const words = (text.toLowerCase().match(/[\p{L}']+/gu) ?? []).slice(0, 1500);
  if (words.length < 12) return null;
  let es = 0;
  let en = 0;
  for (const w of words) {
    if (ES_WORDS.has(w)) es++;
    if (EN_WORDS.has(w)) en++;
  }
  if (/[ñ¿¡áéíóú]/i.test(text)) es += Math.min(10, (text.match(/[ñ¿¡áéíóú]/gi) ?? []).length / 3);
  if (es + en < 6) return null;
  if (es > en * 1.6) return "es";
  if (en > es * 1.6) return "en";
  return null;
}
