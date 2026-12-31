import { describe, expect, it } from "vitest";
import { taskOutcome } from "../core/live";

// LiveProgress stops its clock once no task is still running.
describe("taskOutcome", () => {
  it("reads a running task", () => {
    expect(taskOutcome({ done: 3, total: 10 })).toBe("running");
    expect(taskOutcome({ done: 3, total: 0 })).toBe("running");
  });
  it("reads a finished task from its counts or its status", () => {
    expect(taskOutcome({ done: 10, total: 10 })).toBe("complete");
    expect(taskOutcome({ done: 2, total: 0, status: "Done" })).toBe("complete");
    expect(taskOutcome({ done: 2, total: 9, status: "passed" })).toBe("complete");
  });
  it("reads a failed task, even with every item counted", () => {
    expect(taskOutcome({ done: 10, total: 10, status: "failed" })).toBe("failed");
    expect(taskOutcome({ done: 1, total: 10, status: "error" })).toBe("failed");
  });
});
