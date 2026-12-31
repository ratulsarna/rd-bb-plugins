import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { EASINGS, answerFor, codeFor, describe as say, lengthOf, motionFrom, perceived, progressAt, reach, readCurves, readMs, settleMs, settles, springFrom, type Motion } from "../core/motion";

const one = (v: unknown): Motion => readCurves([v]).curves[0].motion;

describe("reading curves", () => {
  it("reads CSS names, cubic-bezier, points and named easings", () => {
    expect(one("ease-in-out")).toEqual({ kind: "bezier", points: [0.42, 0, 0.58, 1], duration: 300 });
    expect(one("cubic-bezier(.2, 0, 0, 1)")).toMatchObject({ points: [0.2, 0, 0, 1] });
    expect(one({ easing: [0.2, 0, 0, 1], duration: "0.4s" })).toMatchObject({ points: [0.2, 0, 0, 1], duration: 400 });
    expect(one({ ease: "easeOutBack" })).toMatchObject({ points: EASINGS.easeoutback });
  });

  it("reads springs in each way they are written", () => {
    expect(one({ stiffness: 300, damping: 20 })).toEqual({ kind: "spring", stiffness: 300, damping: 20, mass: 1 });
    expect(one({ type: "spring", stiffness: 300, damping: 20, mass: 2 })).toMatchObject({ mass: 2 });
    expect(one({ duration: 500, bounce: 0 })).toMatchObject({ kind: "spring", stiffness: 157.9, damping: 25.13 });
    expect(one({ response: 0.5, dampingFraction: 1 })).toEqual(one({ duration: 500, bounce: 0 }));
    expect(one({ spring: { stiffness: 100, damping: 10 }, label: "x" })).toMatchObject({ kind: "spring", stiffness: 100 });
  });

  it("labels what has no label and tells equal labels apart", () => {
    expect(readCurves(["ease", "ease", { stiffness: 1, damping: 1 }, "cubic-bezier(0,0,1,1)"]).curves.map((c) => c.label)).toEqual(["ease", "ease 2", "Spring", "linear"]);
  });

  it("says what is wrong", () => {
    expect(readCurves(["wobbly"]).problems[0]).toMatch(/"wobbly" is not an easing/);
    expect(readCurves(["cubic-bezier(2, 0, 0, 1)"]).problems[0]).toMatch(/between 0 and 1/);
    expect(readCurves(["cubic-bezier(1, 0, 0)"]).problems[0]).toMatch(/four numbers/);
    expect(readCurves([{ stiffness: 0, damping: 1 }]).problems[0]).toMatch(/above 0/);
    expect(readCurves(undefined).problems[0]).toMatch(/needs curves/);
    expect(readCurves(Array(12).fill("ease")).problems[0]).toMatch(/^shows the first 8 of 12/);
  });

  it("reads durations in ms and s", () => {
    expect([readMs(300), readMs("300ms"), readMs("0.3s"), readMs(0.3), readMs(-1), readMs("x")]).toEqual([300, 300, 300, 300, null, null]);
  });
});

describe("the math", () => {
  it("starts at 0, ends at 1 and matches the browser's ease", () => {
    for (const p of Object.values(EASINGS)) {
      const at = progressAt({ kind: "bezier", points: p, duration: 200 });
      expect([at(0), at(200), at(-5), at(900)]).toEqual([0, 1, 0, 1]);
    }
    const ease = progressAt({ kind: "bezier", points: EASINGS.ease, duration: 1000 });
    expect(ease(500)).toBeCloseTo(0.8024, 3);
    expect(progressAt({ kind: "bezier", points: EASINGS.linear, duration: 1000 })(250)).toBeCloseTo(0.25, 6);
  });

  it("solves the spring's own equation in all three regimes", () => {
    for (const damping of [5, 20, 60]) {
      const m = { kind: "spring" as const, stiffness: 100, damping, mass: 1 };
      const at = progressAt(m);
      // Step the equation by hand and compare.
      let x = 0;
      let v = 0;
      const dt = 1e-5;
      for (let t = 0; t < 0.4; t += dt) {
        v += (100 * (1 - x) - damping * v) * dt;
        x += v * dt;
      }
      expect(at(400), `damping ${damping}`).toBeCloseTo(x, 2);
      expect(at(0)).toBe(0);
    }
  });

  it("knows when a spring is still and how far it swings", () => {
    const calm = springFrom(500, 0);
    expect(reach(calm)[1]).toBeCloseTo(1, 2);
    expect(reach(springFrom(500, 0.5))[1]).toBeGreaterThan(1.1);
    expect(Math.abs(progressAt(calm)(lengthOf(calm)) - 1)).toBeLessThan(0.006);
    expect(settles({ kind: "spring", stiffness: 100, damping: 0, mass: 1 })).toBe(false);
  });

  it("finds when a slow or lively spring comes to rest", () => {
    for (const [stiffness, damping, mass] of [[100, 1, 1], [1000, 5, 1], [420, 34, 1], [100, 20, 1], [100, 80, 1], [10, 1, 5]]) {
      const m = { kind: "spring" as const, stiffness, damping, mass };
      const at = progressAt(m);
      const ms = settleMs(m)!;
      const name = `${stiffness}/${damping}/${mass}: ${ms}`;
      expect(Math.abs(at(ms - 5) - 1), name).toBeGreaterThan(0.0045);
      for (let t = ms; t < ms * 2; t += ms / 500) expect(Math.abs(at(t) - 1), name).toBeLessThan(0.0051);
    }
    expect(settleMs({ kind: "spring", stiffness: 100, damping: 1, mass: 1 })! / 1000).toBeCloseTo(10.6, 0);
    expect(settles({ kind: "spring", stiffness: 100, damping: 1, mass: 1 })).toBe(true);
    expect(settleMs({ kind: "spring", stiffness: 100, damping: 0, mass: 1 })).toBeNull();
  });

  it("goes between bounce and damping without loss", () => {
    for (const b of [-0.4, 0, 0.3, 0.8]) expect(perceived(springFrom(600, b))).toMatchObject({ durationMs: 600, bounce: b });
  });
});

