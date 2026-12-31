// Modified for Ratul's Iris fork. See NOTICE.
// Clocks that rest when nobody can see them. A ticking card (an "updated 4 s ago" line, a timer,
// a blinking comparison) stops while the window is hidden, while its element is scrolled away,
// and while the caller says it's done; it catches up with one tick the moment it shows again.
import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * A repeating callback that runs only while active. Framework free, so the hooks below and the
 * tests share it. Turning it back on runs the callback once at once (the screen catches up), then
 * every `ms`.
 */
export class PausableTicker {
  private timer: ReturnType<typeof setInterval> | undefined;
  private active = false;
  constructor(
    private readonly fn: () => void,
    private readonly ms: number,
  ) {}
  setActive(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    if (on) {
      this.fn();
      this.timer = setInterval(this.fn, this.ms);
    } else {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
  get running(): boolean {
    return this.active;
  }
  stop() {
    this.setActive(false);
  }
}

const docVisible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

export function useFrameReady(ref: RefObject<Element | null>, immediate = false) {
  return useReachedViewport(ref, !immediate, "240px 0px", 120);
}

export function useReachedViewport(ref: RefObject<Element | null>, defer: boolean, margin = "600px", settleMs = 0) {
  const [reached, setReached] = useState(false);
  useEffect(() => {
    if (reached || !defer) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return setReached(true);
    let timer: ReturnType<typeof setTimeout>;
    const schedule = (event?: Event) => {
      if (event?.target instanceof Node && !event.target.contains(el)) return;
      clearTimeout(timer);
      timer = setTimeout(() => setReached(true), settleMs);
    };
    const cancel = () => {
      clearTimeout(timer);
      document.removeEventListener("scroll", schedule, true);
    };
    const options = { rootMargin: margin, scrollMargin: margin };
    const observer = new IntersectionObserver((entries) => {
      if (!entries.at(-1)?.isIntersecting) return cancel();
      if (!settleMs) return setReached(true);
      document.addEventListener("scroll", schedule, true);
      schedule();
    }, options);
    observer.observe(el);
    return () => {
      cancel();
      observer.disconnect();
    };
  }, [ref, defer, reached, margin, settleMs]);
  return !defer || reached;
}

/** Whether the window shows (false while it's in the background or minimized). */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(docVisible);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const on = () => setVisible(docVisible());
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

/**
 * Whether the element is on screen (or within `margin` of it). True until the observer says
 * otherwise, and when there is no element. An element that mounts later (after a loading state)
 * is picked up on the render that draws it.
 */
export function useInView(ref: RefObject<Element | null> | undefined, margin = "100px"): boolean {
  const [inView, setInView] = useState(true);
  const watched = useRef<{ el: Element; margin: string; io: IntersectionObserver } | null>(null);
  // Runs after every render, but only compares one element; it observes again only when the element changes.
  useEffect(() => {
    const el = ref?.current ?? null;
    const w = watched.current;
    if (w && w.el === el && w.margin === margin) return;
    w?.io.disconnect();
    watched.current = null;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { rootMargin: margin });
    io.observe(el);
    watched.current = { el, margin, io };
  });
  useEffect(
    () => () => {
      watched.current?.io.disconnect();
      watched.current = null;
    },
    [],
  );
  return inView;
}

/** Whether a clock for this element should run: window shown, element on screen, and `on`. */
export function useShowing(ref?: RefObject<Element | null>, on = true): boolean {
  const page = usePageVisible();
  const view = useInView(ref);
  return on && page && view;
}

export interface ClockOptions {
  /** False stops the clock (a finished job, a paused timer). */
  on?: boolean;
  /** The element the clock draws into; the clock rests while it's scrolled away. */
  ref?: RefObject<Element | null>;
}

/** Calls `fn` every `ms` while the window shows, `ref` is on screen and `on` holds. */
export function usePausableInterval(fn: () => void, ms: number, { on = true, ref }: ClockOptions = {}): void {
  const latest = useRef(fn);
  latest.current = fn;
  const showing = useShowing(ref, on);
  useEffect(() => {
    if (!showing) return;
    // No catch-up call: an animation step (a blink, a frame) simply resumes where it was.
    const id = setInterval(() => latest.current(), ms);
    return () => clearInterval(id);
  }, [showing, ms]);
}

/**
 * The current time, re-read every `ms` while the window shows, `ref` is on screen and `on` holds.
 * Coming back into view reads the time again at once.
 */
export function useNow(ms: number, opts: ClockOptions = {}): number {
  const [now, setNow] = useState(() => Date.now());
  const showing = useShowing(opts.ref, opts.on ?? true);
  useEffect(() => {
    if (!showing) return;
    const t = new PausableTicker(() => setNow(Date.now()), ms);
    t.setActive(true);
    return () => t.stop();
  }, [showing, ms]);
  return now;
}
