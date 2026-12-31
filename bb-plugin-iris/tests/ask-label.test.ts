import { describe, expect, it } from "vitest";
import { ASK_DESCRIPTION, ASK_LABEL_MAX, ASK_PARAMETERS, askLabels } from "../core/ask";

// Antigravity keeps a session's up-front MCP tools under about 20,000 bytes by leaving out the largest ones, and a
// left-out iris_ask cannot be called at all ("tool iris_ask is not enabled for server bb-bridge"). It counts each
// tool as the JSON it stores, {name, description, parameters}, with <, > and & escaped. With the 52 tools a bb
// thread had on 2026-11-28, the tools it kept were all 858 bytes or less; the old iris_ask was 1,183.
describe("iris_ask definition", () => {
  const stored = JSON.stringify({ name: "iris_ask", description: ASK_DESCRIPTION, parameters: ASK_PARAMETERS }).replace(/[<>&]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`);
  it("stays small enough that Antigravity keeps it", () => {
    expect(Buffer.byteLength(stored)).toBeLessThanOrEqual(700);
  });
  it("still takes every argument the tool reads", () => {
    expect(Object.keys(ASK_PARAMETERS.properties).sort()).toEqual(["html", "react", "source", "timeoutMinutes", "title"]);
    expect(ASK_PARAMETERS.required).toEqual(["title"]);
  });
});

describe("iris_ask labels", () => {
  it("keeps a short title whole", () => {
    expect(askLabels("Pick a theme")).toEqual({ pending: "Waiting: Pick a theme", completed: "Answered: Pick a theme" });
  });
  it("fits a long title inside bb's label limit, cut at a word", () => {
    const title = "The ten new pets pages are ready to review: should I make the other 140 pages in exactly this style";
    expect(title.length).toBe(99);
    const { pending, completed } = askLabels(title);
    for (const label of [pending, completed]) {
      expect(label.length).toBeLessThanOrEqual(ASK_LABEL_MAX);
      expect(label.endsWith("…")).toBe(true);
      expect(label).not.toMatch(/\s…$/);
    }
    expect(pending.startsWith("Waiting: The ten new pets pages")).toBe(true);
  });
  it("holds at the longest title iris_ask takes", () => {
    const { pending, completed } = askLabels("x".repeat(120));
    expect(pending.length).toBeLessThanOrEqual(ASK_LABEL_MAX);
    expect(completed.length).toBeLessThanOrEqual(ASK_LABEL_MAX);
  });
});
