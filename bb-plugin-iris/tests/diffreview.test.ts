import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { type DiffReviewState, anchorLineComments, commentOn, firstLines, hasReview, hunkSpan, keepDraft, packReview, parseDiff, readReview, reviewAnswer } from "../core/diffreview";

const DIFF = `diff --git a/src/cart.ts b/src/cart.ts
index 1111111..2222222 100644
--- a/src/cart.ts
+++ b/src/cart.ts
@@ -10,5 +10,6 @@ export function total() {
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 return a;
 }
@@ -40,3 +41,2 @@
 x
--- not a header
 y
diff --git a/old name.ts b/new name.ts
similarity index 100%
rename from old name.ts
rename to new name.ts
diff --git a/logo.png b/logo.png
new file mode 100644
Binary files /dev/null and b/logo.png differ
`;

describe("DiffReview parsing", () => {
  it("reads files, hunks and line numbers on both sides", () => {
    const { files, problems } = parseDiff(DIFF);
    expect(problems).toEqual([]);
    expect(files.map((f) => [f.path, f.kind, f.added, f.removed, f.binary])).toEqual([
      ["src/cart.ts", "modified", 2, 2, false],
      ["new name.ts", "renamed", 0, 0, false],
      ["logo.png", "added", 0, 0, true],
    ]);
    const [h, h2] = files[0].hunks;
    expect(h.context).toBe("export function total() {");
    expect(h.lines.map((l) => [l.kind, l.old, l.new])).toEqual([["same", 10, 10], ["del", 11, null], ["add", null, 11], ["add", null, 12], ["same", 12, 13], ["same", 13, 14]]);
    expect(h2.lines[1]).toEqual({ kind: "del", text: "-- not a header", old: 41, new: null });
    expect(hunkSpan(h)).toEqual({ side: "new", line: 11, end: 12 });
  });

  it("reads plain diffs, bare hunks, quoted names and CRLF", () => {
    expect(parseDiff("--- a/x.py\n+++ b/x.py\n@@ -1 +1 @@\n-a\n+b\n--- a/y.py\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n").files.map((f) => [f.path, f.kind])).toEqual([["x.py", "modified"], ["y.py", "deleted"]]);
    expect(parseDiff("@@ -1 +1 @@\n-a\n+b", "src/a.ts").files[0].path).toBe("src/a.ts");
    expect(parseDiff('--- "a/caf\\303\\251.txt"\r\n+++ "b/caf\\303\\251.txt"\r\n@@ -1 +1 @@\r\n-a\r\n+b\r\n').files[0]).toMatchObject({ path: "café.txt", added: 1 });
    expect(parseDiff("just words").problems[0]).toMatch(/not a unified diff/);
    expect(check('<DiffReview patch="just words" />').ok).toBe(false);
  });

  it("keeps a hunk's id when lines above it move it, and tells equal hunks apart", () => {
    const one = parseDiff("@@ -5 +5 @@\n-a\n+b\n@@ -9 +9 @@\n-a\n+b", "f").files[0].hunks;
    const moved = parseDiff("@@ -8 +8 @@\n-a\n+b", "f").files[0].hunks;
    expect(moved[0].id).toBe(one[0].id);
    expect(one[1].id).not.toBe(one[0].id);
  });
});

