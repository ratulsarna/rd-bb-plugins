import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { type UsageWindow, countdown, elapsedShare, normalizeUsage, paceOf, paceText, providerName, windowLength } from "../core/usage-limits";

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.parse("2026-12-04T12:00:00Z");
const win = (over: Partial<UsageWindow>): UsageWindow => ({ provider: "codex", plan: null, label: "5-hour limit", used: 50, resetsAt: NOW + HOUR, windowMs: 5 * HOUR, spent: null, limit: null, ...over });

describe("normalizeUsage", () => {
  it("reads bb:usage rows and groups them by provider and plan", () => {
    const { groups, problems } = normalizeUsage([
      { provider: "claude-code", plan: "Max", label: "Current session", usedPercent: 38, resetsAt: "2026-12-04T14:00:00Z", spentUsd: null, limitUsd: null },
      { provider: "claude-code", plan: "Max", label: "Weekly limit", usedPercent: 61, resetsAt: null, spentUsd: 4.5, limitUsd: 20 },
      { provider: "codex", plan: null, label: "5h", usedPercent: 120 },
    ]);
    expect(problems).toEqual([]);
    expect(groups.map((g) => [g.provider, g.plan, g.windows.length])).toEqual([["Claude Code", "Max", 2], ["Codex", null, 1]]);
    expect(groups[0].windows[0].windowMs).toBe(5 * HOUR);
    expect(groups[0].windows[1]).toMatchObject({ windowMs: 7 * 24 * HOUR, resetsAt: null, spent: 4.5, limit: 20 });
    expect(groups[1].windows[0].used).toBe(120);
  });

  it("takes other shapes: bb's raw answer, amounts, remaining percent, one window", () => {
    expect(normalizeUsage({ codex: { planLabel: "Pro", windows: [{ label: "Weekly", used_percent: "42%", resets_at: 1_796_400_000 }] } }).groups[0]).toMatchObject({ provider: "Codex", plan: "Pro", windows: [{ used: 42, resetsAt: 1_796_400_000_000 }] });
    expect(normalizeUsage([{ label: "Requests", used: 30, limit: 120 }]).groups[0].windows[0].used).toBe(25);
    expect(normalizeUsage([{ label: "Day", remainingPercent: 20 }]).groups[0].windows[0].used).toBe(80);
    expect(normalizeUsage({ label: "Day", percent: 5 }).count).toBe(1);
  });

  it("says what is wrong and never invents a zero", () => {
    const r = normalizeUsage([{ label: "Weekly" }, { label: "Day", usedPercent: 3, resetsAt: "soon" }]);
    expect(r.count).toBe(1);
    expect(r.problems).toEqual(["window 1 (Weekly) needs usedPercent, 0 to 100", 'window 2 (Day): resetsAt "soon" is not a time']);
    expect(normalizeUsage("x").problems[0]).toMatch(/needs a list/);
    expect(normalizeUsage(undefined)).toEqual({ groups: [], problems: [], count: 0 });
    expect(check(`<UsageLimits items={[{label: "Weekly"}]} />`).issues.map((i) => i.message).join()).toMatch(/needs usedPercent/);
  });
});

describe("window length", () => {
  it("reads it from words and only where they say", () => {
    expect(windowLength("5h")).toBe(5 * HOUR);
    expect(windowLength("5-hour limit")).toBe(5 * HOUR);
    expect(windowLength("Weekly limit")).toBe(7 * 24 * HOUR);
    expect(windowLength(90)).toBe(90 * MIN);
    expect(windowLength("Current session", "claude-code")).toBe(5 * HOUR);
    expect(windowLength("Current session", "someone")).toBeNull();
    expect(windowLength("Monthly")).toBeNull();
    expect(windowLength(undefined)).toBeNull();
  });
});

describe("pace", () => {
  it("says how long before the reset it runs out", () => {
    // 3 h of 5 h passed, 75% used: 25%/h, so the rest lasts 1 h of the 2 h left.
    const p = paceOf(win({ used: 75, resetsAt: NOW + 2 * HOUR }), NOW);
    expect(p).toEqual({ kind: "out", at: NOW + HOUR, before: HOUR });
    expect(paceText(p!)).toBe("At this pace it runs out 1 h before the reset");
  });
  it("says what is used by the reset when it fits, and when it is close", () => {
    expect(paceText(paceOf(win({ used: 30, resetsAt: NOW + 2 * HOUR }), NOW)!)).toBe("At this pace about 50% is used by the reset");
    expect(paceOf(win({ used: 60, resetsAt: NOW + 2 * HOUR }), NOW)?.kind).toBe("tight");
  });
  it("stays silent without enough to go on", () => {
    expect(paceOf(win({ resetsAt: NOW + 4.8 * HOUR }), NOW)).toBeNull(); // 4% of the window passed
    expect(paceOf(win({ used: 1 }), NOW)).toBeNull();
    expect(paceOf(win({ used: 100 }), NOW)).toBeNull();
    expect(paceOf(win({ windowMs: null }), NOW)).toBeNull();
    expect(paceOf(win({ resetsAt: null }), NOW)).toBeNull();
    expect(paceOf(win({ resetsAt: NOW - 1 }), NOW)).toBeNull();
    // A reset further off than the window is long: the length was read wrong.
    expect(elapsedShare(win({ resetsAt: NOW + 9 * HOUR }), NOW)).toBeNull();
  });
});

it("counts down in words, then in seconds", () => {
  expect(countdown(134 * MIN)).toBe("2 h 14 min");
  expect(countdown(6 * MIN + 5000)).toBe("6:05");
  expect(countdown(5 * 24 * HOUR)).toBe("5 days");
  expect(countdown(27 * HOUR)).toBe("1 d 3 h");
  expect(countdown(0)).toBe("now");
  expect(providerName("my-provider")).toBe("My Provider");
  expect(providerName("acp-antigravity")).toBe("Antigravity");
});

it("says 1 day, not 1 days", () => {
  expect(countdown(24.5 * 3_600_000)).not.toContain("1 days");
  expect(countdown(24 * 3_600_000)).toBe("1 day");
});
