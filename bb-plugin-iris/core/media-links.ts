// Screenshots and clips a reply links to, found in its text: markdown links and bare paths that end
// in an image or video extension. The media strip (ui/media-strip.tsx) draws them as thumbnails
// above the reply, so a reply that only links its proof still shows it. Plain functions, no I/O.

import { cardsInMessage } from "./cards";

export type MediaKind = "image" | "video";

export interface MediaLink {
  /** As the reply wrote it, cleaned: a workspace-relative, absolute or $BB_THREAD_STORAGE/ path. */
  path: string;
  kind: MediaKind;
}

/** A tile in the strip: one file, or a before and after pair that opens side by side. */
export type MediaTile<T extends MediaLink = MediaLink> = { kind: "single"; item: T } | { kind: "pair"; before: T; after: T; label: string };

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const VIDEO_EXT = new Set(["mp4", "mov"]);
/** Most thumbnails a strip draws; the rest are counted on a "+N" tile. */
export const MAX_TILES = 12;
/** Most links read from one reply: a reply listing hundreds of files gets a strip, not a flood. */
export const MAX_LINKS = 60;

export function mediaKind(path: string): MediaKind | null {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "";
  return IMAGE_EXT.has(ext) ? "image" : VIDEO_EXT.has(ext) ? "video" : null;
}

