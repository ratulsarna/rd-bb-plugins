import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { fitShape, isColorValue, shapeHint } from "../core/shape-hints";

const checks = [
  { check: "Exports every visible row to CSV", result: "pass", evidence: "Opened the file in a spreadsheet; headers match." },
  { check: "Keeps the current sort order", result: "Pass", evidence: "Sorted by date, the file follows it." },
  { check: "Shows progress for large exports", result: "fail", evidence: "No progress bar above 10,000 rows." },
  { check: "Works offline", result: "untested", evidence: "No offline build yet." },
];
const timings = [
  { metric: "Main bundle (KB)", before: 412, after: 298 },
  { metric: "Time to first paint (ms)", before: 1840, after: 1210 },
];
const shots = [
  { src: "shots/a.png", caption: "Settings, iPhone" },
  { src: "shots/b.png", caption: "Settings, iPad" },
  { src: "shots/c.png", caption: "Account on iPhone" },
  { src: "shots/d.png", caption: "Account, Mac" },
];

describe("a Table drawn as Acceptance", () => {
  it("maps check, result and a note column, with statuses Acceptance reads", () => {
    expect(fitShape("Table", { rows: checks })).toEqual({
      component: "Acceptance",
      props: {
        criteria: [
          { name: "Exports every visible row to CSV", status: "passed", note: "Opened the file in a spreadsheet; headers match." },
          { name: "Keeps the current sort order", status: "passed", note: "Sorted by date, the file follows it." },
          { name: "Shows progress for large exports", status: "failed", note: "No progress bar above 10,000 rows." },
          { name: "Works offline", status: "untested", note: "No offline build yet." },
        ],
      },
      why: "reads as acceptance checks (check, result, evidence)",
    });
  });
  it("takes paths in an evidence column as evidence that opens", () => {
    const fit = fitShape("Table", { rows: [{ criterion: "Login works", status: "passed", proof: "tests/login.test.ts:12" }, { criterion: "Logout works", status: "failed", proof: "shots/logout.png" }] });
    expect(fit?.component).toBe("Acceptance");
    expect(fit?.props).toEqual({ criteria: [{ name: "Login works", status: "passed", evidence: "tests/login.test.ts:12" }, { name: "Logout works", status: "failed", evidence: "shots/logout.png" }] });
  });
  it("drops a 1, 2, 3 numbering column", () => {
    const rows = checks.map((r, k) => ({ n: k + 1, ...r }));
    expect(fitShape("Table", { rows, columns: [{ key: "n", label: "#" }, "check", "result", "evidence"] })?.component).toBe("Acceptance");
  });
  it("keeps the Table when a result says more than pass or fail", () => {
    expect(fitShape("Table", { rows: [...checks.slice(0, 3), { check: "Works offline", result: "Pass (4 of 5 runs)" }] })).toBeNull();
  });
  it("keeps the Table when a column has no place in Acceptance", () => {
    const rows = checks.map((r) => ({ ...r, device: "Tablet" }));
    expect(fitShape("Table", { rows })).toBeNull();
  });
  it("keeps the most common shape, seven columns with device, runs and time, as a Table", () => {
    const rows = [
      { n: 1, check: "Cold launch", device: "Small phone", result: "Pass", runs: 5, time: "1.2 s", note: "Opens to the list in every run." },
      { n: 2, check: "Sync after an offline edit", device: "Tablet", result: "Fail", runs: 5, time: "8.4 s", note: "Two of five runs kept the old title." },
    ];
    expect(fitShape("Table", { rows })).toBeNull();
  });
  it("reads task words as results only in a column named for results", () => {
    const tasks = [{ check: "Docs", status: "done" }, { check: "Changelog", status: "pending" }];
    expect(fitShape("Table", { rows: tasks })).toBeNull();
    expect(fitShape("Table", { rows: tasks.map((r) => ({ check: r.check, result: r.status })) })?.component).toBe("Acceptance");
    expect(fitShape("Table", { rows: [{ check: "Docs", status: "passed" }, { check: "Changelog", status: "failed" }] })?.component).toBe("Acceptance");
  });
  it("keeps a single row as a Table", () => {
    expect(fitShape("Table", { rows: checks.slice(0, 1) })).toBeNull();
  });
});

describe("a Table drawn as Delta", () => {
  it("maps a name and numbers before and after, with the column labels as from and to", () => {
    expect(fitShape("Table", { rows: timings, columns: ["metric", { key: "before", label: "v2.3" }, { key: "after", label: "v2.4" }] })).toEqual({
      component: "Delta",
      props: { rows: [{ label: "Main bundle (KB)", before: 412, after: 298 }, { label: "Time to first paint (ms)", before: 1840, after: 1210 }], from: "v2.3", to: "v2.4" },
      why: "reads as before and after (metric, before, after)",
    });
  });
  it("lets a change column come along when it says what Delta works out", () => {
    expect(fitShape("Table", { rows: timings.map((r) => ({ ...r, change: r.after - r.before })) })?.component).toBe("Delta");
    expect(fitShape("Table", { rows: timings.map((r) => ({ ...r, delta: "-28%" })) })?.component).toBe("Delta");
    expect(fitShape("Table", { rows: timings.map((r) => ({ ...r, change: 1 })) })).toBeNull();
  });
  it("passes one shared format and refuses two different ones", () => {
    const fit = fitShape("Table", { rows: timings, columns: ["metric", { key: "before", format: "ms" }, { key: "after", format: "ms" }] });
    expect(fit?.props).toMatchObject({ format: "ms" });
    expect(fitShape("Table", { rows: timings, columns: ["metric", { key: "before", format: "ms" }, "after"] })).toBeNull();
  });
  it("keeps the Table for text before and after, or a second name column", () => {
    expect(fitShape("Table", { rows: [{ area: "Title", before: "Sign in", after: "Log in" }, { area: "Button", before: "OK", after: "Save" }] })).toBeNull();
    expect(fitShape("Table", { rows: timings.map((r) => ({ ...r, owner: "Kim" })) })).toBeNull();
  });
});

