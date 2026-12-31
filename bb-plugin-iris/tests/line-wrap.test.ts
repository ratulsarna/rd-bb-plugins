import { beforeEach, describe, expect, it, vi } from "vitest";
import { findLongLines } from "../ui/line-wrap";

// The icons import the chunk loader and, through it, modules that need a window.
vi.mock("../ui/icons", () => ({ LucideIcon: () => null }));

/** There is no DOM here, so elements are what findLongLines reads of them: 600 px wide and fitting unless told otherwise. */
const el = (props: object = {}): Element => ({ overflowX: "visible", scrollWidth: 600, clientWidth: 600, children: [], shadowRoot: null, closest: () => null, ...props }) as unknown as Element;
const area = (scrollWidth: number, props: object = {}) => el({ overflowX: "auto", scrollWidth, ...props });
/** bb's viewer: a scroll area that always fits, around a shadow root whose <pre> holds the ones with the lines. */
const viewer = (...code: Element[]) => el({ children: [area(600, { children: [el({ shadowRoot: { children: code } })] })] });

beforeEach(() => {
  vi.stubGlobal("getComputedStyle", (e: { overflowX: string }) => ({ overflowX: e.overflowX }));
});

describe("findLongLines", () => {
  it("measures the box itself when it is what scrolls", () => {
    expect(findLongLines(area(900)).found).toBe(true);
    expect(findLongLines(area(600)).found).toBe(false);
    expect(findLongLines(area(601)).found, "rounding can add a pixel").toBe(false);
  });

  it("finds either side of a diff in bb's viewer", () => {
    expect(findLongLines(viewer(area(600), area(900))).found).toBe(true);
    expect(findLongLines(viewer(area(600), area(600))).found).toBe(false);
  });

  it("reports a viewer that has not drawn its lines yet, so they can be watched for", () => {
    const { found, shadows } = findLongLines(viewer());
    expect(found).toBe(false);
    expect(shadows).toHaveLength(1);
  });

  it("doesn't walk the lines of a long file", () => {
    const lines = { overflowX: "visible", get children() { throw new Error("walked the lines"); } };
    expect(findLongLines(area(600, { children: [lines] })).found).toBe(false);
    expect(findLongLines(el({ children: [area(600, { children: [lines], closest: () => ({}) })] })).found).toBe(false);
  });
});
