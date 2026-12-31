import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LruMap } from "../core/lru";
import { literalStrings, stringLiterals } from "../ui/files";
import { PausableTicker } from "../ui/timers";
import { rovingStop, rovingTarget } from "../ui/roving";
import { PinHub } from "../ui/pin-store";
import { themeMutation } from "../ui/palette";
import { sharedFileRead, SHARED_FILE_MS } from "../ui/file-card";
import { nextDrawIn, STREAM_FRAME_MS } from "../ui/block";
import type { Pin } from "../core/pins";

describe("LruMap", () => {
  it("drops the least recently used entry over the entry limit", () => {
    const m = new LruMap<string, number>(2);
    m.set("a", 1).set("b", 2);
    m.get("a");
    m.set("c", 3);
    expect([...m.keys()]).toEqual(["a", "c"]);
  });
  it("drops old entries once their weight passes the budget, never the newest", () => {
    const m = new LruMap<string, string>(10, 100);
    m.set("a", "x");
    m.setWeight("a", 60);
    m.set("b", "y");
    m.setWeight("b", 60);
    expect([...m.keys()]).toEqual(["b"]);
    expect(m.weight).toBe(60);
    m.set("huge", "z");
    m.setWeight("huge", 500);
    expect([...m.keys()]).toEqual(["huge"]);
  });
  it("peek reads without changing the order", () => {
    const m = new LruMap<string, number>(2);
    m.set("a", 1).set("b", 2);
    expect(m.peek("a")).toBe(1);
    m.set("c", 3);
    expect(m.has("a")).toBe(false);
  });
});

describe("string literals", () => {
  const OLD = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\$]|\\.)*)`/g;
  const oldScan = (s: string) => [...s.matchAll(OLD)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");

  it("finds what the old expression found, on random sources", () => {
    const alphabet = ['"', "'", "`", "\\", "\n", "\r", "$", "a", "b", " ", "{", "}", " "];
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let t = 0; t < 4000; t++) {
      const len = Math.floor(rand() * 24);
      let s = "";
      for (let k = 0; k < len; k++) s += alphabet[Math.floor(rand() * alphabet.length)];
      expect(stringLiterals(s), JSON.stringify(s)).toEqual(oldScan(s));
    }
  });

  it("reads a long run of escaped quotes in linear time", () => {
    const evil = '"' + '\\"'.repeat(20_000);
    const t0 = performance.now();
    literalStrings(evil);
    literalStrings(evil.replace(/"/g, "'"));
    literalStrings("`" + "\\`".repeat(20_000));
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it("keeps the escaped and the read form", () => {
    const set = literalStrings(`<Image src="https:\\/\\/a.example\\/x.png" />`);
    expect(set.has("https://a.example/x.png")).toBe(true);
  });
});

describe("PausableTicker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("ticks only while active and catches up once on resume", () => {
    let n = 0;
    const t = new PausableTicker(() => n++, 1000);
    t.setActive(true);
    expect(n).toBe(1);
    vi.advanceTimersByTime(3000);
    expect(n).toBe(4);
    t.setActive(false);
    vi.advanceTimersByTime(10_000);
    expect(n).toBe(4);
    t.setActive(true);
    expect(n).toBe(5);
    t.setActive(true);
    expect(n).toBe(5);
    t.stop();
    vi.advanceTimersByTime(5000);
    expect(n).toBe(5);
  });
});

describe("roving keyboard groups", () => {
  it("moves with the arrows for its orientation and wraps", () => {
    expect(rovingTarget("ArrowRight", 0, 3)).toBe(1);
    expect(rovingTarget("ArrowRight", 2, 3)).toBe(0);
    expect(rovingTarget("ArrowLeft", 0, 3)).toBe(2);
    expect(rovingTarget("ArrowDown", 0, 3)).toBeNull();
    expect(rovingTarget("ArrowDown", 0, 3, "vertical")).toBe(1);
    expect(rovingTarget("ArrowRight", 0, 3, "vertical")).toBeNull();
    expect(rovingTarget("ArrowUp", 1, 3, "both")).toBe(0);
    expect(rovingTarget("Home", 2, 3)).toBe(0);
    expect(rovingTarget("End", 0, 3)).toBe(2);
    expect(rovingTarget("Enter", 0, 3)).toBeNull();
  });
  it("skips disabled items", () => {
    const off = (i: number) => i === 1;
    expect(rovingTarget("ArrowRight", 0, 3, "horizontal", off)).toBe(2);
    expect(rovingTarget("Home", 2, 3, "horizontal", (i) => i === 0)).toBe(1);
    expect(rovingTarget("ArrowRight", 0, 2, "horizontal", () => true)).toBeNull();
  });
  it("gives the Tab stop to the focused, then the selected, then the first enabled item", () => {
    expect(rovingStop(3, 2, 1)).toBe(1);
    expect(rovingStop(3, 2, null)).toBe(2);
    expect(rovingStop(3, null, null)).toBe(0);
    expect(rovingStop(3, -1, null, (i) => i === 0)).toBe(1);
    expect(rovingStop(0, null, null)).toBe(-1);
  });
});

