// Pull requests through the GitHub CLI, for bb:prs and bb:since. One fixed, read-only command
// (gh pr list) runs without a shell in the checkout the card's thread works in, with the person's
// own gh sign-in. A card picks only the state, author, label and count, each checked here.

import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export type GhRun = { ok: true; stdout: string } | { ok: false; reason: "missing" | "timeout" | "failed"; stderr: string };
export type GhRunner = (args: string[], cwd: string) => Promise<GhRun>;

export const GH_TIMEOUT_MS = 20_000;
const MAX_OUTPUT = 32 * 1024 * 1024;
/** Fields gh pr list --json prints. reviewRequests is left out: it can need a sign-in scope most people lack. */
export const GH_FIELDS = "number,title,url,state,isDraft,author,baseRefName,headRefName,createdAt,updatedAt,mergedAt,closedAt,labels,statusCheckRollup,reviewDecision,mergeable,mergeStateStatus,autoMergeRequest";

/** An app started from the Dock has a short PATH, so the usual places a person installs gh are added. */
function searchPath(): string {
  const home = homedir();
  const extra = [path.join(home, ".local/bin"), path.join(home, ".local/share/mise/shims"), path.join(home, ".asdf/shims"), "/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", "/usr/bin", "/bin"];
  return [...new Set([...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean), ...extra])].join(path.delimiter);
}

export function ghEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  // bb's own variables aren't gh's business, and GH_REPO would point it at another repository.
  for (const [k, v] of Object.entries(env)) if (!k.startsWith("BB_") && k !== "GH_REPO") out[k] = v;
  return { ...out, PATH: searchPath(), GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_PAGER: "cat", NO_COLOR: "1", GIT_TERMINAL_PROMPT: "0" };
}

export const runGh: GhRunner = (args, cwd) =>
  new Promise((resolve) => {
    execFile("gh", args, { cwd, env: ghEnv(process.env), timeout: GH_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true }, (error, stdout, stderr) => {
      if (!error) return resolve({ ok: true, stdout });
      const e = error as NodeJS.ErrnoException & { killed?: boolean };
      resolve({ ok: false, reason: e.code === "ENOENT" ? "missing" : e.killed ? "timeout" : "failed", stderr: String(stderr || error.message) });
    });
  });

export type PrQuery = { state: "open" | "all" | "merged" | "closed"; author: string | null; labels: string[]; limit: number; /** Most recently updated first; Iris's own reads only, never a card's option. */ recent?: boolean };

export const DEFAULT_PRS = 20;
export const MAX_LISTED_PRS = 50;

/** bb:prs' options, or what is wrong with them. */
export function readPrQuery(q: Record<string, string>): { ok: true; query: PrQuery } | { ok: false; error: string } {
  const unknown = Object.keys(q).find((k) => !["state", "author", "limit", "label"].includes(k));
  if (unknown) return { ok: false, error: `"${unknown}" isn't an option of bb:prs; it takes state, author, label and limit` };
  const state = (q.state ?? "open").trim().toLowerCase();
  if (state !== "open" && state !== "all" && state !== "merged" && state !== "closed") return { ok: false, error: `state "${state}" isn't open, all, merged or closed` };
  const author = q.author?.trim() || null;
  if (author && !/^(@me|(app\/)?[a-z\d](?:[a-z\d-]{0,38})(\[bot\])?)$/i.test(author)) return { ok: false, error: `author "${author}" isn't a GitHub login; use @me for your own` };
  const labels = (q.label ?? "").split(",").map((l) => l.trim()).filter(Boolean);
  if (labels.some((l) => /[\u0000-\u001f\u007f]/.test(l))) return { ok: false, error: "label has a character GitHub labels can't have" };
  const n = q.limit === undefined ? DEFAULT_PRS : Number(q.limit);
  if (!Number.isFinite(n) || n < 1) return { ok: false, error: `limit "${q.limit}" isn't a number from 1 to ${MAX_LISTED_PRS}` };
  return { ok: true, query: { state, author, labels, limit: Math.min(MAX_LISTED_PRS, Math.floor(n)) } };
}

/** One more than asked for, to know whether there are more. */
export function ghListArgs(q: PrQuery): string[] {
  return ["pr", "list", `--state=${q.state}`, `--limit=${q.limit + 1}`, ...(q.author ? [`--author=${q.author}`] : []), ...q.labels.map((l) => `--label=${l}`), ...(q.recent ? ["--search=sort:updated-desc"] : []), `--json=${GH_FIELDS}`];
}

export type GhProblem = "missing" | "signed-out" | "no-repo" | "other";

/** Why gh didn't answer, in words the person can act on. */
export function ghProblem(run: Extract<GhRun, { ok: false }>): { kind: GhProblem; error: string } {
  if (run.reason === "missing") return { kind: "missing", error: "The GitHub CLI (gh) isn't installed on the machine bb runs on. Install it and run gh auth login to list pull requests" };
  if (run.reason === "timeout") return { kind: "other", error: `GitHub took longer than ${GH_TIMEOUT_MS / 1000} s to answer` };
  const text = run.stderr.trim();
  if (/gh auth login|not logged in|authentication required|HTTP 401|bad credentials|GH_TOKEN/i.test(text)) return { kind: "signed-out", error: "The GitHub CLI isn't signed in on the machine bb runs on. Run gh auth login there" };
  if (/not a git repository/i.test(text)) return { kind: "no-repo", error: "This thread's folder isn't a git checkout, so it has no pull requests" };
  if (/no git remotes|none of the git remotes|no default remote|unable to determine (base )?repo/i.test(text)) return { kind: "no-repo", error: "This checkout has no GitHub remote, so it has no pull requests" };
  if (/could not resolve to a repository|HTTP 404/i.test(text)) return { kind: "other", error: "GitHub doesn't show this repository to the signed-in account" };
  if (/rate limit/i.test(text)) return { kind: "other", error: "GitHub's rate limit is used up for now" };
  if (/could not resolve host|error connecting|network|connection (refused|reset)|i\/o timeout/i.test(text)) return { kind: "other", error: "GitHub can't be reached from the machine bb runs on" };
  return { kind: "other", error: `gh couldn't list the pull requests: ${(text.split("\n")[0] || "no reason given").slice(0, 200)}` };
}

export async function isFolder(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}
