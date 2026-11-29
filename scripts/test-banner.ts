// Tests of "Banner from the note's first image" (BL-129): src/lib/banner-shared.ts + src/lib/banner-from-text.ts,
// with a fake database and fake storage (no network: only the user's own files are used here).
// Run: node --no-warnings --experimental-transform-types --import ./scripts/alias-loader.mjs scripts/test-banner.ts
import assert from "node:assert/strict";
import { imageUrlsIn, imageWidth, ownFilePath } from "@/lib/banner-shared";
import { bannerFromText, undoBannerChanges } from "@/lib/banner-from-text";

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
  } catch (e) {
    failed++;
    console.error(`✗ ${name}\n  ${e instanceof Error ? e.message.split("\n").join("\n  ") : e}`);
  }
}

const U = "u1";
/** Just enough of a PNG for its header to be read (signature + IHDR). */
const png = async (w: number, h: number) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};

type Row = Record<string, unknown>;
function fake(notes: Row[], files: Record<string, Buffer>) {
  const uploads: string[] = [];
  const sb = {
    from() {
      let rows = notes;
      let patch: Row | null = null;
      const q = {
        select: () => q,
        update: (p: Row) => ((patch = p), q),
        eq: (k: string, v: unknown) => {
          rows = rows.filter((r) => r[k] === v);
          if (patch) for (const r of rows) Object.assign(r, patch);
          return q;
        },
        is: (k: string, v: unknown) => ((rows = rows.filter((r) => (r[k] ?? null) === v)), q),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (res: (v: { error: null }) => void) => res({ error: null }),
      };
      return q;
    },
    storage: {
      from: () => ({
        download: async (path: string) => (files[path] ? { data: new Blob([new Uint8Array(files[path])], { type: "image/png" }), error: null } : { data: null, error: { message: "not found" } }),
        upload: async (path: string) => (uploads.push(path), { error: null }),
      }),
    },
  };
  return { sb: sb as never, uploads };
}

const note = (id: string, content: string, page: Row = {}, extra: Row = {}): Row => ({ id, user_id: U, content, page, block_name: null, is_template: false, deleted_at: null, ...extra });