describe("Screens and Compare", () => {
  it("draws a Gallery captioned by device as Screens", () => {
    expect(fitShape("Gallery", { images: shots, title: "Settings and account" })).toEqual({
      component: "Screens",
      props: {
        shots: [
          { screen: "Settings", column: "iPhone", src: "shots/a.png" },
          { screen: "Settings", column: "iPad", src: "shots/b.png" },
          { screen: "Account", column: "iPhone", src: "shots/c.png" },
          { screen: "Account", column: "Mac", src: "shots/d.png" },
        ],
        title: "Settings and account",
      },
      why: "captions name devices",
    });
  });
  it("reads devices and themes from file names", () => {
    const fit = fitShape("Gallery", { images: ["out/home-iphone-dark.png", "out/home-iphone-light.png", "out/home-ipad-dark.png"] });
    expect(fit?.component).toBe("Screens");
    expect(fit?.props).toMatchObject({ shots: [{ screen: "Home", column: "iPhone Dark" }, { screen: "Home", column: "iPhone Light" }, { screen: "Home", column: "iPad Dark" }] });
  });
  it("keeps a Gallery whose captions name only themes, an uncaptioned shot, or a repeated tile", () => {
    expect(fitShape("Gallery", { images: [{ src: "a.png", caption: "Light roast" }, { src: "b.png", caption: "Dark roast" }] })).toBeNull();
    expect(fitShape("Gallery", { images: [...shots, { src: "data:image/png;base64,AAAA" }] })).toBeNull();
    expect(fitShape("Gallery", { images: [...shots, { src: "e.png", caption: "Settings, iPhone" }] })).toBeNull();
    expect(fitShape("Gallery", { images: [{ src: "a.png", caption: "Home, iPhone" }, { src: "b.png", caption: "Settings, iPhone" }] })).toBeNull();
  });
  it("keeps shots that would leave most of the matrix Missing, and a Gallery with its own column count", () => {
    expect(fitShape("Gallery", { images: ["shots/login-iphone.png", "shots/settings-ipad.png"] })).toBeNull();
    expect(fitShape("Gallery", { images: [{ src: "a.png", caption: "iPhone 15 Pro" }, { src: "b.png", caption: "iPad Air" }, { src: "c.png", caption: "Mac mini" }] })).toBeNull();
    expect(fitShape("Gallery", { images: shots, columns: 2 })).toBeNull();
  });
  it("draws one before and after pair as Compare, before first", () => {
    expect(fitShape("Gallery", { images: [{ src: "new.png", caption: "After" }, { src: "old.png", caption: "Before" }] })).toEqual({
      component: "Compare",
      props: { images: [{ src: "old.png", label: "Before" }, { src: "new.png", label: "After" }] },
      why: "shows one before and after pair",
    });
    expect(fitShape("Table", { rows: [{ screen: "Home", before: "b/home.png", after: "a/home.png" }] })).toMatchObject({ component: "Compare", props: { title: "Home" } });
  });
});

describe("what never swaps", () => {
  it("keeps a Table the person works with", () => {
    for (const extra of [{ search: true }, { sort: "check" }, { pageSize: 10 }, { bind: "picked" }, { onRowClick: { kind: "fn" } }]) expect(fitShape("Table", { rows: checks, ...extra })).toBeNull();
  });
  it("keeps a column that renders itself", () => {
    expect(fitShape("Table", { rows: checks, columns: ["check", { key: "result", render: { kind: "fn" } }, "evidence"] })).toBeNull();
  });
  it("keeps the Table or Gallery with fit={false}", () => {
    expect(fitShape("Table", { rows: checks, fit: false })).toBeNull();
    expect(fitShape("Gallery", { images: shots, fit: false })).toBeNull();
  });
  it("says in iris_check that the card is already drawn that way", () => {
    expect(shapeHint("Table", { rows: checks })).toBe("reads as acceptance checks (check, result, evidence), so Iris already draws it as <Acceptance>; nothing to rewrite. fit={false} keeps the plain Table.");
    const warnings = check(`<Table rows={${JSON.stringify(checks)}} />`).issues.map((i) => i.message);
    expect(warnings.join("\n")).toContain("already draws it as <Acceptance>");
  });
});

describe("issue and PR numbers are not colors", () => {
  it("reads #328 and #1204 as numbers and real hex values as colors", () => {
    expect(isColorValue("#328")).toBe(false);
    expect(isColorValue("#1204")).toBe(false);
    expect(isColorValue("#333")).toBe(true);
    expect(isColorValue("#4860E2")).toBe(true);
    expect(isColorValue("#fff")).toBe(true);
    expect(isColorValue("#102030")).toBe(true);
  });
  it("gives no color hint for a PR column", () => {
    const rows = [{ pr: "#328", title: "Keep the scroll position" }, { pr: "#331", title: "Retry uploads" }, { pr: "#335", title: "Fix the empty state" }];
    expect(shapeHint("Table", { rows })).toBeNull();
    expect(shapeHint("Table", { rows: [{ issue: "#111", title: "a" }, { issue: "#222", title: "b" }] })).toBeNull();
  });
});
