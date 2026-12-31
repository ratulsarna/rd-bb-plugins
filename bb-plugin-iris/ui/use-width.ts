// A box's width for views that lay themselves out in pixels (charts, graphs, plots). The first
// measure runs before the browser paints, so a view never draws at a guessed width and then jumps.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** The width inside el's padding, which is also what a ResizeObserver reports. */
export function contentWidth(el: HTMLElement): number {
  const css = getComputedStyle(el);
  return el.clientWidth - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0);
}

/**
 * `initial` stands until the box has a size, and a box that gets hidden keeps the width it had;
 * `min` is the narrowest it reports. The box may mount later than the view (its data was loading) or
 * be replaced: every draw checks which one is there.
 */
export function useWidth<T extends HTMLElement = HTMLDivElement>(initial = 0, min = 0): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(initial);
  const watched = useRef<{ el: T; stop: () => void } | null>(null);
  // No dependencies on purpose: a ref changing is not something an effect can depend on.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === (watched.current?.el ?? null)) return;
    watched.current?.stop();
    watched.current = null;
    if (!el) return;
    const at = (px: number) => px > 0 && setWidth(Math.max(min, Math.round(px)));
    at(contentWidth(el));
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => at(e.contentRect.width));
    ro.observe(el);
    watched.current = { el, stop: () => ro.disconnect() };
  });
  useEffect(
    () => () => {
      watched.current?.stop();
      watched.current = null;
    },
    [],
  );
  return [ref, width];
}
