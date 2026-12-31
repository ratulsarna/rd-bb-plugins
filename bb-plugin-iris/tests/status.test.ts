import { describe, expect, it } from "vitest";
import { orderStatus, statusCounts, statusKey, statusRollup } from "../core/status";

const checklist = [
  { name: "Key storage", status: "done" },
  { name: "Settings screen", status: "done" },
  { name: "Connect sheet", status: "done" },
  { name: "Import from file", status: "done" },
  { name: "Sync engine", status: "on-track" },
  { name: "Offline queue", status: "on-track" },
  { name: "Phone layout", status: "on-track" },
  { name: "Onboarding copy", status: "not-started" },
  { name: "Store screenshots", status: "not-started" },
  { name: "Paid plan price", status: "blocked" },
  { name: "Privacy policy link", status: "blocked" },
];

describe("Status order", () => {
  it("puts blocked rows first and done rows last, keeping the given order inside each status", () => {
    expect(orderStatus(checklist).map((i) => i.name)).toEqual([
      "Paid plan price",
      "Privacy policy link",
      "Sync engine",
      "Offline queue",
      "Phone layout",
      "Onboarding copy",
      "Store screenshots",
      "Key storage",
      "Settings screen",
      "Connect sheet",
      "Import from file",
    ]);
  });
  it("ranks off track with blocked, then at risk, then waiting, before work in flight", () => {
    const items = [{ status: "on-track", n: 1 }, { status: "waiting", n: 2 }, { status: "at-risk", n: 3 }, { status: "off-track", n: 4 }, { status: "blocked", n: 5 }];
    expect(orderStatus(items).map((i) => i.n)).toEqual([4, 5, 3, 2, 1]);
  });
  it("keeps the agent's order with order given", () => {
    expect(orderStatus(checklist, "given")).toEqual(checklist);
  });
  it("reads statuses written as words and sorts unknown ones with work in flight", () => {
    expect(statusKey("On track")).toBe("on-track");
    expect(statusKey("NOT_STARTED")).toBe("not-started");
    const items = [{ status: "Done", n: 1 }, { status: "In review", n: 2 }, { status: "Blocked", n: 3 }, { status: "Not started", n: 4 }];
    expect(orderStatus(items).map((i) => i.n)).toEqual([3, 2, 4, 1]);
  });
  it("does not change the list it is given", () => {
    const copy = [...checklist];
    orderStatus(checklist);
    expect(checklist).toEqual(copy);
  });
});

describe("Status roll-up", () => {
  it("counts each status with progress first and the blockers last", () => {
    expect(statusRollup(checklist)).toBe("4 done, 3 on track, 2 not started, 2 blocked");
  });
  it("names statuses Iris does not know as written, after the known ones", () => {
    expect(statusCounts([{ status: "In review" }, { status: "done" }, { status: "in review" }])).toEqual([
      { key: "done", label: "Done", count: 1 },
      { key: "in-review", label: "In review", count: 2 },
    ]);
  });
  it("has no roll-up for three rows or fewer", () => {
    expect(statusRollup(checklist.slice(0, 3))).toBeNull();
    expect(statusRollup(checklist.slice(0, 4))).toBe("4 done");
  });
});