describe("DiffReview comments", () => {
  const { files } = parseDiff(DIFF);
  const h = files[0].hunks[0];

  it("names a range by its first line's side", () => {
    expect(commentOn(files[0], h, 2, 3, "n")).toMatchObject({ side: "new", line: 11, end: 12, quote: "const b = 3;" });
    expect(commentOn(files[0], h, 1, 1, "n")).toMatchObject({ side: "old", line: 11, end: 11, quote: "const b = 2;" });
  });

  it("keeps a range that runs from a removed line into added ones", () => {
    const c = commentOn(files[0], h, 1, 3, "n");
    expect(c).toMatchObject({ side: "old", line: 11, lines: 3 });
    expect(readReview({ comments: [c] }).comments).toEqual([c]);
    expect(anchorLineComments(files, [c]).at[0]).toMatchObject({ from: 1, to: 3 });
    expect(reviewAnswer(files, { comments: [c], hunks: {}, note: "", draft: null }).summary).toContain("src/cart.ts:11 (removed), 3 lines of the diff from there: `const b = 2;`");
  });

  it("follows the quoted line when it moves, and says when it is gone", () => {
    const c = commentOn(files[0], h, 2, 3, "Why 3?");
    const moved = parseDiff("--- a/src/cart.ts\n+++ b/src/cart.ts\n@@ -1,1 +20,3 @@\n+new\n+const b = 3;\n+const c = 4;\n-z").files;
    const a = anchorLineComments(moved, [c]);
    expect(a.at[0]).toMatchObject({ from: 1, to: 2 });
    expect(reviewAnswer(moved, { comments: [c], hunks: {}, note: "", draft: null }).comments[0]).toMatchObject({ line: 21, end: 22 });
    const gone = anchorLineComments(parseDiff("@@ -1 +1 @@\n-q\n+r", "src/cart.ts").files, [c]);
    expect(gone.lost).toEqual([c]);
  });

  it("reads saved state back and drops what is not a comment", () => {
    const s = readReview({ comments: [{ file: "a", line: 2, note: "x" }, { file: "a", line: 1.5, note: "x" }, { file: "a", line: 1, note: " " }, 4], hunks: { q: "accept", z: "maybe" }, note: 3 });
    expect(s).toEqual({ comments: [{ file: "a", side: "new", line: 2, end: 2, quote: null, note: "x" }], hunks: { q: "accept" }, note: "", draft: null });
    expect(hasReview(files, readReview(null))).toBe(false);
  });

  it("writes one summary with places, quotes, notes and rejected hunks", () => {
    const state = { comments: [commentOn(files[0], h, 2, 3, "Name these.\nPlease."), commentOn(files[0], h, 1, 1, "Keep it")], hunks: { [h.id]: "accept" as const, [files[0].hunks[1].id]: "reject" as const }, note: "Close.", draft: null };
    const a = reviewAnswer(files, state);
    expect(a.summary).toBe(
      [
        "Review of the change to 3 files: 2 comments, 1 hunk rejected, 1 hunk accepted.",
        "",
        "Close.",
        "",
        "Comments:",
        "- src/cart.ts:11-12: `const b = 3;`",
        "  Name these.",
        "  Please.",
        "- src/cart.ts:11 (removed): `const b = 2;`",
        "  Keep it",
        "",
        "Rejected, please take these out or redo them:",
        "- src/cart.ts:41 (removed): `- -- not a header`",
      ].join("\n"),
    );
    expect(a).toMatchObject({ accepted: 1, undecided: 0, rejected: [{ file: "src/cart.ts", lines: "41" }] });
  });

  it("quotes backticks without breaking out of the quote", () => {
    const f = parseDiff("@@ -0,0 +1 @@\n+const s = `a``b`;", "a.ts").files;
    expect(reviewAnswer(f, { comments: [commentOn(f[0], f[0].hunks[0], 0, 0, "n")], hunks: {}, note: "", draft: null }).summary).toContain("``` const s = `a``b`; ```");
  });
});

describe("DiffReview on a diff that names a file twice", () => {
  // git log -p: the same path in two commits, the second time with the very same hunk as well.
  const part = (a: string, b: string) => `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-${a}\n+${b}\n`;
  const { files } = parseDiff(part("one", "two") + part("zero", "one") + part("one", "two"));

  it("gives every hunk its own id", () => {
    expect(files.map((f) => f.path)).toEqual(["a.ts", "a.ts", "a.ts"]);
    expect(new Set(files.flatMap((f) => f.hunks.map((h) => h.id))).size).toBe(3);
  });

  it("sends a comment on the second one, about the right line", () => {
    const state: DiffReviewState = { comments: [commentOn(files[1], files[1].hunks[0], 1, 1, "Here"), commentOn(files[2], files[2].hunks[0], 1, 1, "And here")], hunks: {}, note: "", draft: null };
    expect(anchorLineComments(files, state.comments).at.map((a) => a.hunk)).toEqual([files[1].hunks[0].id, files[2].hunks[0].id]);
    expect(reviewAnswer(files, state).comments).toEqual([{ file: "a.ts", line: 1, quote: "one", note: "Here" }, { file: "a.ts", line: 1, quote: "two", note: "And here" }]);
  });
});

