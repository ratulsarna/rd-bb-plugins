// ActionLog's model: what an agent changed outside the repo, grouped by kind, with what can't be
// undone first. Whether a step can be undone is one of three answers: a command that undoes it,
// "cannot be undone", or not said, and not said is shown as exactly that.
import { formatBytes } from "./format";
import { readSize } from "./machines";
import { readTime } from "./thread-status";
import { type CommandReading, plainWords, readCommand } from "./command";

export type Undo = { kind: "command"; reading: CommandReading } | { kind: "never"; why: string | null } | { kind: "unsaid" };

export interface LogRow {
  what: string;
  where: string | null;
  size: number | null;
  sizeText: string | null;
  at: number | null;
  undo: Undo;
  note: string | null;
}
export interface LogGroup {
  kind: string;
  label: string;
  icon: string;
  rows: LogRow[];
  never: number;
  unsaid: number;
  /** Bytes of the rows that gave a size, and how many didn't. */
  bytes: number;
  sized: number;
}
export interface LogModel {
  groups: LogGroup[];
  count: number;
  never: number;
  unsaid: number;
  freed: number;
  /** Deletions with no size, so the total says it is short. */
  unsized: number;
}

const KINDS: Record<string, { label: string; icon: string; words: string[] }> = {
  deleted: { label: "Deleted", icon: "trash-2", words: ["delete", "deleted", "remove", "removed", "rm", "uninstall", "uninstalled", "erased", "cleaned", "pruned", "purged"] },
  sent: { label: "Sent or published", icon: "send", words: ["sent", "send", "published", "publish", "posted", "deployed", "deploy", "pushed", "released", "emailed"] },
  moved: { label: "Moved", icon: "folder-input", words: ["move", "moved", "renamed", "rename", "mv", "relocated"] },
  configured: { label: "Configured", icon: "settings-2", words: ["configure", "configured", "config", "changed", "change", "set", "edited", "updated setting", "enabled", "disabled", "modified"] },
  installed: { label: "Installed", icon: "package-plus", words: ["install", "installed", "added", "updated", "upgraded", "upgrade", "update"] },
  created: { label: "Created", icon: "file-plus-2", words: ["create", "created", "new", "made", "wrote", "downloaded"] },
  restarted: { label: "Restarted", icon: "rotate-cw", words: ["restart", "restarted", "reloaded", "rebooted", "started", "start", "reset"] },
  stopped: { label: "Stopped", icon: "square", words: ["stop", "stopped", "killed", "quit", "kill", "shutdown"] },
};
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([id, k]) => k.words.map((w) => [w, id] as const)));
const ORDER = Object.keys(KINDS);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const first = (o: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return undefined;
};

const NEVER = /^(no|none|never|n\/a|not? (possible|undoable)|can(no|')t( be undone)?|cannot( be undone)?|irreversible|permanent|impossible)[.]?$/i;

/** How a row is undone: a command, false or "no" for never, nothing for not said. */
export function readUndo(o: Record<string, unknown>): Undo {
  const v = first(o, ["undo", "revert", "restore", "rollback"]);
  const why = plainWords(first(o, ["undoNote", "why"]), 300);
  if (o.irreversible === true || o.reversible === false || v === false) return { kind: "never", why };
  const text = isObj(v) ? first(v, ["command", "cmd", "run"]) : v;
  if (typeof text === "string" && text.trim()) return NEVER.test(text.trim()) ? { kind: "never", why } : { kind: "command", reading: readCommand(text) };
  return { kind: "unsaid" };
}

export const MAX_ROWS = 5000;

export function normalizeLog(input: unknown): { model: LogModel; problems: string[] } {
  const problems: string[] = [];
  let list: { row: unknown; kind?: string }[] | null = null;
  if (Array.isArray(input)) list = input.map((row) => ({ row }));
  else if (isObj(input)) {
    const inner = first(input, ["items", "actions", "changes", "log"]);
    if (Array.isArray(inner)) list = inner.map((row) => ({ row }));
    // {deleted: [...], installed: [...]}: keyed by kind.
    else if (Object.values(input).some(Array.isArray)) list = Object.entries(input).flatMap(([kind, rows]) => (Array.isArray(rows) ? rows.map((row) => ({ row, kind })) : []));
    else if (first(input, ["what", "name", "path", "target"]) !== undefined) list = [{ row: input }];
  }
  if (input !== undefined && input !== null && !list) problems.push('needs a list of actions: [{kind: "deleted", what, where, size, undo}]');
  const groups = new Map<string, LogGroup>();
  const total = list?.length ?? 0;
  if (total > MAX_ROWS) problems.push(`showing the first ${MAX_ROWS.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} actions`);
  (list ?? []).slice(0, MAX_ROWS).forEach(({ row, kind: keyed }, k) => {
    const o = isObj(row) ? row : typeof row === "string" ? { what: row } : null;
    const what = o ? (plainWords(first(o, ["what", "name", "target", "item", "title", "path"]), 500) ?? null) : null;
    if (!o || !what) {
      if (problems.length < 5) problems.push(`action ${k + 1} needs what was changed`);
      return;
    }
    const word = plainWords(first(o, ["kind", "action", "type", "verb"]) ?? keyed, 40)?.toLowerCase() ?? null;
    const id = word ? (KIND_OF.get(word) ?? word) : "other";
    const g = groups.get(id) ?? { kind: id, label: KINDS[id]?.label ?? id[0].toUpperCase() + id.slice(1), icon: KINDS[id]?.icon ?? "circle-dot", rows: [], never: 0, unsaid: 0, bytes: 0, sized: 0 };
    groups.set(id, g);
    const rawSize = first(o, ["size", "bytes", "freed"]);
    const size = readSize(rawSize);
    const where = plainWords(first(o, ["where", "path", "from", "location", "machine"]), 500);
    const to = plainWords(first(o, ["to", "destination"]), 500);
    const undo = readUndo(o);
    if (undo.kind === "command" && undo.reading.refuse && problems.length < 5) problems.push(`action ${k + 1} (${what.slice(0, 40)}): its undo command ${undo.reading.hidden.length ? "has hidden characters" : "is too long to check"}`);
    g.rows.push({ what, where: where === what ? null : to && where ? `${where} to ${to}` : (where ?? (to ? `to ${to}` : null)), size, sizeText: size !== null ? formatBytes(size) : plainWords(rawSize, 40), at: readTime(first(o, ["at", "when", "time", "date"])), undo, note: plainWords(first(o, ["note", "detail"]), 500) });
    if (undo.kind === "never") g.never++;
    if (undo.kind === "unsaid") g.unsaid++;
    if (size !== null) {
      g.bytes += size;
      g.sized++;
    }
  });
  const rank = { never: 0, unsaid: 1, command: 2 } as const;
  const at = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : id === "other" ? 99 : 50);
  const sorted = [...groups.values()].sort((a, b) => at(a.kind) - at(b.kind));
  // Irreversible first, then not said, then what can be undone; each in the order given.
  for (const g of sorted) g.rows.sort((a, b) => rank[a.undo.kind] - rank[b.undo.kind]);
  const sum = (f: (g: LogGroup) => number) => sorted.reduce((n, g) => n + f(g), 0);
  const deleted = groups.get("deleted");
  return { model: { groups: sorted, count: sum((g) => g.rows.length), never: sum((g) => g.never), unsaid: sum((g) => g.unsaid), freed: deleted?.bytes ?? 0, unsized: deleted ? deleted.rows.length - deleted.sized : 0 }, problems };
}