async function main() {
  const big = await png(800, 400);
  const tiny = await png(120, 120);
  const files = { [`${U}/2026-11/big.png`]: big, [`${U}/2026-11/tiny.png`]: tiny, [`other/2026-11/big.png`]: big };

  await test("imageUrlsIn: markdown and <img>, in order, no repeats, no data:", () => {
    const md = 'Hi ![a](https://x.com/1.png "t")\n<img src="/api/files/u1/a.png" width="20">\n![b](<https://x.com/2.jpg>) ![c](https://x.com/1.png) ![d](data:image/png;base64,AAA) ![e](https://x.com/3.png?a=1&amp;b=2)';
    assert.deepEqual(imageUrlsIn(md), ["https://x.com/1.png", "/api/files/u1/a.png", "https://x.com/2.jpg", "https://x.com/3.png?a=1&b=2"]);
    assert.deepEqual(imageUrlsIn(""), []);
    assert.deepEqual(imageUrlsIn("[not an image](https://x.com/1.png)"), []);
  });

  await test("imageWidth: PNG, GIF, JPEG, WebP headers; unknown → null", async () => {
    assert.equal(imageWidth(await png(812, 400)), 812);
    const gif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x2c, 0x01, 0x10, 0x00]);
    assert.equal(imageWidth(gif), 300);
    // JPEG: SOI, an APP0 segment, then SOF0 with height 200 and width 640
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xc8, 0x02, 0x80, 0x03, 0, 0, 0]);
    assert.equal(imageWidth(jpg), 640);
    const vp8x = Buffer.alloc(30);
    vp8x.write("RIFF", 0, "ascii");
    vp8x.write("WEBPVP8X", 8, "ascii");
    vp8x.writeUIntLE(1023, 24, 3);
    assert.equal(imageWidth(vp8x), 1024);
    assert.equal(imageWidth(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
  });

  await test("ownFilePath: decodes /api/files links, null for others", () => {
    assert.equal(ownFilePath("/api/files/u1/2026-11/a%20b.png"), "u1/2026-11/a b.png");
    assert.equal(ownFilePath("https://x.com/api/files/u1/a.png"), null);
    assert.equal(ownFilePath("/api/other"), null);
  });

  await test("first real image: skips an icon under 300 px and saves the next as the cover", async () => {
    const n = note("n1", `![icon](/api/files/${U}/2026-11/tiny.png)\n![photo](/api/files/${U}/2026-11/big.png)`, { cover: "gradient:2", coverY: 30 });
    const { sb } = fake([n], files);
    const r = await bannerFromText(sb, U, "n1", { save: true });
    assert.equal(r.status, "set");
    assert.equal(r.url, `/api/files/${U}/2026-11/big.png`);
    assert.equal(r.prev, "gradient:2");
    assert.equal(r.prevY, 30);
    assert.equal((n.page as Row).cover, r.url);
    assert.equal((n.page as Row).coverY, 50);
  });

  await test("broken link: tries the next image", async () => {
    const n = note("n2", `![gone](/api/files/${U}/2026-11/missing.png) ![ok](/api/files/${U}/2026-11/big.png)`);
    const { sb } = fake([n], files);
    const r = await bannerFromText(sb, U, "n2", { save: true });
    assert.equal(r.status, "set");
    assert.equal(r.url, `/api/files/${U}/2026-11/big.png`);
  });

  await test("only broken links → failed; only icons → none; no image → none", async () => {
    const a = note("a", `![gone](/api/files/${U}/x.png)`);
    const b = note("b", `![icon](/api/files/${U}/2026-11/tiny.png)`);
    const c = note("c", "just text");
    const { sb } = fake([a, b, c], files);
    assert.equal((await bannerFromText(sb, U, "a", { save: true })).status, "failed");
    assert.equal((await bannerFromText(sb, U, "b", { save: true })).status, "none");
    assert.equal((await bannerFromText(sb, U, "c", { save: true })).status, "none");
    assert.equal((a.page as Row).cover, undefined);
  });

  await test("another user's file is never used", async () => {
    const n = note("n3", "![x](/api/files/other/2026-11/big.png)");
    const { sb } = fake([n], files);
    assert.equal((await bannerFromText(sb, U, "n3", { save: true })).status, "failed");
  });

  await test("keeps a picture or an AI cover; force (cover menu) replaces it", async () => {
    const pic = note("p", `![ok](/api/files/${U}/2026-11/big.png)`, { cover: "/api/files/u1/2026-11/mine.jpg" });
    const ai = note("ai", `![ok](/api/files/${U}/2026-11/big.png)`, { cover: "/api/files/u1/covers/ai-1234-x.webp#bg=f3ebdd" });
    const { sb } = fake([pic, ai], files);
    assert.equal((await bannerFromText(sb, U, "p", { save: true })).status, "kept");
    assert.equal((await bannerFromText(sb, U, "ai", { save: true })).status, "kept");
    const r = await bannerFromText(sb, U, "p", { force: true, save: false });
    assert.equal(r.status, "set");
    assert.equal((pic.page as Row).cover, "/api/files/u1/2026-11/mine.jpg", "save:false leaves the note as it is");
  });

  await test("block notes and templates are skipped", async () => {
    const blk = note("blk", `![ok](/api/files/${U}/2026-11/big.png)`, {}, { block_name: "Gym" });
    const tpl = note("tpl", `![ok](/api/files/${U}/2026-11/big.png)`, {}, { is_template: true });
    const { sb } = fake([blk, tpl], files);
    assert.equal((await bannerFromText(sb, U, "blk", { save: true })).status, "skipped");
    assert.equal((await bannerFromText(sb, U, "tpl", { save: true })).status, "skipped");
  });

  await test("undo puts the old cover back, but not on a note changed since", async () => {
    const a = note("ua", "", { cover: "/api/files/u1/covers/text-1.png", coverY: 50 });
    const b = note("ub", "", { cover: "gradient:5", coverY: 50 });
    const { sb } = fake([a, b], files);
    const restored = await undoBannerChanges(sb, U, [
      { id: "ua", url: "/api/files/u1/covers/text-1.png", prev: "color:red", prevY: 40 },
      { id: "ub", url: "/api/files/u1/covers/text-2.png", prev: null, prevY: 50 },
    ]);
    assert.equal(restored, 1);
    assert.equal((a.page as Row).cover, "color:red");
    assert.equal((a.page as Row).coverY, 40);
    assert.equal((b.page as Row).cover, "gradient:5");
  });

  console.log(`${failed ? "✗" : "✓"} banner: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}
void main();