describe("DiffReview words not saved yet", () => {
  const { files } = parseDiff(DIFF);
  const h = files[0].hunks[0];
  const empty: DiffReviewState = { comments: [], hunks: {}, note: "", draft: null };
  const old = commentOn(files[0], h, 2, 2, "Old words");
  const on = commentOn(files[0], h, 2, 3, "Half a sent");

  it("are in the state a picker's own Submit sends, and come back as a draft", () => {
    const state = { ...empty, draft: { on, old: null } };
    const sent = JSON.parse(JSON.stringify(packReview(state)));
    expect(sent.comments).toMatchObject([{ note: "Half a sent", line: 11, end: 12 }]);
    expect(readReview(sent)).toEqual(state);
    expect(hasReview(files, state)).toBe(true);
    expect(reviewAnswer(files, state).summary).toContain("Half a sent");
    expect(packReview({ ...empty, draft: { on: { ...on, note: "  " }, old: null } }).comments).toEqual([]);
  });

  it("stand in for the comment they rewrite, which stays until they are kept", () => {
    const state = { ...empty, comments: [old], draft: { on, old } };
    expect(reviewAnswer(files, state).comments.map((c) => c.note)).toEqual(["Half a sent"]);
    const back = readReview(JSON.parse(JSON.stringify(packReview(state))));
    expect(back).toEqual(state);
    expect({ ...back, draft: null }.comments).toEqual([old]);
    expect(keepDraft(back)).toEqual({ ...empty, comments: [on] });
  });

  it("are still there and still sent when their hunk has changed", () => {
    const now = parseDiff("--- a/src/cart.ts\n+++ b/src/cart.ts\n@@ -1 +1 @@\n-q\n+r").files;
    const back = readReview(JSON.parse(JSON.stringify(packReview({ ...empty, draft: { on, old: null } }))));
    expect(back.draft!.on.note).toBe("Half a sent");
    expect(anchorLineComments(now, [back.draft!.on])).toEqual({ at: [], lost: [on] });
    expect(reviewAnswer(now, back).summary).toContain("- src/cart.ts:11-12 (that line has since changed): `const b = 3;`\n  Half a sent");
    expect(reviewAnswer([], back).summary).toMatch(/^Review of a change that is no longer in the diff: 1 comment\./);
  });
});

describe("DiffReview comments on blank lines", () => {
  const at = (body: string) => parseDiff(`--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,3 @@\n${body}`).files;
  const was = at(" a\n+\n b");
  const c = commentOn(was[0], was[0].hunks[0], 1, 1, "Why the gap?");

  it("stay only where there is still a blank line", () => {
    expect(anchorLineComments(was, [c]).at[0]).toMatchObject({ from: 1, to: 1 });
    expect(anchorLineComments(at(" z\n+\n b"), [c]).at[0]).toMatchObject({ from: 1 });
    const taken = at(" a\n+const x = 1;\n b");
    expect(anchorLineComments(taken, [c])).toEqual({ at: [], lost: [c] });
    expect(reviewAnswer(taken, { comments: [c], hunks: {}, note: "", draft: null }).summary).toContain("a.ts:2 (that line has since changed): (an empty line)");
  });
});

describe("DiffReview with a very long hunk", () => {
  const { files } = parseDiff(`--- /dev/null\n+++ b/long.ts\n@@ -0,0 +1,10000 @@\n${Array.from({ length: 10_000 }, (_, k) => `+line ${k}`).join("\n")}\n@@ -1 +10002 @@\n-a\n+b`);
  const [long, last] = files[0].hunks;

  it("draws the first lines of it and says how many are left", () => {
    expect(firstLines(files[0].hunks, 400)).toEqual({ shown: [{ hunk: long, count: 400 }], hidden: 9602 });
    expect(firstLines(files[0].hunks, 10_001)).toEqual({ shown: [{ hunk: long, count: 10_000 }, { hunk: last, count: 1 }], hidden: 1 });
    expect(firstLines(files[0].hunks, 20_000).hidden).toBe(0);
  });

  it("never cuts off the line being written on", () => {
    expect(firstLines(files[0].hunks, 400, { hunk: long.id, to: 899 }).shown).toEqual([{ hunk: long, count: 900 }]);
    expect(firstLines(files[0].hunks, 400, { hunk: last.id, to: 1 }).hidden).toBe(0);
  });
});
