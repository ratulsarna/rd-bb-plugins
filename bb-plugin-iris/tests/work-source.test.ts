import { describe, expect, it } from "vitest";
import { createBbSource } from "../bb-source";
import type { ProjectSource } from "../project-source";
import { type GhRun, ghEnv, ghListArgs, ghProblem, readPrQuery } from "../server/gh";
import { createWorkSource } from "../work-source";
import { fakeBb } from "./server-fake";

const MIN = 60_000;
const NOW = Date.UTC(2026, 4, 14, 20);
const ago = (m: number) => NOW - m * MIN;

function setup(opts: { gh?: (args: string[]) => GhRun; hostId?: string; ghWaitMs?: number; slow?: boolean } = {}) {
  let now = NOW;
  const fake = fakeBb();
  fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1", environment: { id: "env_1", path: "/ws", hostId: opts.hostId ?? "host_local" } });
  const ran: { args: string[]; cwd: string }[] = [];
  const project = {
    commits: async () => ({ ok: true, branch: "topic", base: "main", commits: [{ sha: "abc1234def", shortSha: "abc1234", subject: "Keep the cart", author: "Rowan", authoredAt: ago(10) }, { sha: "0000000aaa", shortSha: "0000000", subject: "Old one", author: "Rowan", authoredAt: ago(900) }] }),
    worktreePullRequests: async () => ({ ok: true, pullRequests: [{ number: 3, title: "From a worktree", url: "https://github.com/a/b/pull/3", state: "open", base: "main", head: "x", updatedAt: ago(5), autoMerge: false, inMergeQueue: false, checks: { state: "passing", total: 1, passed: 1, failed: 0, pending: 0 }, review: { state: "none", requests: 0 }, mergeability: "mergeable", attention: "" }] }),
  } as unknown as ProjectSource;
  const work = createWorkSource(fake.bb, project, {
    now: () => now,
    folder: async () => true,
    ghWaitMs: opts.ghWaitMs,
    gh: async (args, cwd) => {
      ran.push({ args, cwd });
      if (opts.slow) await new Promise((r) => setTimeout(r, 200));
      return opts.gh ? opts.gh(args) : { ok: true, stdout: "[]" };
    },
  });
  return { fake, ran, work, source: createBbSource(fake.bb, project, work), tick: (ms: number) => (now += ms) };
}

type Row = Record<string, unknown>;
/** Thread rows as bb lists them. */
const row = (id: string, o: Row = {}): Row => ({ id, projectId: "prj_1", parentThreadId: null, title: id, visibility: "visible", deletedAt: null, archivedAt: null, hasPendingInteraction: false, originPluginId: null, createdAt: ago(5000), lastReadAt: ago(5000), statusChangedAt: ago(5000), updatedAt: ago(5000), runtime: { displayStatus: "idle" }, ...o });
const listOf = (rows: Row[]) => async (args: { projectId?: string; offset?: number }) => (args.offset ? [] : rows.filter((r) => !args.projectId || r.projectId === args.projectId));

