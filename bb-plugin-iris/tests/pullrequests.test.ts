import { describe, expect, it } from "vitest";
import { MAX_PRS, checksText, prRollup, prRows, prVerdict, readChecks, readPullRequest, readPullRequests } from "../core/pullrequests";

const now = Date.UTC(2026, 4, 14, 12);
const read = (o: Record<string, unknown>) => readPullRequest({ number: 1, title: "A change", ...o }, now)!;
const phrase = (o: Record<string, unknown>) => prVerdict(read(o)).phrase;

/** As gh pr list --json prints it. */
const GH = {
  number: 412, title: "Keep the cart after sign-in", url: "https://github.com/acme/shop/pull/412", state: "OPEN", isDraft: false,
  author: { id: "x", is_bot: false, login: "rowan", name: "Rowan" }, baseRefName: "main", headRefName: "cart-merge",
  createdAt: "2026-05-13T12:00:00Z", updatedAt: "2026-05-14T11:00:00Z", mergedAt: null, closedAt: null, labels: [{ name: "checkout", color: "fff" }],
  reviewDecision: "REVIEW_REQUIRED", mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", autoMergeRequest: null,
  statusCheckRollup: [
    { __typename: "CheckRun", name: "unit", workflowName: "CI", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://ci.example.com/1", startedAt: "2026-05-14T10:00:00Z" },
    { __typename: "CheckRun", name: "e2e", workflowName: "CI", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://ci.example.com/2", startedAt: "2026-05-14T10:00:00Z" },
    { __typename: "CheckRun", name: "lint", workflowName: "CI", status: "IN_PROGRESS", conclusion: "", startedAt: "2026-05-14T10:00:00Z" },
    { __typename: "StatusContext", context: "preview", state: "SUCCESS", targetUrl: "https://preview.example.com" },
    { __typename: "CheckRun", name: "docs", workflowName: "CI", status: "COMPLETED", conclusion: "SKIPPED" },
  ],
};

describe("reading pull requests", () => {
  it("reads gh pr list rows", () => {
    const { items, problems } = readPullRequests([GH], now);
    expect(problems).toEqual([]);
    expect(items[0]).toMatchObject({ number: 412, author: "rowan", state: "open", base: "main", head: "cart-merge", labels: ["checkout"], review: "review_required", mergeability: "blocked" });
    expect(items[0].checks).toMatchObject({ state: "failing", total: 5, passed: 2, failed: 1, pending: 1, failing: [{ name: "e2e", url: "https://ci.example.com/2" }], running: ["lint"] });
  });

  it("reads its own output again without a change", () => {
    const once = readPullRequest(GH, now)!;
    expect(readPullRequest(JSON.parse(JSON.stringify(once)), now)).toEqual(once);
    const merged = readPullRequest({ ...GH, state: "MERGED", mergedAt: "2026-05-14T11:30:00Z" }, now)!;
    expect(readPullRequest(JSON.parse(JSON.stringify(merged)), now)).toEqual(merged);
  });

  it("counts only the latest run of a check", () => {
    const run = (conclusion: string, startedAt: string) => ({ name: "unit", workflowName: "CI", status: "COMPLETED", conclusion, startedAt });
    expect(readChecks([run("SUCCESS", "2026-05-14T11:00:00Z"), run("FAILURE", "2026-05-14T10:00:00Z")])).toMatchObject({ state: "passing", total: 1, failed: 0 });
    expect(readChecks([run("FAILURE", "2026-05-14T10:00:00Z"), run("SUCCESS", "2026-05-14T11:00:00Z")])).toMatchObject({ state: "passing", total: 1 });
  });

  it("reads checks as counts, words and text", () => {
    expect(readChecks({ passed: 4, failed: ["unit", { name: "e2e", url: "https://ci.example.com" }] })).toMatchObject({ state: "failing", failed: 2, total: 6, failing: [{ name: "unit", url: null }, { name: "e2e", url: "https://ci.example.com" }] });
    expect(readChecks("4 passed, 1 running")).toMatchObject({ state: "pending", passed: 4, pending: 1, total: 5 });
    expect(readChecks("green").state).toBe("passing");
    expect(readChecks(undefined).state).toBe("unknown");
    expect(readChecks([]).state).toBe("no_checks");
  });

  it("reads GitHub's REST rows and wrapped lists", () => {
    const rest = { number: 7, title: "x", html_url: "https://github.com/a/b/pull/7", state: "closed", merged_at: "2026-05-01T00:00:00Z", user: { login: "sam" }, base: { ref: "main" }, head: { ref: "topic" }, draft: false };
    expect(readPullRequests({ items: [rest] }, now).items[0]).toMatchObject({ state: "merged", author: "sam", base: "main", head: "topic", url: "https://github.com/a/b/pull/7" });
    expect(readPullRequests(JSON.stringify([GH]), now).items).toHaveLength(1);
    expect(readPullRequests({ prs: [GH], more: true, note: "From worktrees" }, now)).toMatchObject({ more: true, note: "From worktrees" });
  });

  it("drops links that aren't https", () => {
    expect(read({ url: "javascript:alert(1)" }).url).toBeNull();
    expect(readChecks([{ name: "x", conclusion: "failure", detailsUrl: "file:///etc/passwd" }]).failing[0].url).toBeNull();
  });

  it("says what is wrong", () => {
    expect(readPullRequests("not json", now).problems[0]).toMatch(/gh pr list --json/);
    expect(readPullRequests(5, now).problems[0]).toMatch(/list of pull requests/);
    expect(readPullRequests([{}, null, GH], now).problems[0]).toBe("2 rows have neither a number nor a title");
    expect(readPullRequests(undefined, now)).toMatchObject({ items: [], problems: [] });
    expect(readPullRequests(Array.from({ length: MAX_PRS + 5 }, (_, k) => ({ number: k + 1 })), now).problems[0]).toBe("showing the first 1,000 of 1,005 pull requests");
  });
});

describe("what blocks a pull request", () => {
  it("says it in one phrase", () => {
    expect(phrase({ checks: { passed: 3, failed: 2 } })).toBe("2 checks failing");
    expect(phrase({ checks: "passing", review: "required" })).toBe("Waiting for review");
    expect(phrase({ checks: { passed: 1, pending: 2 }, review: "required" })).toBe("2 checks running, waiting for review");
    expect(phrase({ mergeable: "CONFLICTING", base: "main", checks: { failed: 1 } })).toBe("Conflicts with main, 1 check failing");
    expect(phrase({ review: "changes_requested" })).toBe("Changes requested");
    expect(phrase({ mergeStateStatus: "BEHIND", base: "main", checks: "passing" })).toBe("Behind main, needs an update");
    expect(phrase({ mergeStateStatus: "CLEAN", checks: "passing" })).toBe("Ready to merge");
    expect(phrase({ isDraft: true, checks: { failed: 1 } })).toBe("Draft, 1 check failing");
    expect(phrase({ blocked: "Needs a database migration first" })).toBe("Needs a database migration first");
    expect(phrase({ state: "MERGED" })).toBe("Merged");
    expect(phrase({ state: "CLOSED" })).toBe("Closed without merging");
  });

  it("never claims ready without grounds", () => {
    expect(prVerdict(read({ checks: "passing" })).group).toBe("waiting");
    expect(prVerdict(read({ review: "approved" })).phrase).toBe("Approved");
    expect(prVerdict(read({ mergeable: "UNKNOWN", checks: "passing" })).phrase).toBe("GitHub is still checking for conflicts");
    expect(prVerdict(read({ mergeable: "MERGEABLE" })).group).toBe("waiting");
    expect(prVerdict(read({ review: "approved", checks: "passing" })).group).toBe("ready");
  });

  it("puts what needs somebody first and merged last", () => {
    const rows = prRows([read({ number: 1, state: "merged" }), read({ number: 2, isDraft: true }), read({ number: 3, review: "required" }), read({ number: 4, mergeStateStatus: "CLEAN", checks: "passing" }), read({ number: 5, checks: "failing" }), read({ number: 6, state: "closed" })]);
    expect(rows.map((r) => r.pr.number)).toEqual([5, 4, 3, 2, 1, 6]);
    expect(prRollup(rows)).toBe("1 needs attention, 1 ready to merge, 1 waiting, 1 draft, 1 merged, 1 closed");
    expect(checksText({ total: 7, passed: 4, failed: 1, pending: 1 })).toBe("4 passed, 1 failed, 1 running, 1 other");
  });
});

it("doesn't call a pull request ready on GitHub's MERGEABLE alone", () => {
  const pr = { number: 1, title: "A", state: "OPEN", mergeable: "MERGEABLE", statusCheckRollup: [{ __typename: "CheckRun", name: "unit", status: "COMPLETED", conclusion: "SUCCESS" }] };
  const verdict = (o: object) => prVerdict(readPullRequest({ ...pr, ...o }, Date.now())!);
  expect(verdict({}).group).toBe("waiting");
  expect(verdict({ mergeStateStatus: "BLOCKED" }).phrase).toBe("Blocked by a branch rule");
  expect(verdict({ mergeStateStatus: "CLEAN" }).group).toBe("ready");
});
