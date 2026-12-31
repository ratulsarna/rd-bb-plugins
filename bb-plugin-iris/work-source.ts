// Server side of the sources that span more than one branch: bb:prs (the repository's pull
// requests through the GitHub CLI), bb:since (what happened since the person last looked) and
// bb:waiting?scope=all (everything that waits on the person, in every project). They only read.

import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { type CatchItem, DEFAULT_LOOK_BACK_MS, lastLooked, readSince } from "./core/catchup";
import { RUNNING, type ThreadStatus } from "./core/project";
import { type PrItem, readPullRequest } from "./core/pullrequests";
import { type WaitKind, waitingItemOf } from "./core/thread-status";
import { readWhen } from "./core/when";
import type { ProjectSource } from "./project-source";
import { createLocalHostDetector } from "./server-loads";
import { TtlCache, eachLimited } from "./server/cache";
import { type GhProblem, type GhRunner, ghListArgs, ghProblem, isFolder, readPrQuery, runGh } from "./server/gh";

type Answer = { ok: true; value: unknown } | { ok: false; error: string };
type PrsAnswer = { ok: true; prs: PrItem[]; more: boolean; scope: "repository" | "worktrees"; note: string | null } | { ok: false; error: string; kind: GhProblem };
type Row = Record<string, unknown>;

/** GitHub is asked at most this often per list; a card re-reading every 2 s gets the kept answer, failures too. */
export const PRS_TTL_MS = 30_000;
const GLOBAL_WAITING_TTL_MS = 15_000;
const PROJECTS_TTL_MS = 60_000;
/** bb:since goes on without GitHub after this long; the answer is there on the next read. */
const SINCE_GH_WAIT_MS = 3500;
const THREAD_PAGE = 500;
const MAX_THREAD_PAGES = 10;
/** Threads whose waiting questions are read; a waiting thread past these still shows, without its words. */
export const MAX_ASKED = 60;
const MAX_ITEMS = 300;
const MERGED_LOOKED_AT = 30;

interface WaitRow {
  thread: Row;
  kind: WaitKind;
  title: string | null;
  since: number | null;
}