describe("code and answers", () => {
  it("writes each curve for each tool", () => {
    const ease = one({ easing: "ease-out", duration: 250 });
    expect(codeFor(ease, "CSS")).toBe("transition: transform 250ms ease-out;");
    expect(codeFor(ease, "Motion")).toBe("transition={{ duration: 0.25, ease: [0, 0, 0.58, 1] }}");
    expect(codeFor(ease, "SwiftUI")).toBe(".animation(.timingCurve(0, 0, 0.58, 1, duration: 0.25), value: value)");
    const spring = one({ stiffness: 300, damping: 20 });
    expect(codeFor(spring, "Motion")).toBe('transition={{ type: "spring", stiffness: 300, damping: 20, mass: 1 }}');
    expect(codeFor(spring, "SwiftUI")).toBe(".animation(.interpolatingSpring(mass: 1.0, stiffness: 300.0, damping: 20.0), value: value)");
    expect(codeFor(spring, "CSS")).toMatch(/^transition: transform \d+ms linear\(0, .*, 1\);$/);
  });

  // Reads the stops back as a browser does: those without a position are spread evenly.
  const traced = (css: string) => {
    const [, ms, list] = /transform (\d+)ms linear\((.*)\);$/.exec(css)!;
    const raw = list.split(", ").map((s) => s.split(" "));
    const even = raw.every((s) => s.length === 1);
    const stops = raw.map((s, k) => [even || !s[1] ? k / (raw.length - 1) : parseFloat(s[1]) / 100, Number(s[0])]);
    return (t: number) => {
      const x = t / Number(ms);
      const k = Math.max(1, stops.findIndex((s) => s[0] >= x));
      const [[x0, y0], [x1, y1]] = [stops[k - 1], stops[k]];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    };
  };

  it("traces a spring in CSS as closely as it says", () => {
    for (const [stiffness, damping, mass] of [[1000, 5, 1], [100, 1, 1], [300, 20, 1], [420, 34, 1], [260, 18, 1], [100, 80, 1], [600, 3, 1], [170, 26, 1]]) {
      const m = { kind: "spring" as const, stiffness, damping, mass };
      const css = codeFor(m, "CSS");
      const says = Number(/within (\d+)%/.exec(css)?.[1] ?? 1) / 100;
      const at = progressAt(m);
      const [css2, len] = [traced(css), lengthOf(m)];
      let off = 0;
      for (let k = 0; k <= 4000; k++) off = Math.max(off, Math.abs(css2((len * k) / 4000) - at((len * k) / 4000)));
      expect(off, `${stiffness}/${damping}: ${css.length} characters`).toBeLessThan(says + 0.006);
      expect(css.split(", ").length).toBeLessThanOrEqual(121);
    }
    expect(codeFor({ kind: "spring", stiffness: 1000, damping: 5, mass: 1 }, "CSS")).not.toMatch(/approximation/);
    expect(codeFor({ kind: "spring", stiffness: 100, damping: 0, mass: 1 }, "CSS")).toMatch(/CSS can't follow this spring: it never settles/);
    expect(codeFor({ kind: "spring", stiffness: 100, damping: 0.1, mass: 1 }, "CSS")).toMatch(/it moves for \d+ s/);
  });

  it("hands over the numbers it was given", () => {
    const back = one({ easing: "cubic-bezier(0.175, 0.885, 0.32, 1.275)", duration: 400 });
    expect(codeFor(back, "CSS")).toBe("transition: transform 400ms cubic-bezier(0.175, 0.885, 0.32, 1.275);");
    expect(codeFor(back, "Motion")).toContain("ease: [0.175, 0.885, 0.32, 1.275]");
    expect(codeFor(back, "SwiftUI")).toContain(".timingCurve(0.175, 0.885, 0.32, 1.275,");
    expect(answerFor({ label: "a", value: "a", note: null, motion: back })).toMatchObject({ easing: "cubic-bezier(0.175, 0.885, 0.32, 1.275)" });
    expect(codeFor(one({ stiffness: 170.25, damping: 12.345, mass: 0.125 }), "Motion")).toContain("stiffness: 170.25, damping: 12.345, mass: 0.125");
  });

  it("answers with what is needed to write the curve down, and reads it back", () => {
    for (const c of readCurves([{ label: "A", easing: "cubic-bezier(0.2, 0, 0, 1)", duration: 400 }, { label: "B", stiffness: 420, damping: 34 }]).curves) expect(motionFrom(answerFor(c))).toEqual(c.motion);
    expect(answerFor(readCurves([{ label: "B", stiffness: 420, damping: 34 }]).curves[0])).toEqual({ value: "B", type: "spring", stiffness: 420, damping: 34, mass: 1 });
    expect([motionFrom("B"), motionFrom(null), motionFrom({ type: "x" })]).toEqual([null, null, null]);
    expect(say(springFrom(500, 0))).toMatch(/^stiffness 157\.9, damping 25\.13$/);
  });

  it("checks every pick in a picker", () => {
    expect(check('<state feel={null} />\n<MotionCurve bind="feel" curves={["ease", {label: "S", stiffness: 1, damping: 1}]} />\n<Text>{feel ? feel.easing.length : ""}</Text>').ok).toBe(false);
  });
});
