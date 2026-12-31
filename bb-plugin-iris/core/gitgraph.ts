// GitGraph: commits as lanes. Reads {sha, parents, refs} rows, the text of one git log format or
// bb:graph, puts children above parents, gives every line of history a lane that stays put as new
// commits arrive, and counts what each branch is ahead and behind.
import { jsonBreak, lineNumber } from "./data";
import { epochMs } from "./project";
import { toText } from "./evaluate";

/** The one git log format read as text: tab-separated, the subject last so tabs in it do no harm. */
export const GIT_LOG_FORMAT = "%H%x09%P%x09%an%x09%aI%x09%D%x09%s";
export const GIT_LOG_COMMAND = `git log --all --date-order -n 200 --pretty=format:'${GIT_LOG_FORMAT}'`;
export const MAX_GRAPH_COMMITS = 1000;
const MAX_BRANCHES = 200;
/** Open branches keep their lane to themselves up to this many; past it lanes are shared to stay narrow. */
const OWN_LANES = 6;

export interface GitRef {
  kind: "branch" | "remote" | "tag" | "head";
  name: string;
  /** The branch that is checked out. */
  current: boolean;
}

export interface GraphCommit {
  sha: string;
  /** Resolved to the listed commit's full id where it is in the list. */
  parents: string[];
  subject: string;
  author: string;
  at: number | null;
  refs: GitRef[];
  /** About how many commits between this one and its first parent are left out. */
  skipped: number;
  /** About how many newer commits on its line are left out. */
  above: number;
  lane: number;
}

export interface GraphBranch {
  name: string;
  remote: boolean;
  /** Commit id of its tip; null when the tip is not in the list. */
  tip: string | null;
  lane: number | null;
  ahead: number | null;
  behind: number | null;
  /** Its commits are known to have come into the base by a merge. */
  merged: boolean;
  /** Nothing of its own, and no merge that says it ever had: a new branch, or one fast-forwarded. */
  empty: boolean;
  current: boolean;
  base: boolean;
}

/** One line in a row: from its top or its dot, to its dot or its bottom. */
export interface LaneLine {
  lane: number;
  from: "top" | "dot";
  to: "dot" | "bottom";
  dashed: boolean;
}

export interface LaneCurve {
  /** in: another lane's line ends at this row's dot. out: a merged line leaves the dot. */
  kind: "in" | "out";
  lane: number;
  dashed: boolean;
}

export interface GraphRow {
  commit: GraphCommit;
  lines: LaneLine[];
  curves: LaneCurve[];
}

