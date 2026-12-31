import { describe, expect, it } from "vitest";
import { ClickGate, HOST_GESTURE_MS } from "../ui/click-gate";

function gate(start = 100_000) {
  let t = start;
  const g = new ClickGate<object>(() => t);
  return { g, wait: (ms: number) => (t += ms) };
}
const live = (frame: object) => ({ active: true, focused: true, frame });

describe("frame click gate, with the bridge's click reports", () => {
  it("lets one request through per trusted click inside the frame", () => {
    const { g, wait } = gate();
    const f = {};
    g.reporting(f);
    expect(g.check(live(f))).toBe("no-click");
    g.frameInput(f);
    expect(g.check(live(f))).toBe("ok");
    // A page firing a dozen requests off one click gets one.
    for (let k = 0; k < 12; k++) {
      wait(400);
      expect(g.check(live(f))).toBe("spent");
    }
    // The person clicks again: one more.
    g.frameInput(f);
    expect(g.check(live(f))).toBe("ok");
  });

  it("works right after input in bb, since the click report proves the click", () => {
    const { g, wait } = gate();
    const f = {};
    g.reporting(f);
    g.hostGesture();
    wait(300);
    g.frameInput(f);
    expect(g.check(live(f))).toBe("ok");
  });

  it("refuses without a report: input in bb, a page focusing itself, another frame's click", () => {
    const { g, wait } = gate();
    const hostile = {};
    const other = {};
    g.reporting(hostile);
    g.reporting(other);
    // No input in bb for a long while, no click in the frame: still no.
    wait(60_000);
    expect(g.check(live(hostile))).not.toBe("ok");
    g.frameInput(other);
    expect(g.check(live(hostile))).not.toBe("ok");
    expect(g.check(live(other))).toBe("ok");
  });

  it("lets a click report expire with the activation", () => {
    const { g, wait } = gate();
    const f = {};
    g.reporting(f);
    g.frameInput(f);
    wait(HOST_GESTURE_MS + 1);
    expect(g.check(live(f))).toBe("no-click");
  });

  it("takes a click back when the person then clicks in bb", () => {
    const { g, wait } = gate();
    const f = {};
    g.reporting(f);
    g.frameInput(f);
    wait(200);
    g.hostGesture();
    expect(g.check(live(f))).toBe("no-click");
  });

  it("trusts the report over focus and activation, which reach the parent later", () => {
    const { g } = gate();
    const f = {};
    g.reporting(f);
    g.frameInput(f);
    expect(g.check({ active: false, focused: false, frame: f })).toBe("ok");
  });
});

describe("frame click gate, without a port (fallback)", () => {
  it("needs focus, an activation and the API", () => {
    const { g } = gate();
    const f = {};
    expect(g.check({ active: true, focused: false, frame: f })).toBe("no-click");
    expect(g.check({ active: false, focused: true, frame: f })).toBe("no-click");
    expect(g.check({ active: null, focused: true, frame: f })).toBe("unsupported");
  });

  it("refuses an activation input in bb could have given, then rate-limits", () => {
    const { g, wait } = gate();
    const f = {};
    g.hostGesture();
    wait(1000);
    expect(g.check(live(f))).toBe("no-click");
    wait(HOST_GESTURE_MS);
    expect(g.check(live(f))).toBe("ok");
    wait(100);
    expect(g.check(live(f))).toBe("spent");
    wait(400);
    expect(g.check(live(f))).toBe("ok");
  });

  it("goes back to the fallback when a frame's page is replaced", () => {
    const { g, wait } = gate();
    const f = {};
    g.reporting(f);
    wait(10_000);
    expect(g.check(live(f))).not.toBe("ok");
    g.forget(f);
    expect(g.check(live(f))).toBe("ok");
  });
});
