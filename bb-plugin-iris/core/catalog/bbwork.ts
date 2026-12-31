// Components drawn by chunks/bbwork.tsx.
import { type ComponentSpec, component, p } from "./spec";

export const BBWORK: readonly ComponentSpec[] = [
  component({
    name: "PullRequests",
    group: "Project",
    summary: "Several pull requests, live from GitHub through the gh CLI: what blocks each in a phrase, checks with the failing names a tap away; what needs somebody first, merged last.",
    props: {
      state: p.oneOf(["open", "all", "merged", "closed"], "Which ones", { def: "open" }),
      author: p.str('A login, or "@me" for the person\'s own'),
      label: p.str("Only with this label"),
      limit: p.num("At most 50", { def: 20 }),
      items: p.any("Instead of live: a loaded `gh pr list --json number,title,url,state,isDraft,author,reviewDecision,mergeable,mergeStateStatus,statusCheckRollup,updatedAt`, or [{number, title, url, author?, state?, checks?: {passed, failed, pending, failing: [name]}, review?, conflicts?, blocked?, updatedAt?}]"),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Pull requests" icon="git-pull-request">
<PullRequests state="all" />
</Card>`,
    aliases: ["PRs", "PullRequestList", "OpenPullRequests", "PRQueue"],
    heavy: true,
  }),
  component({
    name: "CatchUp",
    group: "Project",
    summary: "What happened in this project since the person last looked, live: waiting on them, failed, landed, decided, finished, still running, a few lines each.",
    props: {
      since: p.any('"last-visit" (before their latest hour away), or a time: "21:40", "2h", ISO', { def: "last-visit" }),
      items: p.list("What bb can't know, such as decisions; joined with the live part", "{kind: waiting|failed|landed|decided|finished|running, title, detail?, at?, href?, thread?}[]"),
      live: p.bool("false draws only items", { def: true }),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="While you were away" icon="history">
<CatchUp items={[{ kind: "decided", title: "New checkout ships behind a flag", detail: "Turned on one region at a time, so a problem stays small" }]} />
</Card>`,
    aliases: ["SinceYouLeft", "WhatHappened", "Recap", "WhileYouWereAway"],
    heavy: true,
  }),
  component({
    name: "Inbox",
    group: "Project",
    summary: "Everything that waits on the person in every thread and project, live, oldest first: what it asks, where, for how long; a tap opens the thread. It never answers.",
    props: {
      items: p.list("Instead of live", "{kind: question|approval|plan|picker, title, threadId?, threadTitle?, project?, since?}[]"),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Waiting on you" icon="inbox">
<Inbox />
</Card>`,
    aliases: ["WaitingOnYou", "NeedsYou", "PendingQuestions", "ApprovalInbox"],
    heavy: true,
  }),
  component({
    name: "Automations",
    group: "Project",
    summary: "Scheduled jobs: schedule in plain words, next run counting down, last result and a strip of recent runs with durations.",
    props: {
      items: p.any("[{name, schedule: cron or text, tz?, enabled?, nextRun?, lastRun?, lastStatus?, runs?: [{status, at?, duration?, error?, url?, thread?}] oldest first}], crontab text, or a loaded `bb automation list --json`, Kubernetes CronJob list or crons config"),
      file: p.str("Or a JSON file you rewrite; read live"),
      tz: p.str("Zone of schedules that name none", { def: "UTC" }),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Scheduled jobs" icon="calendar-clock">
<Automations items={[
  { name: "Sync orders", schedule: "*/15 * * * *", runs: [
    { status: "passed", duration: "38s" }, { status: "passed", duration: "41s" }, { status: "passed", duration: "36s" }, { status: "skipped" }, { status: "passed", duration: "52s" }, { status: "passed", duration: "40s" }, { status: "passed", duration: "44s" }, { status: "passed", duration: "39s" } ] },
  { name: "Nightly end-to-end tests", schedule: "30 2 * * *", runs: [
    { status: "passed", duration: "11m 20s" }, { status: "passed", duration: "11m 48s" }, { status: "failed", duration: "4m 02s", error: "Checkout: the pay button never became active" }, { status: "passed", duration: "12m 05s" }, { status: "failed", duration: "3m 51s", error: "Checkout: the pay button never became active" } ] },
  { name: "Weekly sales report", schedule: "0 8 * * 1", runs: [{ status: "passed", duration: "1m 12s" }, { status: "passed", duration: "1m 30s" }, { status: "passed", duration: "1m 26s" }] },
  { name: "Clean up preview sites", schedule: "0 5 * * *", enabled: false },
]} />
</Card>`,
    aliases: ["ScheduledJobs", "CronJobs", "RecurringJobs", "AutomationList"],
    heavy: true,
  }),
];
