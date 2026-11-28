// BL-126 Read aloud: what gets read from a note, sentences, language guess, settings and file names.
import { cleanInline, cutLong, extractPlain, extractReadable, guessLang, splitSentences, MAX_PIECE } from "@/lib/tts/extract";
import { clipHash, clipPath, normalizeSettings, noteLang, voiceFor, DEFAULT_SETTINGS } from "@/lib/tts/settings";

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) pass++;
  else {
    fail++;
    console.error("FAIL", name, extra ?? "");
  }
};

const md = `# Weekly plan

This is the first sentence. This is the second one! Is this the third?

\`\`\`js
const notRead = 1;
\`\`\`

\`\`\`mermaid
flowchart TD
  A-->B
\`\`\`

$$
E = mc^2
$$

The formula $x^2 + y^2$ is skipped but $22 dollars stays.

- [ ] Buy **milk** and _bread_
- [x] Call [Ana](https://example.com)
1. First step

![a picture](https://x.com/a.png)

<pdf src="/api/files/a.pdf"></pdf>
<file src="/api/files/b.pptx" name="b.pptx"></file>
<callout icon="💡" color="blue_bg">

Inside a callout.

</callout>

<details><summary>Toggle title</summary>

Hidden text.

</details>

> A quote line.

| Name | Amount |
| --- | --- |
| Rent | 200 |

---

Visit https://example.com today. Read {{date}} now.
`;

const doc = extractReadable(md, "en", "My note");
const texts = doc.sentences.map((s) => s.text);
ok("title is read first", texts[0] === "My note", texts[0]);
ok("heading read", texts.includes("Weekly plan"));
ok("three sentences split", texts.includes("This is the first sentence.") && texts.includes("This is the second one!") && texts.includes("Is this the third?"), texts);
ok("code not read", !texts.some((t) => t.includes("notRead") || t.includes("flowchart")));
ok("display equation not read", !texts.some((t) => t.includes("mc^2")));
ok("inline equation skipped, money kept", texts.some((t) => t.includes("The formula") && !t.includes("x^2") && t.includes("$22 dollars")), texts.find((t) => t.includes("formula")));
ok("task item cleaned", texts.includes("Buy milk and bread"), texts);
ok("link keeps words only", texts.includes("Call Ana"));
ok("ordered item", texts.includes("First step"));
ok("images and files not read", !texts.some((t) => /picture|pdf|pptx|api\/files/.test(t)));
ok("callout text read", texts.includes("Inside a callout."));
ok("toggle title and content read", texts.includes("Toggle title") && texts.includes("Hidden text."));
ok("quote read", texts.includes("A quote line."));
ok("table header and row read, separator not", texts.includes("Name, Amount") && texts.includes("Rent, 200") && !texts.some((t) => t.includes("---")), texts);
ok("bare links and template variables dropped", texts.some((t) => t === "Visit today.") && texts.some((t) => t === "Read now."), texts.slice(-3));
ok("sentence numbers are in order", doc.sentences.every((s, i) => s.i === i));
ok("blocks point at their sentences", doc.blocks.every((b) => doc.sentences[b.first].block === doc.blocks.indexOf(b)));
ok("heading pauses longer", doc.sentences[1].pauseAfter > doc.sentences[2].pauseAfter);
ok("empty note gives nothing", extractReadable("", "en").sentences.length === 0 && extractReadable("```\ncode\n```", "en").sentences.length === 0);
ok("untitled title is not read", extractReadable("Hi there.", "en", "Untitled").sentences[0].text === "Hi there.");

const long = "word ".repeat(120).trim() + ", and then " + "more ".repeat(60).trim() + ".";
const pieces = cutLong(long);
ok("long sentence cut under the limit", pieces.length > 1 && pieces.every((p) => p.length <= MAX_PIECE), pieces.map((p) => p.length));
ok("Spanish sentences", splitSentences("¿Qué tal? Muy bien. ¡Gracias!", "es").length === 3);
ok("cleanInline emphasis", cleanInline("**bold** ==mark== ~~gone~~ `code`") === "bold mark gone code");
ok("plain selection", extractPlain("One. Two.\n\nThree.", "en").sentences.length === 3);

ok("guess Spanish", guessLang("Hoy fui a la tienda con mi hermano y compramos pan para la cena de esta noche porque no había nada en la casa.") === "es");
ok("guess English", guessLang("Today I went to the store with my brother and we bought bread for dinner because there was nothing in the house.") === "en");
ok("guess unsure on short text", guessLang("Hola hello") === null);

const s = normalizeSettings({ en: { engine: "edge", edgeVoice: "Microsoft Ava Online (Natural)" }, es: { piperVoice: "nope" }, speed: 9 });
ok("settings normalize", s.en.engine === "edge" && s.es.piperVoice === DEFAULT_SETTINGS.es.piperVoice && s.speed === 1);
ok("settings from nothing", JSON.stringify(normalizeSettings(null)) === JSON.stringify(DEFAULT_SETTINGS));
ok("voice for English (Kokoro default)", voiceFor(DEFAULT_SETTINGS, "en").engine === "kokoro" && voiceFor(DEFAULT_SETTINGS, "en").voice === "af_heart");
ok("voice for Spanish (Piper default)", voiceFor(DEFAULT_SETTINGS, "es").engine === "piper");
ok("note language default English", noteLang(undefined) === "en" && noteLang("es") === "es" && noteLang("xx") === "en");

const h1 = await clipHash("kokoro", "af_heart", "Hello there.");
const h2 = await clipHash("kokoro", "af_heart", " Hello there. ");
const h3 = await clipHash("kokoro", "af_bella", "Hello there.");
ok("hash stable and trimmed", h1 === h2 && h1.length === 40);
ok("hash changes with voice", h1 !== h3);
ok("clip path in the user's folder", clipPath("u1", h1) === `u1/${h1.slice(0, 2)}/${h1}.mp3`);

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