/** A link target as a file path, or null when it is a web URL or not a path at all. */
export function cleanTarget(raw: string): string | null {
  let t = raw.trim();
  if (t.startsWith("<") && t.endsWith(">")) t = t.slice(1, -1).trim();
  // A markdown link title: [x](path "title").
  t = t.replace(/\s+(?:"[^"]*"|'[^']*')$/, "");
  if (/^file:\/\//i.test(t)) t = t.replace(/^file:\/\/(?:localhost)?/i, "");
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return null;
  t = t.replace(/[?#].*$/, "");
  try {
    t = decodeURI(t);
  } catch {
    // A stray % in a real file name: keep the path as written.
  }
  // An editor-style position after the name: shot.png:12 or shot.png:12:4.
  t = t.replace(/(\.[a-z0-9]+):\d+(?::\d+)?$/i, "$1");
  if (t.startsWith("~")) return null;
  if (t.startsWith("${BB_THREAD_STORAGE}")) t = `$BB_THREAD_STORAGE${t.slice("${BB_THREAD_STORAGE}".length)}`;
  if (/^\.\/+/.test(t)) t = t.replace(/^\.\/+/, "");
  if (!t || /[\n\r\t]/.test(t) || t.length > 2000) return null;
  return t;
}

/** The text outside fenced code blocks: a path inside a shell snippet or a card is not a link. */
function outsideFences(text: string): string {
  const out: string[] = [];
  let open: string | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (open) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === open[0] && close[1].length >= open.length) open = null;
      out.push("");
      continue;
    }
    const start = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (start) {
      open = start[1];
      out.push("");
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

// [label](target): the target runs to the matching ")" and may sit in <...> with spaces.
const MD_LINK = /(!?)\[(?:[^\]\\]|\\.)*\]\(\s*(<[^>\n]*>|[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
// A bare path: an optional $BB_THREAD_STORAGE/, / or ./ start, then segments, then a media extension.
const BARE = /(?:\$\{?BB_THREAD_STORAGE\}?\/|\.{1,2}\/|\/)?[\w@+~.-]+(?:\/[\w@+~.-]+)*\.(?:png|jpe?g|webp|gif|mp4|mov)(?::\d+(?::\d+)?)?(?![\w/.-]*[\w/])/gi;
const URL = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;

/**
 * The image and video files a reply links, in order of first mention, each once. Markdown image
 * embeds (![alt](x.png)) are left out: bb draws those in the message itself.
 */
export function mediaLinks(text: string): MediaLink[] {
  const body = outsideFences(text);
  const out: MediaLink[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    if (out.length >= MAX_LINKS) return;
    const path = cleanTarget(raw);
    const kind = path ? mediaKind(path) : null;
    if (!path || !kind || seen.has(path)) return;
    seen.add(path);
    out.push({ path, kind });
  };
  // Positions keep the order a reader meets the links in, across both kinds of mention.
  const found: { at: number; raw: string }[] = [];
  const rest = body
    .replace(MD_LINK, (whole, bang: string, target: string, at: number) => {
      if (!bang) found.push({ at, raw: target });
      return " ".repeat(whole.length);
    })
    // A link markdown doesn't read as one ([shot](a b.png)) names no file: none of its words count as bare paths.
    .replace(/!?\[[^\]\n]*\]\([^)\n]*\)/g, (whole) => " ".repeat(whole.length));
  const bare = rest.replace(URL, (u) => " ".repeat(u.length));
  for (const m of bare.matchAll(BARE)) found.push({ at: m.index ?? 0, raw: m[0] });
  found.sort((a, b) => a.at - b.at);
  for (const f of found) add(f.raw);
  return out;
}

/** Every quoted string inside the reply's own Iris cards: the files those cards already draw. */
export function pathsInCards(messageId: string, text: string): Set<string> {
  const out = new Set<string>();
  for (const card of cardsInMessage(messageId, text)) {
    for (const m of card.source.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\$]|\\.)*)`/g)) {
      const s = cleanTarget(m[1] ?? m[2] ?? m[3] ?? "");
      if (s && mediaKind(s)) out.add(s);
    }
  }
  return out;
}

const SIDE = /^(.*?)[-_.](before|after)(\.[a-z0-9]+)$/i;

/** The key two files of a before and after pair share, and which side this one is; null otherwise. */
export function pairKey(path: string): { key: string; side: "before" | "after"; label: string } | null {
  const slash = path.lastIndexOf("/");
  const dir = path.slice(0, slash + 1);
  const name = path.slice(slash + 1);
  // x-before.png and x-after.png, side by side in one folder.
  const m = SIDE.exec(name);
  if (m && m[1]) return { key: `${dir}${m[1]}\0${m[3].toLowerCase()}`, side: m[2].toLowerCase() as "before" | "after", label: m[1] };
  // before/x.png and after/x.png: sibling folders, the same file name.
  const parts = path.split("/");
  for (let i = parts.length - 2; i >= 0; i--) {
    const seg = parts[i].toLowerCase();
    if (seg === "before" || seg === "after") {
      const key = [...parts.slice(0, i), "\0", ...parts.slice(i + 1)].join("/");
      return { key, side: seg, label: parts.slice(i + 1).join("/").replace(/\.[a-z0-9]+$/i, "") };
    }
  }
  return null;
}

/**
 * Tiles in reading order. Two files of one kind that pair up (x-before and x-after, or before/x and
 * after/x) become one pair tile where the first of them stood; every other file is its own tile.
 */
export function mediaTiles<T extends MediaLink>(items: readonly T[]): MediaTile<T>[] {
  const sides = new Map<string, { before?: T; after?: T; label: string }>();
  for (const it of items) {
    const p = pairKey(it.path);
    if (!p) continue;
    const k = `${it.kind}\0${p.key}`;
    const entry = sides.get(k) ?? { label: p.label };
    if (!entry[p.side]) entry[p.side] = it;
    sides.set(k, entry);
  }
  const tiles: MediaTile<T>[] = [];
  const placed = new Set<T>();
  for (const it of items) {
    if (placed.has(it)) continue;
    const p = pairKey(it.path);
    const entry = p ? sides.get(`${it.kind}\0${p.key}`) : undefined;
    // Only the two files that make the pair join it; a third with the same key (x_before beside x-before) stays single.
    if (entry?.before && entry.after && (it === entry.before || it === entry.after)) {
      placed.add(entry.before);
      placed.add(entry.after);
      tiles.push({ kind: "pair", before: entry.before, after: entry.after, label: entry.label });
    } else {
      placed.add(it);
      tiles.push({ kind: "single", item: it });
    }
  }
  return tiles;
}

/** The tiles a strip draws and how many more the "+N" tile stands for. */
export function stripLayout<T>(tiles: readonly T[], max = MAX_TILES): { shown: T[]; more: number } {
  return { shown: tiles.slice(0, max), more: Math.max(0, tiles.length - max) };
}

/** A file's name for labels and the lightbox title. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The card that opens a pair side by side: Compare, before first. */
export function compareSource(before: string, after: string): string {
  return `<Compare mode="side" images={[{ src: ${JSON.stringify(before)}, label: "Before" }, { src: ${JSON.stringify(after)}, label: "After" }]} />`;
}
