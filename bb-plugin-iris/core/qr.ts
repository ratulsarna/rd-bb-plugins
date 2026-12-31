// QrCode's model: what may be encoded (links people can scan, or plain text) and a QR encoder
// written from ISO/IEC 18004: byte mode, versions 1 to 40, the four error correction levels and
// the mask with the lowest penalty. Pure and dependency free; tests compare it with an
// independent encoder's matrices.

import { isLoopback } from "./preview";

export type QrLevel = "L" | "M" | "Q" | "H";
export const QR_LEVELS: readonly QrLevel[] = ["L", "M", "Q", "H"];

export interface QrMatrix {
  version: number;
  level: QrLevel;
  mask: number;
  /** Modules per side, without the quiet zone. */
  size: number;
  /** Row by row; true is dark. */
  modules: boolean[][];
}

/** Light modules the standard asks for on every side. */
export const QUIET = 4;

// Per level, for versions 1 to 40.
const ECC_PER_BLOCK: Record<QrLevel, readonly number[]> = {
  L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const BLOCKS: Record<QrLevel, readonly number[]> = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
/** The two level bits of the format information. */
const LEVEL_BITS: Record<QrLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

/** Modules left for data and error correction once the fixed patterns are drawn. */
function rawModules(version: number): number {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}

const dataCodewords = (version: number, level: QrLevel) => Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[level][version - 1] * BLOCKS[level][version - 1];
const countBits = (version: number) => (version < 10 ? 8 : 16);

/** The most bytes a level holds, at version 40. */
export const qrCapacity = (level: QrLevel, version = 40): number => Math.floor((dataCodewords(version, level) * 8 - 4 - countBits(version)) / 8);

// ---------- error correction over GF(256), polynomial 0x11d ----------

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** The generator polynomial's coefficients after the leading 1, highest power first. */
function generator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    poly.forEach((c, k) => {
      next[k] ^= c;
      next[k + 1] ^= mul(c, EXP[i]);
    });
    poly = next;
  }
  return poly.slice(1);
}

function remainder(data: number[], gen: number[]): number[] {
  const out = new Array<number>(gen.length).fill(0);
  for (const b of data) {
    const factor = b ^ (out.shift() as number);
    out.push(0);
    gen.forEach((c, k) => (out[k] ^= mul(c, factor)));
  }
  return out;
}

/** Splits the data into its blocks, adds each block's error correction and interleaves them. */
function interleave(data: number[], version: number, level: QrLevel): number[] {
  const blocks = BLOCKS[level][version - 1];
  const ecc = ECC_PER_BLOCK[level][version - 1];
  const raw = Math.floor(rawModules(version) / 8);
  const shortBlocks = blocks - (raw % blocks);
  const shortData = Math.floor(raw / blocks) - ecc;
  const gen = generator(ecc);
  const parts: { data: number[]; ecc: number[] }[] = [];
  for (let k = 0, at = 0; k < blocks; k++) {
    const len = shortData + (k < shortBlocks ? 0 : 1);
    const part = data.slice(at, at + len);
    at += len;
    parts.push({ data: part, ecc: remainder(part, gen) });
  }
  const out: number[] = [];
  for (let i = 0; i <= shortData; i++) for (const p of parts) if (i < p.data.length) out.push(p.data[i]);
  for (let i = 0; i < ecc; i++) for (const p of parts) out.push(p.ecc[i]);
  return out;
}

function encodeData(bytes: Uint8Array, version: number, level: QrLevel): number[] {
  const capacity = dataCodewords(version, level);
  const bits: number[] = [];
  const push = (value: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, countBits(version));
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; out.length < capacity; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

// ---------- the matrix ----------

/** Centers of the alignment patterns along one side. */
function alignment(version: number): number[] {
  if (version === 1) return [];
  const n = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  // Version 32 is the one the even spacing rule gets wrong.
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}

const MASKS: readonly ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function drawFormat(m: boolean[][], fixed: boolean[][] | null, level: QrLevel, mask: number) {
  const size = m.length;
  const data = (LEVEL_BITS[level] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) === 1;
  const set = (r: number, c: number, dark: boolean) => {
    m[r][c] = dark;
    if (fixed) fixed[r][c] = true;
  };
  for (let i = 0; i <= 5; i++) set(i, 8, bit(i));
  set(7, 8, bit(6));
  set(8, 8, bit(7));
  set(8, 7, bit(8));
  for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
  for (let i = 0; i < 8; i++) set(8, size - 1 - i, bit(i));
  for (let i = 8; i < 15; i++) set(size - 15 + i, 8, bit(i));
  set(size - 8, 8, true);
}

/** The fixed patterns, and which modules they take. */
function frame(version: number, level: QrLevel): { m: boolean[][]; fixed: boolean[][] } {
  const size = version * 4 + 17;
  const m = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    m[r][c] = dark;
    fixed[r][c] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [r, c] of [[3, 3], [3, size - 4], [size - 4, 3]])
    for (let dr = -4; dr <= 4; dr++)
      for (let dc = -4; dc <= 4; dc++) {
        const d = Math.max(Math.abs(dr), Math.abs(dc));
        set(r + dr, c + dc, d !== 2 && d !== 4);
      }
  const centers = alignment(version);
  const last = centers.length - 1;
  centers.forEach((r, i) =>
    centers.forEach((c, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }),
  );
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(b, a, dark);
      set(a, b, dark);
    }
  }
  drawFormat(m, fixed, level, 0);
  return { m, fixed };
}

