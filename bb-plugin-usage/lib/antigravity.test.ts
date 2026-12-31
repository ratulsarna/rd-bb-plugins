import { describe, expect, it } from "vitest";
import { fetchAntigravityUsage, normalizeAntigravityUsage } from "./antigravity";
import { normalizeUsage } from "./usage";

const SAMPLE_OUTPUT = JSON.stringify({
  conversation_id: "",
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.9821028,
              reset_time: "2027-01-06T18:39:57Z",
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.99601203,
              reset_time: "2026-12-31T19:04:08Z",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.5,
            },
            {
              id: "3p-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.4,
            },
          ],
        },
      ],
    },
  },
});

describe("fetchAntigravityUsage", () => {
  it("extracts only the Gemini 5-hour and Weekly buckets in order and computes pace", async () => {
    const raw = await fetchAntigravityUsage(async () => ({
      stdout: SAMPLE_OUTPUT,
      stderr: "",
    }));

    expect(raw.status).toBe("ok");
    expect(raw.windows?.map((window) => window.label)).toEqual([
      "5-hour",
      "Weekly",
    ]);

    const normalized = normalizeUsage(
      { providers: { antigravity: raw }, claudeMachines: [] },
      () => new Date("2026-12-31T16:34:08.000Z"),
    );

    expect(normalized.providers.antigravity).toEqual({
      id: "antigravity",
      name: "Antigravity",
      status: "ok",
      accountEmail: null,
      planLabel: null,
      windows: [
        {
          label: "5-hour",
          remainingPercent: 100,
          resetsAt: "2026-12-31T19:04:08.000Z",
          pace: { kind: "reserve", percentage: 50 },
        },
        {
          label: "Weekly",
          remainingPercent: 98,
          resetsAt: "2027-01-06T18:39:57.000Z",
          pace: { kind: "reserve", percentage: 11 },
        },
      ],
    });
  });

  it("reports not_installed when agy is missing", async () => {
    const missing = Object.assign(new Error("spawn agy ENOENT"), {
      code: "ENOENT",
    });
    expect(
      await fetchAntigravityUsage(async () => {
        throw missing;
      }),
    ).toEqual({ status: "not_installed" });
  });

  it("reports unauthenticated when agy asks the user to sign in", async () => {
    const err = Object.assign(new Error("exit 1"), {
      stderr: "Not logged in. Run agy login to sign in.",
    });
    expect(
      await fetchAntigravityUsage(async () => {
        throw err;
      }),
    ).toEqual({ status: "unauthenticated" });
  });

  it("reports error on malformed JSON or missing Gemini group", () => {
    expect(normalizeAntigravityUsage(JSON.stringify({ status: "SUCCESS", command: { data: { groups: [] } } }))).toEqual({
      status: "error",
    });
  });
});
