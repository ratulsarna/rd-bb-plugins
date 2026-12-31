// Machines' model: bb's machines, joined with whatever load, memory and disk figures a card adds.
// A figure nobody gave stays null all the way to the screen: it is never a zero.
import { readTime } from "./thread-status";
import { formatBytes } from "./format";

export interface Amount {
  /** 0 to 100, or null when only an amount is known. */
  percent: number | null;
  text: string;
}
export type Presence = "connected" | "offline" | "unknown";
export interface Machine {
  id: string | null;
  name: string;
  presence: Presence;
  /** The status word as given, when it says more than connected or offline ("suspended"). */
  word: string | null;
  lastSeen: number | null;
  kind: string | null;
  threads: number | null;
  threadLimit: number | null;
  load: Amount | null;
  memory: Amount | null;
  disk: Amount | null;
  note: string | null;
}

export const MAX_MACHINES = 500;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, n = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || !v.trim() || v.length > 40) return null;
  const n = Number(v.trim().replace(/%$/, "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};
const first = (o: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return undefined;
};

const UNIT: Record<string, number> = { "": 1, b: 1, k: 1e3, kb: 1e3, m: 1e6, mb: 1e6, g: 1e9, gb: 1e9, t: 1e12, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4, ki: 1024, mi: 1024 ** 2, gi: 1024 ** 3, ti: 1024 ** 4 };
/** Bytes from 123456, "120 MB", "1.2G" or "3 GiB". */
export function readSize(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== "string" || v.length > 40) return null;
  const m = /^~?\s*(\d[\d,]{0,20}(?:\.\d{1,6})?)\s*([a-z]{0,3})$/i.exec(v.trim());
  const unit = m ? UNIT[m[2].toLowerCase()] : undefined;
  return m && unit !== undefined ? Number(m[1].replace(/,/g, "")) * unit : null;
}

const clampPct = (n: number) => Math.max(0, Math.min(100, n));
const pctText = (n: number) => `${n > 0 && n < 1 ? "<1" : Math.round(n)}%`;

/** A share of something: 62, "62%", "12 GB of 32 GB", {used, total}, {free, total} or {percent}. */
export function readAmount(v: unknown): Amount | null {
  if (v === null || v === undefined || v === "") return null;
  if (isObj(v)) {
    const total = readSize(first(v, ["total", "size", "limit", "capacity"]));
    const free = readSize(first(v, ["free", "available", "avail"]));
    const used = readSize(v.used) ?? (total !== null && free !== null ? total - free : null);
    if (used !== null && total) return { percent: clampPct((used / total) * 100), text: `${formatBytes(used)} of ${formatBytes(total)}` };
    const pct = num(first(v, ["percent", "usedPercent", "pct"]));
    if (pct !== null) return { percent: clampPct(pct), text: pctText(pct) };
    return used !== null ? { percent: null, text: formatBytes(used) } : null;
  }
  const n = num(v);
  if (n !== null) return n >= 0 && n <= 100 ? { percent: n, text: pctText(n) } : null;
  if (typeof v === "string" && v.length <= 80) {
    const m = /^(.{1,30}?)\s*(?:\/|of)\s*(.{1,30})$/i.exec(v.trim());
    const total = m ? readSize(m[2]) : null;
    // "12/32 GB": the first number borrows the second one's unit.
    const used = m ? readSize(/[a-z]/i.test(m[1]) ? m[1] : `${m[1]}${/[a-z]+$/i.exec(m[2].trim())?.[0] ?? ""}`) : null;
    if (used !== null && total) return { percent: clampPct((used / total) * 100), text: `${formatBytes(used)} of ${formatBytes(total)}` };
    const alone = readSize(v);
    if (alone !== null) return { percent: null, text: formatBytes(alone) };
  }
  return null;
}

/** CPU use as a percent, or a load average against the cores when both are given. */
function readLoad(o: Record<string, unknown>): Amount | null {
  const cpu = num(first(o, ["cpu", "cpuPercent", "cpuPct"]));
  if (cpu !== null && cpu >= 0) return { percent: clampPct(cpu), text: pctText(Math.min(cpu, 100)) };
  const raw = first(o, ["load", "loadAverage", "loadavg", "loadAvg"]);
  if (typeof raw === "string" && /%\s*$/.test(raw)) return readAmount(raw);
  const avg = num(Array.isArray(raw) ? raw[0] : raw);
  if (avg === null || avg < 0) return null;
  const cores = num(first(o, ["cores", "cpus", "cpuCount"]));
  const shown = avg.toFixed(avg < 10 ? 1 : 0);
  return cores ? { percent: clampPct((avg / cores) * 100), text: `${shown} on ${cores} cores` } : { percent: null, text: `${shown} load` };
}

function readPresence(v: unknown): { presence: Presence; word: string | null } {
  if (v === true) return { presence: "connected", word: null };
  if (v === false) return { presence: "offline", word: null };
  const s = str(v, 40);
  if (!s) return { presence: "unknown", word: null };
  if (/^(connected|online|up|active|ready|ok|healthy)$/i.test(s)) return { presence: "connected", word: null };
  if (/^(disconnected|offline|down|unreachable|gone|lost)$/i.test(s)) return { presence: "offline", word: null };
  if (/^(unknown|none)$/i.test(s)) return { presence: "unknown", word: null };
  return { presence: "unknown", word: s[0].toUpperCase() + s.slice(1) };
}

function readMachine(o: Record<string, unknown>): Machine | null {
  const id = str(first(o, ["id", "hostId", "machineId"]), 80);
  const name = str(first(o, ["name", "machine", "host", "hostname", "label"])) ?? id;
  if (!name) return null;
  const t = o.threads;
  const running = Array.isArray(t) ? t.length : isObj(t) ? num(first(t, ["running", "active", "count"])) : num(first(o, ["threads", "running", "runningThreads", "activeThreads"]));
  const limit = num(isObj(t) ? first(t, ["limit", "max"]) : first(o, ["threadLimit", "limit", "maxThreads"]));
  const mem = first(o, ["memory", "mem", "ram", "memoryPercent", "memPercent"]);
  const disk = first(o, ["disk", "storage", "diskPercent"]);
  const status = first(o, ["status", "state", "connected", "online"]);
  return {
    id,
    name,
    ...readPresence(status),
    lastSeen: readTime(first(o, ["lastSeenAt", "lastSeen", "seenAt", "updatedAt"])),
    kind: str(first(o, ["kind", "type"]), 20)?.toLowerCase() ?? null,
    threads: running !== null && running >= 0 ? Math.round(running) : null,
    threadLimit: limit !== null && limit > 0 ? Math.round(limit) : null,
    load: readLoad(o),
    memory: readAmount(mem) ?? (o.memTotal !== undefined ? readAmount({ used: o.memUsed, total: o.memTotal }) : null),
    disk: readAmount(disk) ?? (o.diskTotal !== undefined ? readAmount({ used: o.diskUsed, total: o.diskTotal }) : null),
    note: str(first(o, ["note", "detail"]), 300),
  };
}

function listOf(input: unknown): unknown[] | null {
  if (Array.isArray(input)) return input;
  if (!isObj(input)) return null;
  for (const k of ["machines", "hosts", "items"]) if (Array.isArray(input[k])) return input[k] as unknown[];
  if (first(input, ["name", "id", "host", "hostname"]) !== undefined) return [input];
  // {"build-server": {cpu: 20}}: keyed by name.
  const rows = Object.entries(input).filter(([, v]) => isObj(v));
  return rows.length ? rows.map(([name, v]) => ({ name, ...(v as Record<string, unknown>) })) : null;
}

/** Rows as given, each a machine; what can't be read is named. */
export function normalizeMachines(input: unknown): { machines: Machine[]; problems: string[] } {
  if (input === undefined || input === null) return { machines: [], problems: [] };
  const list = listOf(input);
  if (!list) return { machines: [], problems: ["needs a list of machines: [{name, status, cpu, memory, disk}]"] };
  const problems: string[] = [];
  const machines: Machine[] = [];
  list.slice(0, MAX_MACHINES).forEach((raw, k) => {
    const m = isObj(raw) ? readMachine(raw) : typeof raw === "string" ? readMachine({ name: raw }) : null;
    if (m) machines.push(m);
    else if (problems.length < 5) problems.push(`machine ${k + 1} needs a name or an id`);
  });
  if (list.length > MAX_MACHINES) problems.push(`showing the first ${MAX_MACHINES} of ${list.length} machines`);
  return { machines, problems };
}

/**
 * bb's machines with the card's figures laid over them, matched by id, then by name without regard
 * to case. A row that matches none is kept when it says its own status; the rest are named.
 */
export function mergeMachines(live: Machine[], extra: Machine[]): { machines: Machine[]; unmatched: string[] } {
  const out = live.map((m) => ({ ...m }));
  const unmatched: string[] = [];
  const key = (s: string) => s.trim().toLowerCase();
  for (const e of extra) {
    const at = out.find((m) => e.id !== null && m.id === e.id) ?? out.find((m) => key(m.name) === key(e.name) || (m.id !== null && m.id === e.name));
    if (!at) {
      if (e.presence !== "unknown" || e.word) out.push({ ...e });
      else unmatched.push(e.name);
      continue;
    }
    // bb knows whether it is connected; the card only adds what bb doesn't say.
    at.threads ??= e.threads;
    at.threadLimit ??= e.threadLimit;
    at.load = e.load ?? at.load;
    at.memory = e.memory ?? at.memory;
    at.disk = e.disk ?? at.disk;
    at.note = e.note ?? at.note;
    at.kind ??= e.kind;
  }
  return { machines: out, unmatched };
}

/** Connected first, then unknown, then offline by when they were last seen; names in order inside. */
export function sortMachines(list: Machine[]): Machine[] {
  const rank: Record<Presence, number> = { connected: 0, unknown: 1, offline: 2 };
  return [...list].sort((a, b) => rank[a.presence] - rank[b.presence] || (a.presence === "offline" ? (b.lastSeen ?? 0) - (a.lastSeen ?? 0) : 0) || a.name.localeCompare(b.name, "en"));
}

export type Strain = "ok" | "warn" | "bad";
/** How full reads: memory and disk warn from 90 percent and are bad from 97, CPU and load only warn. */
export function strainOf(what: "load" | "memory" | "disk", a: Amount | null): Strain {
  if (!a || a.percent === null) return "ok";
  if (what === "load") return a.percent >= 90 ? "warn" : "ok";
  return a.percent >= 97 ? "bad" : a.percent >= 90 ? "warn" : "ok";
}