function place(m: boolean[][], fixed: boolean[][], codewords: number[]) {
  const size = m.length;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let v = 0; v < size; v++) {
      const r = up ? size - 1 - v : v;
      for (const c of [right, right - 1]) {
        if (fixed[r][c] || i >= codewords.length * 8) continue;
        m[r][c] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }
}

/** The standard's four penalties: runs, blocks, finder look-alikes and the share of dark modules. */
export function qrPenalty(m: boolean[][]): number {
  const size = m.length;
  let score = 0;
  let dark = 0;
  const line = (at: (i: number) => boolean) => {
    let run = 1;
    // The last 11 modules as bits, to spot 1011101 with four light modules on a side.
    let bits = at(0) ? 1 : 0;
    for (let i = 1; i <= size; i++) {
      const same = i < size && at(i) === at(i - 1);
      if (same) run++;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
      if (i < size) {
        bits = ((bits << 1) | (at(i) ? 1 : 0)) & 0x7ff;
        if (i >= 10 && (bits === 0x5d0 || bits === 0x05d)) score += 40;
      }
    }
  };
  for (let k = 0; k < size; k++) {
    line((i) => m[k][i]);
    line((i) => m[i][k]);
  }
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) {
      if (m[r][c]) dark++;
      if (r + 1 < size && c + 1 < size && m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) score += 3;
    }
  // Ten points for each full 5% away from half dark.
  return score + Math.floor((Math.abs(dark * 2 - size * size) * 10) / (size * size)) * 10;
}

/** The smallest version that holds this many bytes, or null when none does. */
export function qrVersion(bytes: number, level: QrLevel): number | null {
  for (let v = 1; v <= 40; v++) if (bytes <= qrCapacity(level, v)) return v;
  return null;
}

/** Text (as UTF-8 bytes) as a QR code, or null when it doesn't fit. mask fixes the pattern; left out, the best one is chosen. */
export function encodeQr(text: string, level: QrLevel = "M", mask?: number): QrMatrix | null {
  const bytes = new TextEncoder().encode(text);
  const version = qrVersion(bytes.length, level);
  if (version === null) return null;
  const { m: base, fixed } = frame(version, level);
  place(base, fixed, interleave(encodeData(bytes, version, level), version, level));
  const masked = (k: number) => {
    const m = base.map((row, r) => row.map((dark, c) => (fixed[r][c] ? dark : dark !== MASKS[k](r, c))));
    drawFormat(m, null, level, k);
    return m;
  };
  let best = mask !== undefined ? { k: mask, m: masked(mask) } : null;
  if (!best) {
    let low = Infinity;
    for (let k = 0; k < 8; k++) {
      const m = masked(k);
      const p = qrPenalty(m);
      if (p < low) (low = p), (best = { k, m });
    }
  }
  return { version, level, mask: best!.k, size: base.length, modules: best!.m };
}

/** The dark modules as one SVG path in module units, offset by the quiet zone; runs along a row are one rectangle. */
export function qrPath(m: QrMatrix): string {
  let d = "";
  m.modules.forEach((row, r) => {
    for (let c = 0; c < m.size; c++) {
      if (!row[c]) continue;
      const from = c;
      while (c + 1 < m.size && row[c + 1]) c++;
      const w = c - from + 1;
      d += `M${from + QUIET} ${r + QUIET}h${w}v1h-${w}z`;
    }
  });
  return d;
}

// ---------- what may be encoded ----------

