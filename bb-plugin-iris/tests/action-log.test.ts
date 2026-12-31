import { describe, expect, it } from "vitest";
import { normalizeLog, readUndo } from "../core/action-log";
import { check } from "../core/check";

describe("normalizeLog", () => {
  it("groups by kind, sums what was freed and puts what can't be undone first", () => {
    const { model, problems } = normalizeLog([
      { kind: "installed", what: "tool", undo: "brew uninstall tool", size: "90 MB" },
      { kind: "removed", what: "cache", size: "1.5 GB", undo: "make cache" },
      { kind: "deleted", what: "logs" },
      { kind: "delete", what: "backup", size: "500 MB", undo: false, undoNote: "No copy exists." },
    ]);
    expect(problems).toEqual([]);
    expect(model.groups.map((g) => [g.label, g.rows.map((r) => r.what)])).toEqual([["Deleted", ["backup", "logs", "cache"]], ["Installed", ["tool"]]]);
    expect(model).toMatchObject({ count: 4, never: 1, unsaid: 1, freed: 2e9, unsized: 1 });
    expect(model.groups[0].rows[0].undo).toEqual({ kind: "never", why: "No copy exists." });
  });
  it("never takes silence for a way back", () => {
    expect(readUndo({}).kind).toBe("unsaid");
    for (const v of [false, "no", "none", "cannot be undone", "Irreversible"]) expect(readUndo({ undo: v }).kind).toBe("never");
    expect(readUndo({ reversible: false, undo: "x" }).kind).toBe("never");
    expect(readUndo({ undo: { command: "git revert HEAD" } })).toMatchObject({ kind: "command", reading: { command: "git revert HEAD" } });
  });
  it("reads lists keyed by kind, moves, unknown kinds and plain strings", () => {
    const { model } = normalizeLog({ moved: [{ what: "Photos", from: "~/a", to: "~/b" }], archived: ["Old notes"] });
    expect(model.groups.map((g) => g.label)).toEqual(["Moved", "Archived"]);
    expect(model.groups[0].rows[0].where).toBe("~/a to ~/b");
  });
  it("names what is wrong, an undo command with hidden characters included", () => {
    expect(normalizeLog([{ kind: "deleted" }]).problems).toEqual(["action 1 needs what was changed"]);
    expect(normalizeLog(7).problems[0]).toMatch(/needs a list/);
    expect(normalizeLog([{ what: "x", undo: "rm\u200b y" }]).problems[0]).toMatch(/hidden characters/);
    expect(check(`<ActionLog items={[{kind: "deleted"}]} />`).ok).toBe(false);
  });
  it("handles thousands of rows", () => {
    const { model, problems } = normalizeLog(Array.from({ length: 6000 }, (_, k) => ({ kind: "deleted", what: `f${k}`, size: 10 })));
    expect(model.count).toBe(5000);
    expect(problems[0]).toBe("showing the first 5,000 of 6,000 actions");
  });
});
