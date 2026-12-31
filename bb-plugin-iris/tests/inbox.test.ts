import { describe, expect, it } from "vitest";
import { MAX_INBOX, inboxCounts, readInbox } from "../core/inbox";

const now = Date.UTC(2026, 4, 14, 12);

describe("Inbox", () => {
  it("reads bb:waiting rows, oldest first", () => {
    const { items, problems } = readInbox(
      [
        { threadId: "thr_new1", threadTitle: "New", project: "Shop", own: false, kind: "approval", title: "Run npm publish", since: now - 60_000 },
        { threadId: "thr_old1", threadTitle: "Old", project: "Docs", own: true, kind: "question", title: "Which plan?", since: now - 9_000_000 },
        { threadId: "thr_undated", threadTitle: "Undated", kind: "input", title: null, since: null },
      ],
      now,
    );
    expect(problems).toEqual([]);
    expect(items.map((i) => i.threadId)).toEqual(["thr_old1", "thr_new1", "thr_undated"]);
    expect(items[0].own).toBe(true);
    expect(inboxCounts(items)).toBe("1 question, 1 approval, 1 other");
  });

  it("reads rows written by hand", () => {
    const { items } = readInbox({ items: [{ type: "Picker", question: "Pick an icon", thread: "Icon round", at: "2h ago" }] }, now);
    expect(items[0]).toMatchObject({ kind: "picker", title: "Pick an icon", threadTitle: "Icon round", threadId: null, since: now - 7_200_000 });
  });

  it("says what is wrong and caps the list", () => {
    expect(readInbox(4, now).problems[0]).toMatch(/bb:waiting/);
    expect(readInbox([{ kind: "question" }], now).problems).toEqual(["1 item has no title and no thread"]);
    const many = readInbox(Array.from({ length: MAX_INBOX + 1 }, () => ({ title: "x" })), now);
    expect(many.items).toHaveLength(MAX_INBOX);
    expect(many.problems[0]).toBe("showing the first 1,000 of 1,001 items");
  });
});