export interface GraphModel {
  rows: GraphRow[];
  lanes: number;
  branches: GraphBranch[];
  base: string | null;
  byId: Map<string, GraphCommit>;
  /** Local branches the source knows by name only. */
  undrawn: string[];
  undrawnMore: number;
  problems: string[];
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const words = (v: unknown): string => toText(v).trim();

function pick(o: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (o[k] != null && o[k] !== "") return o[k];
  return undefined;
}

/** A decoration as git prints it: "HEAD -> main", "tag: v1.2", "origin/main", "refs/heads/x". */
export function readRef(raw: string): GitRef | null {
  let s = raw.trim();
  if (!s || /(^|\/)HEAD -> .*\/|\/HEAD$/.test(s)) return /^HEAD -> /.test(s) ? readHead(s) : null;
  if (/^HEAD -> /.test(s)) return readHead(s);
  if (s === "HEAD") return { kind: "head", name: "HEAD", current: true };
  if (/^tag: /.test(s) || s.startsWith("refs/tags/")) return { kind: "tag", name: s.replace(/^tag: (refs\/tags\/)?|^refs\/tags\//, ""), current: false };
  if (/^(refs\/)?remotes\//.test(s)) return { kind: "remote", name: s.replace(/^(refs\/)?remotes\//, ""), current: false };
  s = s.replace(/^refs\/heads\//, "");
  return { kind: /^(origin|upstream)\//.test(s) ? "remote" : "branch", name: s, current: false };
}

function readHead(s: string): GitRef {
  return { kind: "branch", name: s.replace(/^HEAD -> (refs\/heads\/)?/, ""), current: true };
}

function readRefs(o: Record<string, unknown>): GitRef[] {
  const out: GitRef[] = [];
  const add = (r: GitRef | null) => {
    if (r?.name && !out.some((x) => x.kind === r.kind && x.name === r.name)) out.push(r);
  };
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(words) : typeof v === "string" ? v.replace(/^\s*\(|\)\s*$/g, "").split(",") : []);
  list(pick(o, ["refs", "decorations", "ref", "refNames"])).forEach((r) => add(readRef(r)));
  list(pick(o, ["branches", "branch"])).forEach((r) => add(readRef(r)));
  list(pick(o, ["tags", "tag"])).forEach((r) => add(readRef(`tag: ${r.replace(/^tag: /, "")}`)));
  // A pushed branch at the same commit says nothing the local one doesn't.
  return out.filter((r) => r.kind !== "remote" || !out.some((b) => b.kind === "branch" && r.name.endsWith(`/${b.name}`)));
}

function readTime(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? epochMs(v) : null;
  const s = words(v);
  if (!s) return null;
  if (/^\d{9,13}$/.test(s)) return epochMs(Number(s));
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

const SHA = /^[0-9a-z][0-9a-z_-]{0,63}$/i;

function parseLog(text: string): { rows: Record<string, unknown>[]; bad: string | null } {
  const rows: Record<string, unknown>[] = [];
  let bad: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = line.split("\t");
    if (cells.length < 6 || !/^[0-9a-f]{4,64}$/i.test(cells[0].trim())) {
      bad ??= line.trim();
      continue;
    }
    const [sha, parents, author, at, refs, ...subject] = cells;
    rows.push({ sha: sha.trim(), parents, author, at, refs, subject: subject.join(" ") });
  }
  return { rows, bad };
}

export function normalizeGraph(input: unknown, opts: { base?: string } = {}): GraphModel {
  const model: GraphModel = { rows: [], lanes: 0, branches: [], base: null, byId: new Map(), undrawn: [], undrawnMore: 0, problems: [] };
  let data = input;
  if (typeof data === "string") {
    const t = data.trim();
    if (/^[[{]/.test(t)) {
      try {
        data = JSON.parse(t);
      } catch {
        model.problems.push(`the JSON does not parse${jsonBreak(input as string)}`);
        return model;
      }
    } else {
      const log = parseLog(t);
      if (!log.rows.length && t) {
        model.problems.push(`line ${lineNumber(input as string, log.bad)} is not a commit in the format read here; use ${GIT_LOG_COMMAND}`);
        return model;
      }
      data = log.rows;
    }
  }
  const o = rec(data);
  const list = Array.isArray(data) ? data : o && Array.isArray(o.commits) ? o.commits : null;
  if (!list) {
    if (data != null) model.problems.push(`commits is a list of {sha, parents, subject, author, at, refs} or the text of ${GIT_LOG_COMMAND}`);
    return model;
  }

  // ---- commits ----
  const commits: GraphCommit[] = [];
  let odd = 0;
  let noParents = 0;
  for (const row of list.slice(0, MAX_GRAPH_COMMITS)) {
    const c = rec(row);
    const sha = c ? words(pick(c, ["sha", "hash", "oid", "id", "commit"])) : "";
    if (!c || !SHA.test(sha)) {
      odd++;
      continue;
    }
    if (model.byId.has(sha)) continue;
    const parentsIn = pick(c, ["parents", "parent", "parentHashes"]);
    if (parentsIn === undefined && !("parents" in c) && !("parent" in c)) noParents++;
    const parents = (Array.isArray(parentsIn) ? parentsIn.map((p) => words(rec(p) ? pick(rec(p)!, ["sha", "hash", "oid"]) : p)) : words(parentsIn).split(/[\s,]+/)).filter((p) => SHA.test(p) && p !== sha);
    const author = pick(c, ["author", "authorName", "name"]);
    const skipped = Number(c.skipped);
    const above = Number(c.above);
    const commit: GraphCommit = {
      sha,
      parents: [...new Set(parents)],
      subject: words(pick(c, ["subject", "message", "title"])).split("\n")[0],
      author: words(rec(author) ? pick(rec(author)!, ["name", "login", "email"]) : author),
      at: readTime(pick(c, ["at", "date", "authoredAt", "committedAt", "time", "timestamp"])),
      refs: readRefs(c),
      skipped: Number.isFinite(skipped) && skipped > 0 ? Math.floor(skipped) : 0,
      above: Number.isFinite(above) && above > 0 ? Math.floor(above) : 0,
      lane: 0,
    };
    commits.push(commit);
    model.byId.set(sha, commit);
  }
  if (odd) model.problems.push(`${odd} ${odd === 1 ? "commit has" : "commits have"} no sha`);
  // git log --oneline has no parents, and lanes drawn from it would be made up.
  if (commits.length > 1 && noParents === commits.length) model.problems.push("the commits have no parents, so the branches between them can't be drawn; give parents: [sha] on each");
  if (list.length > MAX_GRAPH_COMMITS) model.problems.push(`showing the first ${MAX_GRAPH_COMMITS.toLocaleString("en-US")} of ${list.length.toLocaleString("en-US")} commits`);
  if (!commits.length) return model;

  // Parents may be short ids of listed commits, or the other way round.
  const short = new Map<string, string>();
  for (const c of commits) short.set(c.sha.slice(0, 7), c.sha);
  for (const c of commits) {
    c.parents = [
      ...new Set(
        c.parents.map((p) => {
          if (model.byId.has(p)) return p;
          const hit = short.get(p.slice(0, 7));
          return hit && (hit.startsWith(p) || p.startsWith(hit)) ? hit : p;
        }),
      ),
    ].filter((p) => p !== c.sha);
  }

  const sorted = sortCommits(commits, model.byId);
  if (sorted.length < commits.length) model.problems.push("some commits are their own ancestors; they are left out");
  for (const c of commits) if (!sorted.includes(c)) model.byId.delete(c.sha);
  const row = new Map(sorted.map((c, k) => [c.sha, k]));

  // ---- branches ----
  const given = new Map<string, Record<string, unknown>>();
  for (const b of o && Array.isArray(o.branches) ? o.branches.slice(0, MAX_BRANCHES) : []) {
    const x = rec(b);
    const name = x ? words(pick(x, ["name", "branch"])) : words(b);
    if (name) given.set(name, x ?? {});
  }
  const tips = new Map<string, { sha: string; ref: GitRef }>();
  for (const c of sorted) for (const r of c.refs) if ((r.kind === "branch" || r.kind === "remote") && !tips.has(r.name)) tips.set(r.name, { sha: c.sha, ref: r });
  const current = words(o?.branch) || [...tips.values()].find((t) => t.ref.current)?.ref.name || [...given].find(([, x]) => x.current === true)?.[0] || "";
  const names = [...tips.keys()];
  const asked = opts.base || words(o?.base);
  const base = [asked, "main", "master", "trunk", `origin/${asked || "main"}`, "origin/master"].find((n) => n && tips.has(n)) ?? (asked || null);
  model.base = base;

  // ---- chains: the runs of first parents each branch is drawn along ----
  const chainOf = new Map<string, number>();
  const chains: { shas: string[]; tip: boolean }[] = [];
  const claim = (from: string, tip: boolean) => {
    if (chainOf.has(from) || !row.has(from)) return;
    const shas: string[] = [];
    for (let at: string | undefined = from; at && row.has(at) && !chainOf.has(at); at = model.byId.get(at)!.parents[0]) {
      shas.push(at);
      chainOf.set(at, chains.length);
    }
    chains.push({ shas, tip });
  };
  const baseTip = base ? tips.get(base)?.sha : undefined;
  // Without a base in the list (a partial read), its line is the run of commits that say they are part of it.
  const stem = baseTip ?? sorted.find((c) => c.above > 0)?.sha ?? (tips.size ? undefined : sorted[0]?.sha);
  if (stem) claim(stem, true);
  // By name, never by date: a new commit must not reshuffle which lane is whose.
  const byKind = (k: GitRef["kind"]) => names.filter((n) => tips.get(n)!.ref.kind === k).sort((a, b) => a.localeCompare(b));
  for (const n of [...byKind("branch"), ...byKind("remote")]) claim(tips.get(n)!.sha, true);
  for (const c of sorted) claim(c.sha, false);

  // ---- lanes ----
  const last = sorted.length;
  const mergeTop = new Map<number, number>();
  sorted.forEach((c, k) =>
    c.parents.slice(1).forEach((p) => {
      const ch = chainOf.get(p);
      if (ch != null) mergeTop.set(ch, Math.min(mergeTop.get(ch) ?? Infinity, k));
    }),
  );
  const open = chains.filter((c, k) => c.tip && !mergeTop.has(k)).length;
  const spans = chains.map((c, k) => {
    const end = model.byId.get(c.shas[c.shas.length - 1])!;
    const top = Math.min(row.get(c.shas[0])!, mergeTop.get(k) ?? Infinity);
    // An open branch owns the space above its tip: its next commits land there.
    return { k, top: k === 0 || (c.tip && !mergeTop.has(k) && open <= OWN_LANES) ? -1 : top, bottom: end.parents.length ? (row.get(end.parents[0]) ?? last) : row.get(end.sha)! + 0.5 };
  });
  const lanes: { top: number; bottom: number }[][] = [];
  const laneOf: number[] = [];
  // Oldest first, so lanes are given out from the end of history that doesn't move.
  for (const s of [...spans].sort((a, b) => Number(b.k === 0) - Number(a.k === 0) || b.bottom - a.bottom || a.k - b.k)) {
    // The base keeps lane 0 for its whole life, also below where the list stops.
    let lane = s.k === 0 ? 0 : 1;
    if (s.k !== 0) while (lanes[lane]?.some((u) => u.top < s.bottom && s.top < u.bottom)) lane++;
    while (lanes.length <= lane) lanes.push([]);
    lanes[lane].push(s);
    laneOf[s.k] = lane;
  }
  model.lanes = lanes.length;
  for (const c of sorted) c.lane = laneOf[chainOf.get(c.sha)!];

  // ---- lines ----
  const rows: GraphRow[] = sorted.map((commit) => ({ commit, lines: [], curves: [] }));
  const drawn = new Set<string>();
  const line = (r: number, lane: number, from: LaneLine["from"], to: LaneLine["to"], dashed: boolean) => {
    const key = `${r}:${lane}:${from}:${to}`;
    if (drawn.has(key)) return;
    drawn.add(key);
    rows[r].lines.push({ lane, from, to, dashed });
  };
  sorted.forEach((c, a) => {
    c.parents.forEach((p, i) => {
      const b = row.get(p);
      const dashed = i === 0 && c.skipped > 0;
      if (b == null) {
        // The history goes on past the list.
        if (i === 0) line(a, c.lane, "dot", "bottom", true);
        return;
      }
      const to = model.byId.get(p)!.lane;
      const via = i === 0 ? c.lane : to;
      if (via === c.lane) line(a, via, "dot", "bottom", dashed);
      else rows[a].curves.push({ kind: "out", lane: via, dashed: false });
      for (let r = a + 1; r < b; r++) line(r, via, "top", "bottom", dashed);
      if (via === to) line(b, via, "top", "dot", dashed);
      else rows[b].curves.push({ kind: "in", lane: via, dashed });
    });
  });
  model.rows = rows;

  // ---- ahead and behind ----
  const reach = (from: string): Set<string> => {
    const seen = new Set<string>([from]);
    const queue = [from];
    for (let k = 0; k < queue.length; k++) for (const p of model.byId.get(queue[k])?.parents ?? []) if (model.byId.has(p) && !seen.has(p)) (seen.add(p), queue.push(p));
    return seen;
  };
  const baseSet = baseTip ? reach(baseTip) : null;
  // The base's own line. What the base has beside it came in through a merge.
  const trunk = new Set<string>();
  for (let at = baseTip; at && model.byId.has(at) && !trunk.has(at); at = model.byId.get(at)!.parents[0]) trunk.add(at);
  const baseName = base?.replace(/^origin\//, "") ?? null;
  for (const n of [...byKind("branch"), ...byKind("remote").filter((r) => !byKind("branch").includes(r.replace(/^[^/]+\//, ""))), ...[...given.keys()].filter((g) => !tips.has(g))].slice(0, MAX_BRANCHES)) {
    const tip = tips.get(n)?.sha ?? null;
    const isBase = n === base || n === baseName;
    const says = given.get(n);
    let ahead: number | null = typeof says?.ahead === "number" ? says.ahead : null;
    let behind: number | null = typeof says?.behind === "number" ? says.behind : null;
    if (!isBase && tip && baseSet && ahead === null) {
      const own = reach(tip);
      const shared = [...own].some((s) => baseSet.has(s));
      if (shared) {
        ahead = [...own].filter((s) => !baseSet.has(s)).length;
        behind ??= [...baseSet].filter((s) => !own.has(s)).length;
      }
    }
    const merged = !isBase && !ahead && (says?.merged === true || Boolean(tip && baseSet?.has(tip) && !trunk.has(tip)));
    model.branches.push({ name: n, remote: tips.get(n)?.ref.kind === "remote", tip, lane: tip ? model.byId.get(tip)!.lane : null, ahead, behind, merged, empty: !isBase && !merged && ahead === 0, current: n === current, base: isBase });
  }
  model.branches.sort((a, b) => Number(b.base) - Number(a.base) || Number(b.current) - Number(a.current) || Number(a.merged || a.empty) - Number(b.merged || b.empty) || a.name.localeCompare(b.name));
  model.undrawn = Array.isArray(o?.undrawn) ? o.undrawn.map(words).filter(Boolean).slice(0, MAX_BRANCHES) : [];
  model.undrawnMore = typeof o?.more === "number" && o.more > 0 ? Math.floor(o.more) : 0;
  return model;
}

/** Children before parents. The given order stays where it already does that; else newest first. */
function sortCommits(commits: GraphCommit[], byId: Map<string, GraphCommit>): GraphCommit[] {
  const at = new Map(commits.map((c, k) => [c.sha, k]));
  const ordered = commits.every((c, k) => c.parents.every((p) => !at.has(p) || at.get(p)! > k));
  if (ordered) return commits;
  const waiting = new Map<string, number>();
  for (const c of commits) for (const p of c.parents) if (at.has(p)) waiting.set(p, (waiting.get(p) ?? 0) + 1);
  // A commit without a date sorts right after the children that name it.
  const time = new Map<string, number>(commits.map((c) => [c.sha, c.at ?? Infinity]));
  const ready = commits.filter((c) => !waiting.get(c.sha));
  const out: GraphCommit[] = [];
  while (ready.length) {
    let k = 0;
    for (let i = 1; i < ready.length; i++) if (time.get(ready[i].sha)! > time.get(ready[k].sha)! || (time.get(ready[i].sha) === time.get(ready[k].sha) && at.get(ready[i].sha)! < at.get(ready[k].sha)!)) k = i;
    const [c] = ready.splice(k, 1);
    out.push(c);
    for (const p of c.parents) {
      const parent = byId.get(p);
      if (!parent || !at.has(p)) continue;
      if (parent.at == null) time.set(p, Math.min(time.get(p)!, time.get(c.sha)!));
      const left = waiting.get(p)! - 1;
      waiting.set(p, left);
      if (!left) ready.push(parent);
    }
  }
  return out;
}

/** "2 ahead, 5 behind main" in words; null when neither is known. */
export function standing(b: GraphBranch): string | null {
  if (b.base) return null;
  if (b.merged || b.empty) return `${b.merged ? "merged" : "no commits of its own"}${b.behind ? `, ${b.behind.toLocaleString("en-US")} behind` : ""}`;
  const bits = [b.ahead != null ? `${b.ahead.toLocaleString("en-US")} ahead` : "", b.behind ? `${b.behind.toLocaleString("en-US")} behind` : ""].filter(Boolean);
  return bits.length ? bits.join(", ") : null;
}