/** Link schemes a phone's camera opens and a person expects from a code. */
const LINK_SCHEMES = new Set(["https", "http", "mailto", "tel", "sms", "geo", "facetime"]);
/** Characters that draw nothing or turn the text around, so what is read could differ from what is scanned. */
const HIDDEN = /[\p{Cc}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800\ufff9-\ufffb]/u;
const JOINING = "\\p{Script=Arabic}\\p{Script=Syriac}\\p{Script=Devanagari}\\p{Script=Bengali}\\p{Script=Gurmukhi}\\p{Script=Gujarati}\\p{Script=Oriya}\\p{Script=Tamil}\\p{Script=Telugu}\\p{Script=Kannada}\\p{Script=Malayalam}\\p{Script=Sinhala}\\p{Script=Khmer}";
/** Where those characters belong to what is drawn: line breaks, and the joins inside emoji and scripts that need them. */
const EXPECTED: [RegExp, string][] = [
  [/[\t\n\r]/g, ""],
  // The flags of England, Scotland and Wales.
  [/\u{1f3f4}\u{e0067}\u{e0062}[\u{e0061}-\u{e007a}]{3}\u{e007f}/gu, ""],
  [/([0-9#*])\ufe0f\u20e3/g, "$1"],
  [/(\p{Extended_Pictographic})[\ufe0e\ufe0f]/gu, "$1"],
  [/(\p{Extended_Pictographic}\p{Emoji_Modifier}?)\u200d(?=\p{Extended_Pictographic})/gu, "$1"],
  [new RegExp(`([${JOINING}])[\\u200c\\u200d](?=[${JOINING}])`, "gu"), "$1"],
];

/** The first character a reader could not see, as "U+200B". */
function hiddenIn(value: string, kind: "link" | "text"): string | null {
  const rest = kind === "link" ? value : EXPECTED.reduce((t, [what, by]) => t.replace(what, by), value);
  const found = HIDDEN.exec(rest)?.[0].codePointAt(0);
  return found === undefined ? null : `U+${found.toString(16).toUpperCase().padStart(4, "0")}`;
}

export interface QrContent {
  /** Exactly what the code holds, and exactly what the card shows. */
  value: string;
  kind: "link" | "text";
  /** Where a web link goes, so the person can judge it: "example.com". */
  host: string | null;
  /** An https link, which the card may open itself. */
  opens: boolean;
}

/** Reads the url or text prop: a link must be one a phone may open; text is kept as text and never becomes a link. */
export function readQr(props: { url?: unknown; text?: unknown }): { content: QrContent | null; problem: string | null } {
  const word = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
  const fail = (problem: string) => ({ content: null, problem });
  const url = word(props.url).trim();
  if (url) {
    const unseen = hiddenIn(url, "link");
    if (unseen) return fail(`url has a character nobody can see (${unseen})`);
    // Browsers read a backslash as a slash and other readers don't, so the host shown could be the wrong one.
    if (url.includes("\\")) return fail("url has a backslash; use / instead");
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1].toLowerCase();
    if (!scheme) return fail('url needs its scheme, e.g. "https://example.com" (use text for anything that is not a link)');
    // localhost:3000 reads as a scheme named localhost.
    if (/^[a-z0-9.-]+:\d+(\/|$)/i.test(url)) return fail(`url needs http:// or https:// in front of ${url.slice(0, 60)}`);
    if (!LINK_SCHEMES.has(scheme)) return fail(`url can't be a ${scheme}: link; use https, http, mailto, tel, sms or geo`);
    if (scheme !== "https" && scheme !== "http") return { content: { value: url, kind: "link", host: null, opens: false }, problem: null };
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return fail("url is not a valid link");
    }
    if (!/^https?:\/\/[^/\\]/i.test(url)) return fail("url is not a valid link");
    if (u.username || u.password) return fail("url has a user name or password in it; leave it out");
    if (isLoopback(u.hostname) || u.hostname === "0.0.0.0") return fail(`url points at ${u.host}, which on a phone is the phone itself; use an address it can reach`);
    return { content: { value: url, kind: "link", host: u.host, opens: scheme === "https" }, problem: null };
  }
  const text = word(props.text);
  if (text.trim()) {
    const unseen = hiddenIn(text, "text");
    if (unseen) return fail(`text has a character nobody can see (${unseen}); take it out`);
    return { content: { value: text, kind: "text", host: null, opens: false }, problem: null };
  }
  return fail("needs url (a link) or text");
}

export const qrLevel = (v: unknown): QrLevel => {
  const l = String(v ?? "M").trim().toUpperCase().slice(0, 1) as QrLevel;
  return QR_LEVELS.includes(l) ? l : "M";
};

/** What is wrong with a QrCode's props, for the card and for iris_check. */
export function qrProblems(props: Record<string, unknown>): string[] {
  const { content, problem } = readQr(props);
  if (!content) return [problem ?? "needs url or text"];
  const level = qrLevel(props.level);
  const bytes = new TextEncoder().encode(content.value).length;
  return qrVersion(bytes, level) === null ? [`is too long for a QR code: ${bytes.toLocaleString("en-US")} bytes, and level ${level} holds ${qrCapacity(level).toLocaleString("en-US")}`] : [];
}
