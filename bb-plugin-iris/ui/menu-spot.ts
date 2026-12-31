// Where the actions of a block with no card frame go. A Card keeps room for them in its header; a
// block without one has none, so the menu sits beside the block when the page leaves room there and
// on a line of its own above the block when it doesn't. It is never drawn over the block.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

export type MenuSpot = "beside" | "above";

/** Space between the block and the menu beside it (the gap in app.css), plus a little before the edge. */
const GAP = 4;
const EDGE = 4;

/** Beside when the menu fits between the block's right edge and the edge where the page cuts off. */
export function menuSpot(blockRight: number, cutRight: number, menuWidth: number): MenuSpot {
  return cutRight - blockRight >= menuWidth + GAP + EDGE ? "beside" : "above";
}

/** The ancestors that cut off what sticks out of them sideways. */
function clippers(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let up = el.parentElement; up; up = up.parentElement) {
    const css = getComputedStyle(up);
    if (css.overflowX !== "visible" || /paint|strict|content/.test(css.contain) || css.contentVisibility === "auto") out.push(up);
  }
  return out;
}

export function useMenuSpot(block: RefObject<HTMLElement | null>, enabled: boolean): [RefObject<HTMLDivElement | null>, MenuSpot] {
  const menu = useRef<HTMLDivElement | null>(null);
  const [spot, setSpot] = useState<MenuSpot>("above");
  useLayoutEffect(() => {
    const el = block.current;
    const tools = menu.current?.firstElementChild as HTMLElement | null | undefined;
    if (!enabled || !el || !tools) return;
    const measure = () => {
      let cut = document.documentElement.clientWidth;
      // Read each time: a block that grows past the column moves into another frame.
      for (const c of clippers(el)) {
        const r = c.getBoundingClientRect();
        // Inside the border and the scrollbar.
        cut = Math.min(cut, r.left + c.clientLeft + c.clientWidth);
      }
      const r = el.getBoundingClientRect();
      if (r.width) setSpot(menuSpot(r.right, cut, tools.offsetWidth));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // The block, the menu (a "Pinned" mark makes it wider) and whatever cuts the page off.
    const ro = new ResizeObserver(measure);
    for (const x of [el, tools, ...clippers(el)]) ro.observe(x);
    return () => ro.disconnect();
  }, [block, enabled]);
  return [menu, spot];
}
