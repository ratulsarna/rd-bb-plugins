// Iris as an optional file viewer under bb's "Open with": which files it opens, as which card, how
// large a file each view draws, and how Iris keeps bb's own preview the default. Plain functions;
// ui/file-viewer.tsx draws them and server/openers.ts writes the picks.

export type ViewerKind = "card" | "grid" | "waterfall" | "flamegraph" | "coverage" | "json";

/** Extensions Iris offers to open; bb's preview stays the default for each (keepBuiltinPicks). */
export const VIEWER_EXTENSIONS = ["iris", "csv", "tsv", "jsonl", "har", "cpuprofile", "json"] as const;
/** Whole file names Iris offers to open, whatever their folder. */
export const VIEWER_FILENAMES = ["lcov.info"] as const;

const BY_EXT: Record<string, ViewerKind> = { iris: "card", csv: "grid", tsv: "grid", jsonl: "grid", har: "waterfall", cpuprofile: "flamegraph", json: "json" };

export function viewerKind(path: string): ViewerKind | null {
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1).toLowerCase();
  if (name === "lcov.info") return "coverage";
  const ext = /\.([a-z0-9]+)$/.exec(name)?.[1] ?? "";
  return BY_EXT[ext] ?? null;
}

const MB = 1024 * 1024;
/**
 * The largest file each view draws. Above it a tab would sit parsing and laying out for seconds, so
 * the viewer says the size and offers bb's preview instead. Data views stop at the server's 8 MB
 * load() limit; the JSON tree and a card stop lower, since every node of them is drawn.
 */
export const VIEWER_LIMIT: Record<ViewerKind, number> = { card: 100_000, grid: 8 * MB, waterfall: 8 * MB, flamegraph: 8 * MB, coverage: 8 * MB, json: 2 * MB };

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  if (n < MB) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;
}

/** What the viewer says instead of drawing a file over its view's limit. */
export function tooLargeText(name: string, size: number, kind: ViewerKind): string {
  return `${name} is ${formatBytes(size)}. Iris draws files up to ${formatBytes(VIEWER_LIMIT[kind])} here, so open it in bb's preview instead.`;
}

/** Where bb's file tab says the file lives. */
export interface OpenerSource {
  kind: "host" | "thread-storage" | "workspace";
  threadId: string | null;
}

/**
 * The file as a card path that Iris's server resolves for the thread: workspace paths as they are,
 * thread storage under $BB_THREAD_STORAGE/, host paths absolute. Null without a thread, since
 * Iris reads files only through a thread's workspace and storage.
 */
export function viewerPath(path: string, source: OpenerSource): string | null {
  if (!source.threadId || !path) return null;
  if (source.kind === "thread-storage") return `$BB_THREAD_STORAGE/${path.replace(/^\/+/, "")}`;
  return path;
}

/** The card that draws a file of this kind. A card file is its own card (ui/file-viewer.tsx reads it). */
export function viewerSource(kind: Exclude<ViewerKind, "card">, file: string, height: number): string {
  const at = JSON.stringify(file);
  const h = Math.max(240, Math.round(height));
  switch (kind) {
    case "grid":
      return `<DataGrid rows={load(${at})} height={${h}} />`;
    case "waterfall":
      return `<Waterfall har={load(${at})} height={${h}} />`;
    case "flamegraph":
      return `<Flamegraph profile={load(${at})} />`;
    case "coverage":
      return `<Coverage report={load(${at}, { raw: true })} />`;
    case "json":
      return `<Json value={load(${at})} depth={2} />`;
  }
}

/** bb's own view in an exclusive slot's pick map. */
export const BUILTIN_PICK = "__builtin__";

/**
 * bb's rule for a key nobody picked ("Automatic") hands it to the first plugin the person installed,
 * which would make Iris the default viewer for every CSV. For each of Iris's keys with no entry
 * yet, this writes bb's own preview, once: `done` holds keys already handled, so an entry the
 * person later clears is never written again. A key with any entry, including an explicit
 * "__automatic__" the person chose, is left alone and marked done.
 */
export function keepBuiltinPicks(current: Readonly<Record<string, string>> | undefined, keys: readonly string[], done: ReadonlySet<string>): { next: Record<string, string>; added: string[]; handled: string[] } {
  const next: Record<string, string> = { ...current };
  const added: string[] = [];
  const handled: string[] = [];
  for (const key of keys) {
    if (done.has(key)) continue;
    if (next[key] === undefined) {
      next[key] = BUILTIN_PICK;
      added.push(key);
    }
    handled.push(key);
  }
  return { next, added, handled };
}
