// 🖼 BL-129: what the banner button shares between the browser and the server (no server-only code here).

export const BANNER_MIN_WIDTH = 300;
/** Images tried per note before giving up (each one can be a download). */
export const BANNER_MAX_TRIES = 6;
export const BANNERS_PER_RUN = 50;

export type BannerStatus = "set" | "kept" | "none" | "failed" | "skipped";
export type BannerResult = { status: BannerStatus; url?: string; prev?: string | null; prevY?: number | null; error?: string };
export type BannerChange = { id: string; url: string; prev: string | null; prevY: number | null };

/** Image links in a note's Markdown, in the order they appear: ![alt](url "title") and <img src="…">. No data: images, no repeats. */
export function imageUrlsIn(md: string): string[] {
  const out: string[] = [];
  const re = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi;
  for (const m of String(md ?? "").matchAll(re)) {
    const u = (m[1] ?? m[2] ?? "").trim().replace(/&amp;/g, "&");
    if (!u || /^data:/i.test(u) || out.includes(u)) continue;
    out.push(u);
  }
  return out;
}

/** "/api/files/<user>/2026-11/x.png" → the storage path in the note-files bucket, or null for other links. */
export function ownFilePath(url: string): string | null {
  const m = /^\/api\/files\/([^?#]+)/.exec(url);
  if (!m) return null;
  try {
    return m[1].split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

/** Width in pixels read from the file header (PNG, GIF, JPEG, WebP, BMP), without decoding the picture. null when unknown (SVG, AVIF…). */
export function imageWidth(b: Uint8Array): number | null {
  const u16be = (i: number) => (b[i] << 8) | b[i + 1];
  const u16le = (i: number) => b[i] | (b[i + 1] << 8);
  const u32be = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return u32be(16); // PNG (IHDR)
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return u16le(6); // GIF
  if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const fmt = String.fromCharCode(b[12], b[13], b[14], b[15]); // WebP
    if (fmt === "VP8 ") return u16le(26) & 0x3fff;
    if (fmt === "VP8L") return 1 + (((b[22] & 0x3f) << 8) | b[21]);
    if (fmt === "VP8X") return 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // JPEG: walk the markers to the frame header (SOF0..SOF15, not DHT/JPG/DAC)
    let i = 2;
    while (i + 8 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return u16be(i + 7);
      i += 2 + u16be(i + 2);
    }
    return null;
  }
  if (b.length >= 26 && b[0] === 0x42 && b[1] === 0x4d) return Math.abs(b[18] | (b[19] << 8) | (b[20] << 16) | (b[21] << 24)); // BMP
  return null;
}
