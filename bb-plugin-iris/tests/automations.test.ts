import { describe, expect, it } from "vitest";
import { automationsRollup, durationText, readAutomations, runsText } from "../core/automations";

const now = Date.UTC(2026, 4, 14, 12);
const MIN = 60_000;
const one = (v: unknown, tz?: string) => readAutomations([v], { now, tz }).items[0];

describe("Automations", () => {
  it("reads bb automation list --json", () => {
    const { items, problems } = readAutomations(
      [
        { id: "aut_1", projectId: "prj_1", name: "Nightly checks", enabled: true, trigger: { triggerType: "schedule", cron: "0 3 * * *", timezone: "Europe/Paris" }, execution: { mode: "agent" }, nextRunAt: now + 13 * 3_600_000, lastRunAt: now - 11 * 3_600_000, runCount: 4, lastRunStatus: "failed", lastRunThreadId: "thr_night1", lastError: "The build stopped" },
        { id: "aut_2", projectId: "prj_1", name: "Remind me", enabled: true, trigger: { triggerType: "once", runAt: now + 5 * MIN }, nextRunAt: now + 5 * MIN, lastRunAt: null, lastRunStatus: null },
        { id: "aut_3", projectId: "prj_1", name: "Broken", problem: "bad row" },
      ],
      { now },
    );
    expect(items.map((i) => i.name)).toEqual(["Remind me", "Nightly checks", "Broken"]);
    expect(items[1]).toMatchObject({ schedule: "Every day at 3:00 AM", zone: "Europe/Paris", overdue: false, last: { status: "failed", note: "The build stopped", threadId: "thr_night1" } });
    expect(items[0].schedule).toMatch(/^Once, /);
    expect(problems).toEqual(["Broken: bb can't read this automation's stored data"]);
  });

  it("joins runs to a job and reads their durations", () => {
    const a = one({ name: "Sync", schedule: "*/15 * * * *", runs: { runs: [{ status: "failed", startedAt: now - 5 * MIN, finishedAt: now - 4 * MIN, error: "timeout" }, { status: "succeeded", startedAt: now - 20 * MIN, finishedAt: now - 19 * MIN }, { status: "skipped", scheduledFor: now - 35 * MIN, skipReason: "still running" }] } });
    expect(a.runs.map((r) => r.status)).toEqual(["skipped", "passed", "failed"]);
    expect(a.last).toMatchObject({ status: "failed", durationMs: MIN, note: "timeout" });
    expect(a.next).toBe(now + 15 * MIN);
    expect(runsText(a.runs)).toBe("3 recent runs, 1 failed, 1 skipped, usually 1 min");
  });

  it("works out the next run from the schedule, in its zone", () => {
    expect(one({ name: "a", cron: "0 13 * * *" }).next).toBe(now + 3_600_000);
    expect(one({ name: "a", cron: "0 15 * * *", tz: "Europe/Paris" }).next).toBe(now + 3_600_000);
    expect(one({ name: "a", schedule: "CRON_TZ=Europe/Paris 0 15 * * *" }).next).toBe(now + 3_600_000);
    expect(one({ name: "a", schedule: "0 15 * * *" }, "Europe/Paris").next).toBe(now + 3_600_000);
    expect(one({ name: "a", every: "30m", lastRun: now - 10 * MIN })).toMatchObject({ schedule: "Every 30 min", next: now + 20 * MIN });
    expect(one({ name: "a", schedule: "rate(5 minutes)" }).schedule).toBe("Every 5 min");
    expect(one({ name: "a", schedule: "cron(0 13 * * ? *)" }).next).toBe(now + 3_600_000);
  });

  it("knows a missed run from a stored time that has simply passed", () => {
    expect(one({ name: "a", cron: "0 * * * *", nextRunAt: now - 40 * MIN, lastRunAt: now - 100 * MIN, lastRunStatus: "succeeded" })).toMatchObject({ overdue: true, next: now - 40 * MIN });
    expect(one({ name: "a", cron: "0 * * * *", nextRunAt: now - 40 * MIN, lastRunAt: now - 40 * MIN, lastRunStatus: "succeeded" })).toMatchObject({ overdue: false, next: now + 60 * MIN });
  });

  it("reads crontab text", () => {
    const { items } = readAutomations("CRON_TZ=UTC\n# Back up the database\n30 2 * * * /usr/local/bin/backup --all\n@hourly rotate-logs\nPATH=/bin\n", { now });
    expect(items.map((i) => [i.name, i.schedule])).toEqual([["rotate-logs", expect.stringMatching(/hour/)], ["Back up the database", "Every day at 2:30 AM"]]);
  });

  it("reads Kubernetes CronJobs, crons lists and plain maps", () => {
    const k8s = { items: [{ metadata: { name: "reports", namespace: "ops" }, spec: { schedule: "0 6 * * 1", suspend: false }, status: { lastScheduleTime: "2026-05-11T06:00:00Z", lastSuccessfulTime: "2026-05-11T06:03:00Z" } }] };
    expect(readAutomations(k8s, { now }).items[0]).toMatchObject({ name: "reports", project: "ops", last: { status: "passed" } });
    expect(readAutomations({ crons: [{ path: "/api/digest", schedule: "0 8 * * *" }] }, { now }).items[0]).toMatchObject({ name: "/api/digest", schedule: "Every day at 8:00 AM" });
    expect(readAutomations({ nightly: "0 3 * * *", weekly: { schedule: "@weekly" } }, { now }).items.map((i) => i.name).sort()).toEqual(["nightly", "weekly"]);
    expect(readAutomations([{ automation: { name: "x", enabled: true }, project: { id: "p", name: "Shop" } }], { now }).items[0].project).toBe("Shop");
  });

  it("keeps paused jobs last and without a next run", () => {
    const { items } = readAutomations([{ name: "off", cron: "* * * * *", enabled: false }, { name: "on", cron: "0 0 1 1 *" }, { name: "bad", cron: "0 3 * * *", lastRunStatus: "failed" }], { now });
    expect(items.map((i) => i.name)).toEqual(["bad", "on", "off"]);
    expect(items[2].next).toBeNull();
    expect(automationsRollup(items)).toBe("2 scheduled, 1 failed last time, 1 paused");
  });

  it("shows a schedule it can't read and says so", () => {
    const { items, problems } = readAutomations([{ name: "a", schedule: "99 * * * *" }, { name: "b", schedule: "after each deploy" }, { schedule: null }, { name: "c", cron: "0 3 * * *", tz: "Mars/Base" }], { now });
    expect(items.map((i) => i.schedule)).toEqual(["Every day at 3:00 AM", "99 * * * *", "after each deploy"]);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toMatch(/^a: /);
    expect(problems[1]).toMatch(/Mars\/Base/);
    expect(problems[2]).toBe("1 job has no name");
    expect(readAutomations(4, { now }).problems[0]).toMatch(/list of/);
    expect(readAutomations("hello", { now }).problems[0]).toMatch(/crontab/);
  });

  it("says durations plainly", () => {
    expect([400, 4100, 41_000, 80_000, 7_500_000].map(durationText)).toEqual(["400 ms", "4.1 s", "41 s", "1 min 20 s", "2 h 5 min"]);
  });
});

it("calls nothing overdue in pasted data, which only ages", () => {
  const at = Date.now();
  const job = [{ name: "a", cron: "0 * * * *", nextRunAt: at - 40 * 60_000, lastRunAt: at - 100 * 60_000, lastRunStatus: "succeeded" }];
  expect(readAutomations(job, { now: at }).items[0].overdue).toBe(true);
  const pasted = readAutomations(job, { now: at, live: false }).items[0];
  expect(pasted.overdue).toBe(false);
  expect(pasted.next).toBeGreaterThan(at);
});
