// Components drawn by chunks/bbsystem.tsx.
import { component, p } from "./spec";
import type { ComponentSpec } from "./spec";

export const BBSYSTEM: readonly ComponentSpec[] = [
  component({
    name: "UsageLimits",
    group: "Tracking",
    summary: "Plan usage windows per provider, live from bb: percent used, time to the reset, and whether the pace lasts. Plan windows, not spend (Budget).",
    props: {
      items: p.list("Instead of bb's own", "{provider, plan?, label, usedPercent, resetsAt, window?: \"5h\"}[]"),
      provider: p.str("Only this provider"),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Plan usage" icon="gauge">
<UsageLimits />
</Card>`,
    aliases: ["PlanUsage", "UsageWindows", "RateLimits"],
    heavy: true,
  }),
  component({
    name: "Machines",
    group: "Project",
    summary: "bb's machines, live: connected or last seen, threads running, and load, memory and disk where given.",
    props: {
      items: p.list("Figures laid over bb's machines, matched by name or id; a load() works", "{name, cpu?, memory?: {used, total}, disk?: {used, total}, threadLimit?, note?}[]"),
      live: p.bool("false: only items, each with its status", { def: true }),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Machines" icon="server">
<Machines items={[
  { name: "Studio Mac", threadLimit: 6, cpu: 41, memory: { used: "38 GB", total: "64 GB" }, disk: { used: "1.4 TB", total: "2 TB" } },
  { name: "Build server", threadLimit: 8, cpu: 87, memory: { used: "71 GB", total: "128 GB" }, disk: { used: "920 GB", total: "1 TB" } },
]} />
</Card>`,
    aliases: ["Hosts", "MachineList", "MachineStatus"],
    heavy: true,
  }),
  component({
    name: "ThreadTimeline",
    group: "Project",
    summary: "A lane per thread over time: working, waiting on the person, idle, failed; with busy time and the longest wait. Live for this thread's subthreads.",
    props: {
      items: p.list("Instead of the subthreads", '{name, id?, spans: {from, to?, state: "working"|"waiting"|"idle"|"failed"}[]}[]'),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="How the work ran" icon="chart-gantt">
<ThreadTimeline />
</Card>`,
    aliases: ["ThreadLanes", "SubthreadTimeline", "ThreadHistory"],
    heavy: true,
  }),
  component({
    name: "Command",
    group: "Terminal",
    summary: "A command the person can run with a click: they see it in full, confirm the folder and machine, and watch its output. Never runs by itself.",
    props: {
      command: p.str("Or write it between the tags. Written out in full: one built from data only copies"),
      what: p.str("What it does, in a sentence"),
      risk: p.str('A word or two when it can do harm, e.g. "Deletes data"'),
      title: p.str("Caption"),
    },
    children: "raw",
    childrenDoc: "The command, in plain characters. It runs in the thread's folder",
    example: `<Card title="One step left" icon="square-terminal">
<Command what="Applies the two pending migrations to the local database." risk="Changes data">npm run db:migrate -- --env local</Command>
</Card>`,
    aliases: ["RunCommand", "ShellCommand", "TerminalCommand"],
    heavy: true,
  }),
  component({
    name: "ActionLog",
    group: "Evidence",
    summary: "What you changed outside the repo (deleted, installed, moved, restarted, configured): size, when, and how to undo each, or that it can't be.",
    props: {
      items: p.list("undo: a command, or false when it can't be undone", '{kind: "deleted"|"installed"|"moved"|"restarted"|"configured", what, where?, size?, at?, undo: string|false, undoNote?, note?}[]', { required: true }),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Cleanup on Studio Mac" icon="list-checks">
<ActionLog items={[
  { kind: "deleted", what: "Old build products", where: "~/Library/Developer/DerivedData", size: "18.4 GB", at: "2026-12-04T10:12", undo: false, undoNote: "The next build makes them again." },
  { kind: "deleted", what: "node_modules of an old checkout", where: "~/code/storefront", size: "1.2 GB", at: "2026-12-04T10:14", undo: "cd ~/code/storefront && npm ci" },
  { kind: "moved", what: "Screen recordings", where: "~/Desktop", to: "~/Movies/Archive", size: "6.7 GB", at: "2026-12-04T10:20", undo: "mv ~/Movies/Archive/*.mov ~/Desktop/" },
  { kind: "installed", what: "ripgrep 14.1", at: "2026-12-04T10:26", undo: "brew uninstall ripgrep" },
  { kind: "configured", what: "Git default branch set to main", where: "~/.gitconfig", at: "2026-12-04T10:27", undo: "git config --global --unset init.defaultBranch" },
]} />
</Card>`,
    aliases: ["ActionsTaken", "SystemChanges", "CleanupLog"],
    heavy: true,
  }),
];
