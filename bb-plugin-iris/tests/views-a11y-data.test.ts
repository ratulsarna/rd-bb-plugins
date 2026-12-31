import { describe, expect, it } from "vitest";
import { pointText, scrubIndex, type Model } from "../ui/views/chart";

// Charts read point by point from the keyboard: the arrows step and clamp, Home and End jump,
// and each point is read aloud with its x and every series' value.
describe("chart keyboard scrubbing", () => {
  it("starts at the first point going right and the last going left", () => {
    expect(scrubIndex("ArrowRight", null, 5)).toBe(0);
    expect(scrubIndex("ArrowLeft", null, 5)).toBe(4);
  });
  it("steps and clamps at the ends", () => {
    expect(scrubIndex("ArrowRight", 2, 5)).toBe(3);
    expect(scrubIndex("ArrowRight", 4, 5)).toBe(4);
    expect(scrubIndex("ArrowLeft", 0, 5)).toBe(0);
    expect(scrubIndex("ArrowDown", 1, 5)).toBe(2);
    expect(scrubIndex("ArrowUp", 1, 5)).toBe(0);
  });
  it("jumps with Home and End and ignores other keys", () => {
    expect(scrubIndex("Home", 3, 5)).toBe(0);
    expect(scrubIndex("End", 0, 5)).toBe(4);
    expect(scrubIndex("a", 0, 5)).toBeNull();
    expect(scrubIndex("ArrowRight", null, 0)).toBeNull();
  });
  it("reads a point with its x and each series that has a value", () => {
    const model: Model = {
      xs: ["Mon", "Tue"],
      series: [
        { key: "a", label: "Builds", color: "#000", values: [3, null] },
        { key: "b", label: "Fails", color: "#000", values: [1, 2] },
      ],
    };
    expect(pointText(model, 0, undefined, undefined)).toBe("Mon: Builds 3, Fails 1");
    expect(pointText(model, 1, undefined, undefined)).toBe("Tue: Fails 2");
  });
});
