import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sampleClip } from "../core/players";
import { menuSpot } from "../ui/menu-spot";

describe("the menu of a block with no card frame", () => {
  it("sits beside the block only where it fits before the page cuts off", () => {
    expect(menuSpot(800, 1200, 28)).toBe("beside");
    expect(menuSpot(800, 836, 28)).toBe("beside");
    expect(menuSpot(800, 835, 28)).toBe("above");
    // A phone, or a narrow side panel: the block reaches the edge.
    expect(menuSpot(380, 390, 28)).toBe("above");
    // "Pinned" makes the menu wider.
    expect(menuSpot(800, 860, 96)).toBe("above");
  });

  it("is never placed over the block", () => {
    const css = readFileSync("app.css", "utf8");
    const beside = /\.iris-block-menu\[data-spot="beside"\] \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(beside).toContain("left: 100%");
    expect(beside).not.toContain("right:");
  });
});

describe("sample clips", () => {
  it("gives a comparison two clips that differ", () => {
    expect(["$BB_THREAD_STORAGE/before.mp4", "$BB_THREAD_STORAGE/after.mp4", "$BB_THREAD_STORAGE/onboarding.mp4", undefined].map(sampleClip)).toEqual(["clip-before", "clip-after", "clip", "clip"]);
  });
});
