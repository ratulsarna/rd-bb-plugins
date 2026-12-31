import { describe, expect, it } from "vitest";
import { createProjectSource } from "../project-source";
import { fakeBb } from "./server-fake";

const workspace = {
  workingTree: { fileCount: 1, files: [{ path: "a.ts" }], hasUncommittedChanges: true },
  checkout: { kind: "branch", branchName: "feature", headSha: "abc" },
  branch: { currentBranch: "feature", defaultBranch: "main" },
  mergeBase: { fileCount: 1, files: [{ path: "a.ts" }], mergeBaseBranch: "origin/main", aheadCount: 1, behindCount: 0, commits: [{ sha: "abc123", shortSha: "abc", subject: "Fix", authorName: "A", authoredAt: 1 }] },
};

function setup() {
  const fake = fakeBb();
  let clock = 0;
  fake.threads.set("thr_a", { id: "thr_a", projectId: "prj_1", environment: { id: "env_1", path: "/ws", hostId: "h" } });
  fake.override("plugins.callRpc", async (args: { method: string; input: { keys?: string[] } }) => {
    if (args.method === "status") return Object.fromEntries((args.input.keys ?? []).map((k) => [k, { outcome: "available", workspace }]));
    if (args.method === "patches") return Object.fromEntries((args.input.keys ?? []).map((k) => [k, { outcome: "available", patch: { path: "a.ts", patch: "@@", truncated: false } }]));
    if (args.method === "pullRequests") return {};
    return {};
  });
  const project = createProjectSource(fake.bb, { now: () => clock });
  return { fake, project, tick: (ms: number) => (clock += ms) };
}

const rpcCalls = (calls: { method: string; args: unknown }[], method: string) => calls.filter((c) => c.method === "plugins.callRpc" && (c.args as { method: string }).method === method).length;

describe("project source cache", () => {
  it("reads git status and the thread once for a burst of diff clicks", async () => {
    const { fake, project } = setup();
    await Promise.all([1, 2, 3, 4].map(() => project.patch("thr_a", { kind: "branch" }, "a.ts", "rev")));
    await project.commits("thr_a");
    expect(rpcCalls(fake.calls, "status")).toBe(1);
    expect(fake.calls.filter((c) => c.method === "threads.get").length).toBe(1);
    expect(rpcCalls(fake.calls, "patches")).toBe(4);
  });

  it("reads again once the short cache runs out", async () => {
    const { fake, project, tick } = setup();
    await project.commits("thr_a");
    tick(5000);
    await project.commits("thr_a");
    expect(rpcCalls(fake.calls, "status")).toBe(2);
  });

  it("never keeps a failed thread lookup", async () => {
    const { fake, project } = setup();
    expect(await project.commits("thr_new")).toMatchObject({ ok: false, reason: "no-thread" });
    fake.threads.set("thr_new", { id: "thr_new", projectId: "prj_1", environment: { id: "env_1", path: "/ws", hostId: "h" } });
    expect(await project.commits("thr_new")).toMatchObject({ ok: true, branch: "feature" });
  });

  it("skips the checkout when asked for a pull request without its branch", async () => {
    const { fake, project } = setup();
    await project.pullRequest("thr_a", { branch: false });
    expect(rpcCalls(fake.calls, "status")).toBe(0);
    await project.pullRequest("thr_a");
    expect(rpcCalls(fake.calls, "status")).toBe(1);
  });
});
