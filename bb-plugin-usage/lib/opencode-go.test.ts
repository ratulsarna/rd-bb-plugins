import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { fetchOpenCodeGoUsage } from "./opencode-go";
import { normalizeUsage } from "./usage";

vi.mock("node:fs/promises", () => ({ readFile: vi.fn() }));

function login(key: string) {
  vi.mocked(readFile).mockResolvedValueOnce(JSON.stringify({
    "opencode-go": { type: "api_key", key },
    opencode: { type: "api_key", key: "oc_wrong_account" },
  }));
}

const usage = {
  monthly: { status: "ok", percent: 0, resetsAt: "2026-10-01T00:00:00Z" },
  weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-09-07T00:00:00Z" },
  rolling: { status: "ok", percent: 31, resetsAt: "2026-09-01T12:00:00Z" },
};

describe("OpenCode Go", () => {
  it("maps used to remaining even when only the weekly limit is exhausted, then follows a Pi account change", async () => {
    login("oc_first");
    login("oc_second");
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ usage, extra: "oc_first" }))
      .mockResolvedValueOnce(new Response("oc_second", { status: 403 }));
    const openCodeGo = await fetchOpenCodeGoUsage(fetchImpl);
    const result = normalizeUsage(
      { providers: { openCodeGo }, claudeMachines: [] },
      () => new Date("2026-09-01T09:30:00Z"),
    );
    expect(result.providers.openCodeGo.windows).toMatchObject([
      { label: "5-hour", remainingPercent: 69, resetsAt: "2026-09-01T12:00:00.000Z", pace: { kind: "reserve", percentage: 19 } },
      { label: "Weekly", remainingPercent: 0, resetsAt: "2026-09-07T00:00:00.000Z" },
      { label: "Monthly", remainingPercent: 100, resetsAt: "2026-10-01T00:00:00.000Z", pace: null },
    ]);
    expect(JSON.stringify(result)).not.toContain("oc_first");
    expect(await fetchOpenCodeGoUsage(fetchImpl)).toEqual({ status: "unauthenticated" });
    for (const [i, key] of ["oc_first", "oc_second"].entries()) {
      expect(fetchImpl).toHaveBeenNthCalledWith(i + 1, "https://opencode.ai/inference/go/v1/usage",
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: `Bearer ${key}` }),
          redirect: "error",
        }));
    }
  });

  it("never sends other credentials or command references when the Pi key is unavailable", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    vi.mocked(readFile).mockRejectedValueOnce(Object.assign(new Error(), { code: "ENOENT" }));
    login("!read-secret");
    login("OPENCODE_API_KEY");
    for (let i = 0; i < 3; i++) {
      expect(await fetchOpenCodeGoUsage(fetchImpl)).toEqual({ status: "unauthenticated" });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("isolates broken auth files, incomplete quota responses and network errors", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("{");
    login("oc_test");
    login("oc_test");
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ usage: { ...usage, weekly: { ...usage.weekly, percent: null } } }))
      .mockRejectedValueOnce(new Error("oc_test"));
    for (let i = 0; i < 3; i++) {
      expect(await fetchOpenCodeGoUsage(fetchImpl)).toEqual({ status: "error" });
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
