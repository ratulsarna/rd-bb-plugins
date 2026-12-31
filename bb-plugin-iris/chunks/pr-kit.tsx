// How a pull request's states look, shared by PullRequest and Environments (chunk "live") and
// PullRequests (chunk "bbwork").
import { useEnv } from "@iris/ui";
import type { ChecksState, PullRequestInfo } from "../core/project";
import { checksText } from "../core/pullrequests";
import type { Tone } from "../ui/palette";

interface Look {
  label: string;
  tone: Tone;
  icon: string;
}

export const PR_STATE: Record<PullRequestInfo["state"], Look> = {
  open: { label: "Open", tone: "good", icon: "git-pull-request" },
  draft: { label: "Draft", tone: "neutral", icon: "git-pull-request-draft" },
  merged: { label: "Merged", tone: "info", icon: "git-merge" },
  closed: { label: "Closed", tone: "bad", icon: "git-pull-request-closed" },
};

export const CHECKS: Record<ChecksState, Look> = {
  passing: { label: "Checks passing", tone: "good", icon: "circle-check" },
  failing: { label: "Checks failing", tone: "bad", icon: "circle-x" },
  pending: { label: "Checks running", tone: "warn", icon: "circle-dashed" },
  no_checks: { label: "No checks", tone: "neutral", icon: "circle-minus" },
  unknown: { label: "Checks unknown", tone: "neutral", icon: "circle-minus" },
};

export const REVIEW: Record<PullRequestInfo["review"]["state"], Look> = {
  approved: { label: "Approved", tone: "good", icon: "circle-check" },
  changes_requested: { label: "Changes requested", tone: "bad", icon: "circle-x" },
  review_required: { label: "Review required", tone: "warn", icon: "circle-dashed" },
  review_requested: { label: "Review requested", tone: "warn", icon: "circle-dashed" },
  none: { label: "No review needed", tone: "neutral", icon: "circle-minus" },
};

export const MERGE: Record<PullRequestInfo["mergeability"], Look> = {
  mergeable: { label: "No conflicts", tone: "good", icon: "circle-check" },
  conflicts: { label: "Has conflicts", tone: "bad", icon: "circle-x" },
  blocked: { label: "Blocked", tone: "warn", icon: "circle-minus" },
  draft: { label: "Draft", tone: "neutral", icon: "circle-minus" },
  unknown: { label: "Mergeability unknown", tone: "neutral", icon: "circle-minus" },
};

/** Counts in words with a thin bar. */
export function CheckBar({ checks }: { checks: { total: number; passed: number; failed: number; pending: number } }) {
  const t = useEnv().palette.tone;
  const total = checks.total || 1;
  return (
    <span className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
      <span className="text-right [text-wrap:balance]">{checksText(checks)}</span>
      {/* On a phone the counts say it; the bar gives them its room. */}
      <span className="flex h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted @max-lg/iris:hidden">
        <span className="iris-bar h-full" style={{ width: `${(checks.passed / total) * 100}%`, background: t.good }} />
        <span className="iris-bar h-full" style={{ width: `${(checks.failed / total) * 100}%`, background: t.bad }} />
        <span className="iris-bar h-full" style={{ width: `${(checks.pending / total) * 100}%`, background: t.warn }} />
      </span>
    </span>
  );
}