const asRecord = (v: unknown): Row => (v && typeof v === "object" ? (v as Row) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const titleOf = (r: Row) => str(r.title) ?? str(r.titleFallback) ?? "Untitled thread";
const live = (r: Row) => r.deletedAt == null && r.archivedAt == null && r.visibility !== "hidden" && str(r.id) !== null;

const WAIT_WORDS: Record<WaitKind, string> = { question: "A question for you", approval: "An approval", plan: "A plan to approve", input: "Waiting for your answer" };

export interface WorkSource {
  prs(threadId: string, query: Record<string, string>): Promise<Answer>;
  since(threadId: string, query: Record<string, string>): Promise<Answer>;
  waitingAll(threadId: string): Promise<Answer>;
}

export function createWorkSource(bb: BbPluginApi, project: ProjectSource, opts: { now?: () => number; gh?: GhRunner; folder?: (dir: string) => Promise<boolean>; ghWaitMs?: number } = {}): WorkSource {
  const sdk = bb.sdk;
  const clock = opts.now ?? Date.now;
  const gh = opts.gh ?? runGh;
  const folder = opts.folder ?? isFolder;
  const isLocalHost = createLocalHostDetector(() => sdk.system.config());
  const lists = new TtlCache<PrsAnswer>(200, clock);
  const waitingEverywhere = new TtlCache<Row[]>(1, clock);
  const projectNames = new TtlCache<Map<string, string>>(1, clock);

  async function threadPages(query: Row): Promise<Row[]> {
    const all: Row[] = [];
    for (let page = 0; page < MAX_THREAD_PAGES; page++) {
      const rows = (await sdk.threads.list({ ...query, limit: THREAD_PAGE, offset: page * THREAD_PAGE } as never)) as unknown[];
      all.push(...rows.map(asRecord));
      if (rows.length < THREAD_PAGE) break;
    }
    return all;
  }

  async function pending(threadId: string) {
    try {
      const r = (await sdk.threads.interactions.list({ threadId })) as unknown;
      return (Array.isArray(r) ? r : []).map(waitingItemOf).filter((x): x is NonNullable<typeof x> => x !== null);
    } catch {
      return [];
    }
  }

  /** One row per pending question of each thread bb marks as waiting. */
  async function waitingRows(threads: Row[]): Promise<WaitRow[]> {
    const asked = new Map<Row, Awaited<ReturnType<typeof pending>>>();
    // The longest untouched first, so the cap drops the newest.
    const rows = [...threads].sort((a, b) => (num(a.updatedAt) ?? 0) - (num(b.updatedAt) ?? 0));
    await eachLimited(rows.slice(0, MAX_ASKED), 8, async (t) => void asked.set(t, await pending(String(t.id))));
    return rows.flatMap((thread): WaitRow[] => {
      const items = asked.get(thread) ?? [];
      if (!items.length) return [{ thread, kind: "input", title: null, since: num(thread.updatedAt) }];
      return items.map((i) => ({ thread, ...i }));
    });
  }

  // ---------- pull requests ----------

  /** The project's pull requests bb already follows, one per worktree: what is left when gh can't run here. */
  async function fromWorktrees(threadId: string, q: { state: string; limit: number }, note: string): Promise<PrsAnswer> {
    const r = await project.worktreePullRequests(threadId);
    if (!r.ok) return { ok: false, error: r.error, kind: "other" };
    const now = clock();
    const prs = r.pullRequests.map((pr) => readPullRequest(pr, now)).filter((pr): pr is PrItem => pr !== null);
    const fits = prs.filter((pr) => q.state === "all" || (q.state === "open" ? pr.state === "open" || pr.state === "draft" : pr.state === q.state));
    return { ok: true, prs: fits.slice(0, q.limit), more: fits.length > q.limit, scope: "worktrees", note };
  }

  async function listPrs(threadId: string, query: Record<string, string>, recent = false): Promise<PrsAnswer> {
    const parsed = readPrQuery(query);
    if (!parsed.ok) return { ok: false, error: parsed.error, kind: "other" };
    const q = { ...parsed.query, recent };
    const row = asRecord(await sdk.threads.get({ threadId, include: "environment" } as never));
    if (row.deletedAt != null || !row.id) return { ok: false, error: "this thread isn't available", kind: "other" };
    const env = asRecord(row.environment);
    const dir = str(env.path);
    if (!dir) return { ok: false, error: "This thread has no checkout, so it has no pull requests", kind: "no-repo" };
    const filters = q.author || q.labels.length ? "; author and label aren't applied" : "";
    if (!(await isLocalHost(str(env.hostId) ?? ""))) return fromWorktrees(threadId, q, `This checkout is on another machine, so only the pull requests of this project's worktrees are listed${filters}`);
    const args = ghListArgs(q);
    return lists.get(`${dir}\0${args.join("\0")}`, PRS_TTL_MS, async () => {
      if (!(await folder(dir))) return { ok: false, error: "This thread's checkout isn't on disk any more", kind: "no-repo" };
      const run = await gh(args, dir);
      if (!run.ok) return { ok: false, ...ghProblem(run) };
      let rows: unknown;
      try {
        rows = JSON.parse(run.stdout || "[]");
      } catch {
        rows = null;
      }
      if (!Array.isArray(rows)) return { ok: false, error: "gh printed something that isn't a list of pull requests", kind: "other" };
      const now = clock();
      const prs = rows.map((pr) => readPullRequest(pr, now)).filter((pr): pr is PrItem => pr !== null);
      return { ok: true, prs: prs.slice(0, q.limit), more: prs.length > q.limit, scope: "repository", note: null };
    });
  }

  // ---------- since the person last looked ----------

  /** When the person last sent something here or opened one of the project's threads. */
  async function traces(threadId: string, threads: Row[]): Promise<number[]> {
    const history = async () => (await sdk.threads.promptHistory({ threadId, limit: 50 } as never)) as unknown;
    const sent = await history().catch(() => []);
    const times = (Array.isArray(sent) ? sent : []).map((p) => readWhen(asRecord(p).createdAt, clock()));
    for (const t of threads) {
      // bb marks a new thread read as it is made, and plugins open threads of their own: neither is a person looking.
      if (t.parentThreadId == null && t.originPluginId == null && t.lastReadAt !== t.createdAt) times.push(num(t.lastReadAt));
    }
    return times.filter((t): t is number => t !== null);
  }

  /** Merged pull requests and this branch's commits since then, with what couldn't be read. */
  async function landed(threadId: string, at: number): Promise<{ items: CatchItem[]; notes: string[] }> {
    const late = new Promise<null>((resolve) => setTimeout(resolve, opts.ghWaitMs ?? SINCE_GH_WAIT_MS, null).unref?.());
    const [prs, commits] = await Promise.all([
      Promise.race([listPrs(threadId, { state: "merged", limit: String(MERGED_LOOKED_AT) }, true).catch((): PrsAnswer => ({ ok: false, error: "bb couldn't ask GitHub", kind: "other" })), late]),
      project.commits(threadId).catch(() => null),
    ]);
    const notes: string[] = [];
    if (prs === null) notes.push("GitHub is slow to answer, so merged pull requests are missing for now");
    // No GitHub remote is no problem to report: there is nothing to land there.
    else if (!prs.ok && prs.kind !== "no-repo") notes.push(`Merged pull requests are missing. ${prs.error}`);
    const merged = prs?.ok ? prs.prs.filter((p) => p.state === "merged" && (p.endedAt ?? p.updatedAt ?? 0) >= at) : [];
    // Listed by last update, so a merge since then can only be missing when even the oldest listed was updated since.
    if (prs?.ok && prs.more && prs.prs.every((p) => (p.updatedAt ?? 0) >= at)) notes.push(`Only the ${MERGED_LOOKED_AT} pull requests updated last were looked at`);
    const items: CatchItem[] = merged.map((p) => ({ kind: "landed", title: p.title, detail: [p.number ? `#${p.number}` : null, p.author ? `by ${p.author}` : null].filter(Boolean).join(" ") || null, at: p.endedAt ?? p.updatedAt, href: p.url, threadId: null }));
    if (commits?.ok && !merged.some((p) => p.head !== null && p.head === commits.branch)) {
      for (const c of commits.commits) {
        const when = num(c.authoredAt);
        if (when !== null && when >= at) items.push({ kind: "landed", title: c.subject, detail: `Commit ${c.shortSha}${commits.branch ? ` on ${commits.branch}` : ""}`, at: when, href: null, threadId: null });
      }
    }
    return { items, notes };
  }

  return {
    async prs(threadId, query) {
      const r = await listPrs(threadId, query);
      return r.ok ? { ok: true, value: { prs: r.prs, more: r.more, scope: r.scope, note: r.note } } : { ok: false, error: r.error };
    },

    async since(threadId, query) {
      const now = clock();
      const asked = readSince(query.since, now);
      if (!asked.ok) return asked;
      const own = asRecord(await sdk.threads.get({ threadId }));
      const projectId = str(own.projectId);
      if (!projectId || own.deletedAt != null) return { ok: false, error: "this thread's project isn't available" };
      const all = (await threadPages({ projectId, archived: false })).filter((r) => live(r) && r.projectId === projectId);
      const looked = asked.at === null ? lastLooked(await traces(threadId, all), now) : null;
      const at = asked.at ?? looked ?? now - DEFAULT_LOOK_BACK_MS;
      const basis = asked.at !== null ? "given" : looked !== null ? "last-visit" : "day";
      // The project's own threads and the ones this thread started; other threads' subthreads are their parents' business.
      const threads = all.filter((r) => r.parentThreadId == null || r.parentThreadId === threadId);
      const items: CatchItem[] = [];
      const row = (kind: CatchItem["kind"], t: Row, when: number | null): CatchItem => ({ kind, title: titleOf(t), detail: null, at: when, href: null, threadId: str(t.id) });
      for (const t of threads) {
        // The person is reading this thread: its own state is no news here.
        if (t.id === threadId || t.hasPendingInteraction === true) continue;
        const status = str(asRecord(t.runtime).displayStatus) ?? str(t.status) ?? "idle";
        const changed = num(t.statusChangedAt) || num(t.latestAttentionAt) || num(t.updatedAt);
        if (RUNNING[status as ThreadStatus]) {
          items.push(row("running", t, changed));
          continue;
        }
        if (changed === null || changed < at || changed === t.createdAt) continue;
        // Already opened after it ended: seen.
        const read = num(t.lastReadAt);
        if (basis !== "given" && read !== null && read >= changed) continue;
        items.push(row(status === "error" ? "failed" : "finished", t, changed));
      }
      const [waits, land] = await Promise.all([waitingRows(threads.filter((t) => t.hasPendingInteraction === true)), landed(threadId, at)]);
      for (const w of waits) items.push({ kind: "waiting", title: w.title ?? WAIT_WORDS[w.kind], detail: w.thread.id === threadId ? "This thread" : titleOf(w.thread), at: w.since, href: null, threadId: str(w.thread.id) });
      items.push(...land.items);
      items.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
      const notes = land.notes;
      if (items.length > MAX_ITEMS) notes.push(`Only the newest ${MAX_ITEMS} of ${items.length} are listed`);
      return { ok: true, value: { since: at, basis, items: items.slice(0, MAX_ITEMS), notes } };
    },

    async waitingAll(threadId) {
      const rows = await waitingEverywhere.get("all", GLOBAL_WAITING_TTL_MS, async () => {
        const names = projectNames.get("all", PROJECTS_TTL_MS, async () => {
          const list = (await sdk.projects.list({ includePersonal: true } as never)) as unknown[];
          return new Map(list.map(asRecord).map((p) => [String(p.id), str(p.name) ?? ""]));
        });
        const [threads, projects] = await Promise.all([threadPages({ archived: false }), names.catch(() => new Map<string, string>())]);
        const found = await waitingRows(threads.filter((t) => live(t) && t.hasPendingInteraction === true));
        return found.map((w) => ({ threadId: str(w.thread.id), threadTitle: titleOf(w.thread), project: projects.get(String(w.thread.projectId)) || null, kind: w.kind, title: w.title, since: w.since }));
      });
      const out = rows.map((r) => ({ ...r, own: r.threadId === threadId })).sort((a, b) => ((a as Row).since as number ?? Infinity) - ((b as Row).since as number ?? Infinity) || 0);
      return { ok: true, value: out };
    },
  };
}