describe("bb:prs", () => {
  it("passes only checked options to gh, without a shell", () => {
    expect(readPrQuery({ state: "all", author: "@me", label: "bug, needs review", limit: "10" })).toEqual({ ok: true, query: { state: "all", author: "@me", labels: ["bug", "needs review"], limit: 10 } });
    expect(ghListArgs({ state: "open", author: "app/bot", labels: ["--web"], limit: 5 }).slice(0, 6)).toEqual(["pr", "list", "--state=open", "--limit=6", "--author=app/bot", "--label=--web"]);
    for (const q of [{ state: "gone" }, { author: "a b" }, { author: "--web" }, { limit: "x" }, { limit: "0" }, { repo: "a/b" }, { label: "a\nb" }]) expect(readPrQuery(q as unknown as Record<string, string>).ok).toBe(false);
    expect(readPrQuery({ limit: "5000" })).toMatchObject({ query: { limit: 50 } });
  });

  it("hands gh neither bb's variables nor another repository", () => {
    const env = ghEnv({ BB_TOKEN: "x", GH_REPO: "a/b", HOME: "/home/x", PATH: "/bin" });
    expect(env).toMatchObject({ HOME: "/home/x", GH_PROMPT_DISABLED: "1" });
    expect(env.BB_TOKEN).toBeUndefined();
    expect(env.GH_REPO).toBeUndefined();
  });

  it("lists the repository's pull requests and says when there are more", async () => {
    const { source, ran, tick } = setup({ gh: () => ({ ok: true, stdout: JSON.stringify([1, 2, 3].map((n) => ({ number: n, title: `PR ${n}`, state: "OPEN" }))) }) });
    const r = await source.read("thr_a", "bb:prs?limit=2");
    expect(r).toMatchObject({ ok: true, value: { more: true, scope: "repository", note: null } });
    expect(((r as { value: { prs: unknown[] } }).value.prs)).toHaveLength(2);
    expect(ran[0].cwd).toBe("/ws");
    // Asking again within half a minute doesn't start gh again.
    tick(20_000);
    await source.read("thr_a", "bb:prs?limit=2");
    expect(ran).toHaveLength(1);
  });

  it("explains a missing gh, a missing sign-in and a checkout without GitHub", async () => {
    const run = (stderr: string, reason: "missing" | "failed" | "timeout" = "failed") => ghProblem({ ok: false, reason, stderr });
    expect(run("", "missing").error).toMatch(/isn't installed on the machine bb runs on/);
    expect(run("To get started with GitHub CLI, please run:  gh auth login").kind).toBe("signed-out");
    expect(run("no git remotes found").kind).toBe("no-repo");
    expect(run("fatal: not a git repository (or any of the parent directories): .git").error).toMatch(/isn't a git checkout/);
    expect(run("", "timeout").error).toMatch(/20 s/);
    expect(run("something odd\nmore").error).toBe("gh couldn't list the pull requests: something odd");
    const { source, ran } = setup({ gh: () => ({ ok: false, reason: "missing", stderr: "" }) });
    expect(await source.read("thr_a", "bb:prs")).toMatchObject({ ok: false, error: expect.stringMatching(/isn't installed/) });
    // The failure is kept for a while too, so a live card doesn't start gh every two seconds.
    await source.read("thr_a", "bb:prs");
    expect(ran).toHaveLength(1);
  });

  it("falls back to the worktrees' pull requests for a checkout on another machine", async () => {
    const { source, ran } = setup({ hostId: "host_far" });
    expect(await source.read("thr_a", "bb:prs?author=@me")).toMatchObject({ ok: true, value: { scope: "worktrees", prs: [{ number: 3, mergeability: "mergeable" }], note: expect.stringMatching(/another machine.*author and label aren't applied/) } });
    expect(ran).toHaveLength(0);
  });
});

describe("bb:since", () => {
  type Value = { since: number; basis: string; items: { kind: string; title: string; detail: string | null }[]; notes: string[] };
  const read = async (s: ReturnType<typeof setup>, spec = "bb:since") => {
    const r = await s.source.read("thr_a", spec);
    if (!r.ok) throw new Error(r.error);
    return r.value as Value;
  };

  it("tells what happened since the person last looked", async () => {
    const s = setup({ gh: () => ({ ok: true, stdout: JSON.stringify([{ number: 8, title: "Merged one", state: "MERGED", mergedAt: new Date(ago(30)).toISOString(), author: { login: "sam" }, url: "https://github.com/a/b/pull/8", headRefName: "other" }, { number: 7, title: "Before", state: "MERGED", mergedAt: new Date(ago(3000)).toISOString() }]) }) });
    s.fake.override("threads.promptHistory", (async () => [{ createdAt: ago(1) }, { createdAt: ago(200) }]) as never);
    s.fake.override(
      "threads.list",
      listOf([
        row("thr_a", { lastReadAt: ago(0) }),
        row("done", { statusChangedAt: ago(40) }),
        row("seen", { statusChangedAt: ago(40), lastReadAt: ago(2) }),
        row("before", { statusChangedAt: ago(400) }),
        row("broken", { statusChangedAt: ago(50), runtime: { displayStatus: "error" } }),
        row("busy", { statusChangedAt: ago(300), runtime: { displayStatus: "active" } }),
        row("asks", { hasPendingInteraction: true, updatedAt: ago(20) }),
        row("grandchild", { parentThreadId: "done", statusChangedAt: ago(10) }),
        row("child", { parentThreadId: "thr_a", statusChangedAt: ago(10) }),
        row("elsewhere", { projectId: "prj_2", statusChangedAt: ago(10) }),
        row("hid", { visibility: "hidden", statusChangedAt: ago(10) }),
      ]) as never,
    );
    s.fake.override("threads.interactionsList", (async () => [{ status: "pending", createdAt: ago(20), payload: { kind: "user_question", questions: [{ prompt: "Which region?" }] } }]) as never);
    const v = await read(s);
    expect(v.since).toBe(ago(200));
    expect(v.basis).toBe("last-visit");
    const of = (kind: string) => v.items.filter((i) => i.kind === kind).map((i) => i.title);
    expect(of("waiting")).toEqual(["Which region?"]);
    expect(of("failed")).toEqual(["broken"]);
    expect(of("finished")).toEqual(["child", "done"]);
    expect(of("running")).toEqual(["busy"]);
    expect(of("landed")).toEqual(["Keep the cart", "Merged one"]);
    expect(v.notes).toEqual([]);
    // Asked for a time, a thread opened since still counts.
    const given = await read(s, "bb:since?since=3h");
    expect(given.basis).toBe("given");
    expect(given.items.map((i) => i.title)).toContain("seen");
  });

  it("goes back a day when nothing says when the person looked, ignoring a new thread's read mark", async () => {
    const s = setup();
    s.fake.override("threads.list", listOf([row("fresh", { createdAt: ago(200), lastReadAt: ago(200), statusChangedAt: ago(200) })]) as never);
    const v = await read(s);
    expect(v.basis).toBe("day");
    expect(v.since).toBe(ago(24 * 60));
  });

  it("notes a missing gh and goes on, quietly when there is no GitHub at all", async () => {
    const s = setup({ gh: () => ({ ok: false, reason: "missing", stderr: "" }) });
    s.fake.override("threads.list", listOf([]) as never);
    expect((await read(s)).notes[0]).toMatch(/^Merged pull requests are missing\. The GitHub CLI/);
    const quiet = setup({ gh: () => ({ ok: false, reason: "failed", stderr: "no git remotes found" }) });
    quiet.fake.override("threads.list", listOf([]) as never);
    expect((await read(quiet)).notes).toEqual([]);
  });

  it("doesn't wait for a slow GitHub", async () => {
    const s = setup({ slow: true, ghWaitMs: 10 });
    s.fake.override("threads.list", listOf([]) as never);
    expect((await read(s)).notes[0]).toMatch(/slow to answer/);
  });

  it("refuses a time it can't read", async () => {
    const r = await setup().source.read("thr_a", "bb:since?since=whenever");
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/not a time/) });
  });
});

describe("bb:waiting?scope=all", () => {
  it("lists what waits in every project, oldest first, and asks only the threads that wait", async () => {
    const { fake, source } = setup();
    fake.override("threads.list", listOf([row("thr_a", { hasPendingInteraction: true }), row("thr_far", { projectId: "prj_2", hasPendingInteraction: true, title: "Far" }), row("thr_mute", { hasPendingInteraction: true, updatedAt: ago(3) }), row("quiet"), row("gone", { hasPendingInteraction: true, archivedAt: 1 })]) as never);
    fake.override("projects.list", (async () => [{ id: "prj_1", name: "Shop" }, { id: "prj_2", name: "Docs" }]) as never);
    const asked: string[] = [];
    fake.override("threads.interactionsList", (async (a: { threadId: string }) => {
      asked.push(a.threadId);
      if (a.threadId === "thr_mute") throw new Error("no");
      return [{ status: "pending", createdAt: a.threadId === "thr_far" ? ago(90) : ago(10), payload: { kind: "user_question", questions: [{ prompt: `Q ${a.threadId}` }] } }];
    }) as never);
    const r = (await source.read("thr_a", "bb:waiting?scope=all")) as { ok: true; value: Row[] };
    expect(r.value.map((w) => [w.threadId, w.project, w.title, w.own])).toEqual([
      ["thr_far", "Docs", "Q thr_far", false],
      ["thr_a", "Shop", "Q thr_a", true],
      ["thr_mute", "Shop", null, false],
    ]);
    expect(asked.sort()).toEqual(["thr_a", "thr_far", "thr_mute"]);
  });

  it("keeps the default to this thread and what it started", async () => {
    const { fake, source } = setup();
    fake.override("threads.list", listOf([row("thr_far", { projectId: "prj_2", hasPendingInteraction: true })]) as never);
    expect(await source.read("thr_a", "bb:waiting")).toEqual({ ok: true, value: [] });
    expect(await source.read("thr_a", "bb:waiting?scope=everyone")).toMatchObject({ ok: false });
  });
});