describe("pin subscriptions", () => {
  const pin = (id: string) => ({ id, title: id, source: "<Card />", by: "person" }) as unknown as Pin;
  it("one signal updates each card once, answered by one leader", () => {
    const hub = new PinHub();
    const calls: number[] = [];
    const tokens = Array.from({ length: 20 }, (_, k) => hub.join("thr_1", () => calls.push(k)));
    expect(tokens.filter((t) => hub.isLeader("thr_1", t))).toHaveLength(1);
    const list = [pin("a")];
    hub.announce("thr_1", list);
    expect(calls).toHaveLength(20);
    // The same list again is not news.
    hub.announce("thr_1", list);
    expect(calls).toHaveLength(20);
  });
  it("hands leadership on when the leader leaves", () => {
    const hub = new PinHub();
    const a = hub.join("thr_1", () => undefined);
    const b = hub.join("thr_1", () => undefined);
    expect(hub.isLeader("thr_1", a)).toBe(true);
    hub.leave("thr_1", a);
    expect(hub.isLeader("thr_1", b)).toBe(true);
    hub.leave("thr_1", b);
    expect(hub.threadIds()).toEqual([]);
  });
});

describe("theme watch", () => {
  const el = (nodeName: string) => ({ nodeName });
  it("ignores title and script changes in head", () => {
    expect(themeMutation([{ type: "childList", target: el("TITLE"), addedNodes: [el("#text")], removedNodes: [el("#text")] }])).toBe(false);
    expect(themeMutation([{ type: "characterData", target: { nodeName: "#text", parentNode: el("TITLE") } }])).toBe(false);
    expect(themeMutation([{ type: "childList", target: el("HEAD"), addedNodes: [el("SCRIPT"), el("META")] }])).toBe(false);
  });
  it("sees stylesheets added, removed or edited", () => {
    expect(themeMutation([{ type: "childList", target: el("HEAD"), addedNodes: [el("STYLE")] }])).toBe(true);
    expect(themeMutation([{ type: "childList", target: el("HEAD"), removedNodes: [el("LINK")] }])).toBe(true);
    expect(themeMutation([{ type: "characterData", target: { nodeName: "#text", parentNode: el("STYLE") } }])).toBe(true);
    expect(themeMutation([{ type: "attributes", target: el("LINK") }])).toBe(true);
  });
});

describe("file card reads", () => {
  it("shares one read between cards that follow the same file", async () => {
    let calls = 0;
    let finish: (v: unknown) => void = () => undefined;
    const rpc = {
      call: (() => {
        calls++;
        return new Promise((r) => (finish = r));
      }) as never,
    };
    const a = sharedFileRead(rpc, "thr_share", "status.iris");
    const b = sharedFileRead(rpc, "thr_share", "status.iris");
    expect(calls).toBe(1);
    finish({ ok: true, value: "<Card />" });
    expect(await a).toEqual({ ok: true, value: "<Card />" });
    expect(await b).toEqual({ ok: true, value: "<Card />" });
    await new Promise((r) => setTimeout(r, SHARED_FILE_MS + 20));
    void sharedFileRead(rpc, "thr_share", "status.iris");
    expect(calls).toBe(2);
  });
});

describe("streaming draws", () => {
  it("draws at once after a quiet frame, else when the frame ends", () => {
    expect(nextDrawIn(-Infinity, 1000)).toBe(0);
    expect(nextDrawIn(1000, 1010)).toBe(STREAM_FRAME_MS - 10);
    expect(nextDrawIn(1000, 1000 + STREAM_FRAME_MS + 5)).toBe(0);
  });
});
