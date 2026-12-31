// The full-screen image viewer every Iris image opens in: a card's, a picker's, a page's and the
// screenshot strip's. It walks the whole collection the image belongs to (arrows, swipes, a
// filmstrip), can widen to every image Iris shows in the thread, zooms, and, for an image of a
// variant, picks that variant.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { type CardImage, type ImageChoice, findImage, mergeImages, withDrawn } from "../core/card-images";
import { wrapIndex } from "../core/media";
import { usePortalScopeProps } from "../lib/portal-scope";
import type { RpcContract } from "../shared/rpc";
import { type ImageState, resolveImage } from "./files";
import { Glyph, Shimmer, cn } from "./views/kit";

export interface ViewerImage extends CardImage {
  /** Already loadable: a data URL, or a file bb streams. */
  url?: string;
  /** Asks for a URL when there is none yet. */
  load?: () => Promise<ImageState>;
  kind?: "image" | "video";
  /** The thread and block it was written in, which decide how its source is read. */
  threadId?: string | null;
  source?: string;
}

/** An image on screen: read when the viewer opens, so it is always the latest. */
export interface DrawnImage {
  el: () => Element | null;
  image: () => ViewerImage;
}

const inPageOrder = (a: Element | null, b: Element | null) => (!a || !b || a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

// ---------- every place in a thread that shows images ----------

interface Place {
  threadId: string;
  el: () => Element | null;
  images: () => ViewerImage[];
}
const places = new Set<Place>();

/** Every image Iris has on this page for a thread, in page order, each file once. */
function threadImages(threadId: string, own: Place | null): ViewerImage[] {
  const here = [...places].filter((p) => p.threadId === threadId).map((p) => ({ p, el: p.el() }));
  here.sort((a, b) => inPageOrder(a.el, b.el));
  const mine = new Map<string, ViewerImage>();
  for (const im of own?.images() ?? []) if (!mine.has(im.src)) mine.set(im.src, im);
  const all = mergeImages(
    here.map(({ p }) => {
      try {
        // Another card's option can't be picked from this one.
        return p === own ? p.images() : p.images().map(({ choice: _, ...im }) => im);
      } catch {
        return [];
      }
    }),
  );
  // A file this card shows too keeps its place in the thread, with this card's words and option.
  return all.map((im) => mine.get(im.src) ?? im);
}

export interface ImageViewerOptions {
  /** Null keeps these images out of the thread's collection (examples, sandboxed pages). */
  threadId: string | null;
  /** What "just these" is called beside "Thread". */
  here: string;
  el: () => Element | null;
  /** The whole collection, read when the viewer opens. */
  images: () => ViewerImage[];
  isPicked?: (choice: ImageChoice) => boolean;
  onPick?: (choice: ImageChoice) => void;
}

interface Open {
  here: ViewerImage[];
  thread: ViewerImage[] | null;
  index: number;
  back: Element | null;
}

/** One viewer for one collection: `open` shows an image of it, `viewer` is drawn anywhere in the tree. */
export function useImageViewer(options: ImageViewerOptions): { open: (im: ViewerImage, own?: readonly ViewerImage[]) => void; viewer: ReactNode; drawn: (entry: DrawnImage) => () => void } {
  const ref = useRef(options);
  ref.current = options;
  const onScreen = useRef(new Set<DrawnImage>());
  const drawn = useCallback((entry: DrawnImage) => {
    onScreen.current.add(entry);
    return () => void onScreen.current.delete(entry);
  }, []);
  const images = useCallback(() => {
    const now = [...onScreen.current].map((d) => ({ im: d.image(), el: d.el() })).sort((a, b) => inPageOrder(a.el, b.el));
    return withDrawn(ref.current.images(), now.map((d) => d.im));
  }, []);
  const [shown, setShown] = useState<Open | null>(null);
  const place = useRef<Place | null>(null);
  const { threadId } = options;
  useEffect(() => {
    if (!threadId) return;
    const p: Place = { threadId, el: () => ref.current.el(), images };
    place.current = p;
    places.add(p);
    return () => {
      places.delete(p);
      place.current = null;
    };
  }, [threadId, images]);
  const open = useCallback((im: ViewerImage, own: readonly ViewerImage[] = [im]) => {
    const o = ref.current;
    const picked = o.isPicked ?? (() => false);
    let here = images();
    // Images only the drawn component knows about (a folder's assets, a table cell's) join the rest.
    if (findImage(here, im) < 0) here = [...here, ...own.filter((x) => findImage(here, x) < 0)];
    const all = o.threadId ? threadImages(o.threadId, place.current) : [];
    const known = new Set(here.map((x) => x.src));
    setShown({ here, thread: all.some((x) => !known.has(x.src)) ? mergeImages([all, here]) : null, index: Math.max(0, findImage(here, im, picked)), back: document.activeElement });
  }, [images]);
  const close = useCallback(() => {
    setShown((s) => {
      const el = s?.back;
      // After the overlay is gone, so nothing takes the focus back.
      if (el instanceof HTMLElement) requestAnimationFrame(() => el.isConnected && el.focus({ preventScroll: true }));
      return null;
    });
  }, []);
  const viewer = shown ? <ImageViewer here={shown.here} thread={shown.thread} start={shown.index} hereLabel={options.here} isPicked={options.isPicked} onPick={options.onPick} onClose={close} /> : null;
  return { open, viewer, drawn };
}

// ---------- loading ----------

type Rpc = Pick<ReturnType<typeof useRpc<RpcContract>>, "call">;

function read(im: ViewerImage, rpc: Rpc): ImageState | Promise<ImageState> {
  if (im.url) return { status: "ok", url: im.url };
  if (im.load) return im.load();
  return resolveImage(im.src, im.threadId ?? null, rpc, im.source ?? "");
}

function useRead(im: ViewerImage | null, rpc: Rpc): ImageState {
  const [state, setState] = useState<{ im: ViewerImage | null; s: ImageState }>({ im: null, s: { status: "loading" } });
  useEffect(() => {
    if (!im) return;
    let live = true;
    const r = read(im, rpc);
    if (r instanceof Promise) {
      r.then(
        (s) => live && setState({ im, s }),
        (e: unknown) => live && setState({ im, s: { status: "error", error: e instanceof Error ? e.message : String(e) } }),
      );
    } else setState({ im, s: r });
    return () => {
      live = false;
    };
  }, [im, rpc]);
  return state.im === im ? state.s : { status: "loading" };
}

// ---------- the overlay ----------

/** Events that must not reach bb under the viewer: its shortcuts, its swipes, its click-outside. */
const CONTAINED = ["pointerdown", "mousedown", "click", "touchstart", "touchmove", "touchend", "touchcancel", "focusin", "wheel", "contextmenu", "keyup"] as const;
const SWIPE_PX = 48;
const quiet = (e: { stopPropagation(): void }) => e.stopPropagation();
/** The same for React's own events, which climb the component tree out of the overlay. */
const QUIET = { onKeyDown: quiet, onKeyUp: quiet, onPointerDown: quiet, onPointerMove: quiet, onPointerUp: quiet, onMouseDown: quiet, onMouseUp: quiet, onDoubleClick: quiet, onContextMenu: quiet, onTouchStart: quiet, onTouchMove: quiet, onTouchEnd: quiet, onWheel: quiet };

function ImageViewer({ here, thread, start, hereLabel, isPicked, onPick, onClose }: { here: ViewerImage[]; thread: ViewerImage[] | null; start: number; hereLabel: string; isPicked?: (c: ImageChoice) => boolean; onPick?: (c: ImageChoice) => void; onClose: () => void }) {
  const scope = usePortalScopeProps();
  const rpc = useRpc<RpcContract>();
  const titleId = useId();
  const [host] = useState(() => document.createElement("div"));
  const closeRef = useRef<HTMLButtonElement>(null);
  const [whole, setWhole] = useState(false);
  const [at, setAt] = useState(start);
  const list = whole && thread ? thread : here;
  const index = Math.min(at, list.length - 1);
  const im = list[index];
  const many = list.length > 1;
  const state = useRead(im, rpc);
  const [zoomed, setZoomed] = useState(false);

  const go = useCallback((k: number) => {
    setZoomed(false);
    setAt(k);
  }, []);
  const step = useCallback((d: number) => go(wrapIndex(index, d, list.length)), [go, index, list.length]);
  const widen = (next: boolean) => {
    if (next === whole || !thread) return;
    const to = next ? thread : here;
    setZoomed(false);
    setWhole(next);
    // The image on screen stays; one that isn't in this card gives way to the card's first.
    setAt(Math.max(0, findImage(to, im)));
  };

  // The viewer's own layer: React listens on it, and nothing under it hears the person's input.
  useLayoutEffect(() => {
    const stop = (e: Event) => e.stopPropagation();
    for (const t of CONTAINED) host.addEventListener(t, stop, { passive: true });
    document.body.appendChild(host);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      host.remove();
      for (const t of CONTAINED) host.removeEventListener(t, stop);
    };
  }, [host]);

  // Keys are taken before bb sees them, so Escape closes the viewer and never the picker or the
  // turn behind it, and arrows never move a selection there.
  const keys = useRef<(e: KeyboardEvent) => boolean>(() => false);
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    switch (e.key) {
      case "Escape":
        if (zoomed) setZoomed(false);
        else onClose();
        return true;
      case "ArrowRight":
      case "ArrowLeft":
        if (many) step(e.key === "ArrowRight" ? 1 : -1);
        return true;
      case "Home":
      case "End":
        if (many) go(e.key === "Home" ? 0 : list.length - 1);
        return true;
      case "z":
      case "Z":
        if (im.kind !== "video") setZoomed((v) => !v);
        return true;
      case "Tab": {
        const items = [...host.querySelectorAll<HTMLElement>("button, video")].filter((el) => el.tabIndex >= 0);
        const now = items.indexOf(document.activeElement as HTMLElement);
        items[wrapIndex(now < 0 ? 0 : now, now < 0 ? 0 : e.shiftKey ? -1 : 1, items.length)]?.focus();
        return true;
      }
      default:
        return false;
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A key with a modifier is the browser's or bb's own (copy, reload, switch window).
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.stopImmediatePropagation();
      if (keys.current(e)) e.preventDefault();
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);

  // The next and the previous image are read ahead, so stepping shows them at once.
  useEffect(() => {
    if (!many) return;
    for (const d of [1, -1]) {
      const next = list[wrapIndex(index, d, list.length)];
      if (next.kind === "video") continue;
      void Promise.resolve(read(next, rpc)).then((s) => {
        if (s.status === "ok") new Image().src = s.url;
      }, () => undefined);
    }
  }, [list, index, many, rpc]);

  const title = im.caption ?? im.alt;
  const picked = im.choice && isPicked ? isPicked(im.choice) : false;
  return createPortal(
    <div
      {...scope}
      data-iris-root=""
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      // React events bubble through the component tree, not the page: the card under the viewer must not see them.
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      {...QUIET}
      className="iris-viewer pointer-events-auto fixed inset-0 z-[1000] flex touch-none select-none flex-col bg-background/95 text-foreground outline-none backdrop-blur-sm"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="flex shrink-0 items-center gap-1.5 px-3 py-2.5 sm:px-4" onClick={(e) => e.stopPropagation()}>
        <div className="min-w-0 flex-1 px-1">
          <div id={titleId} className="truncate text-[13.5px] font-medium leading-snug" title={title}>
            {title}
          </div>
          {im.group && im.group !== title ? <div className="truncate text-xs text-muted-foreground">{im.group}</div> : null}
        </div>
        {many ? (
          <span className="shrink-0 px-1.5 text-xs tabular-nums text-muted-foreground" aria-live="polite">
            {index + 1} of {list.length}
          </span>
        ) : null}
        {im.kind !== "video" ? (
          <button type="button" onClick={() => setZoomed((v) => !v)} aria-pressed={zoomed} aria-label={zoomed ? "Fit to screen" : "Zoom in"} title={zoomed ? "Fit to screen (Z)" : "Zoom in (Z)"} className={BAR_BUTTON}>
            <Glyph name={zoomed ? "zoom-out" : "zoom-in"} size={17} />
          </button>
        ) : null}
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className={BAR_BUTTON}>
          <Glyph name="x" size={18} />
        </button>
      </div>
      <Stage key={`${whole}:${index}`} im={im} state={state} zoomed={zoomed} onZoom={setZoomed} onSwipe={many ? step : undefined}>
        {many ? (
          <>
            <Arrow side="left" onClick={() => step(-1)} />
            <Arrow side="right" onClick={() => step(1)} />
          </>
        ) : null}
      </Stage>
      {thread || im.choice || many ? (
        <div className="flex shrink-0 flex-col items-center gap-2 px-3 pb-3 sm:px-4" onClick={(e) => e.stopPropagation()}>
          {thread || (im.choice && onPick) ? (
            <div className="flex max-w-full flex-wrap items-center justify-center gap-2">
              {thread ? (
                <div role="group" aria-label="Browse" className="inline-flex shrink-0 gap-0.5 rounded-full bg-muted/70 p-0.5">
                  {[false, true].map((w) => (
                    <button key={String(w)} type="button" aria-pressed={whole === w} onClick={() => widen(w)} className={cn("iris-hit inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50", whole === w ? "bg-card font-medium text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-muted-foreground hover:text-foreground")}>
                      {w ? "Thread" : hereLabel}
                      <span className="tabular-nums text-muted-foreground">{w ? thread.length : here.length}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {im.choice && onPick ? (
                <button
                  type="button"
                  aria-pressed={picked}
                  onClick={() => im.choice && onPick(im.choice)}
                  className={cn("iris-hit inline-flex h-8 min-w-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50", picked ? "text-foreground ring-1 ring-border" : "bg-foreground text-background hover:opacity-90")}
                >
                  {picked ? <Glyph name="check" size={14} /> : null}
                  <span className="truncate">{`${picked ? "Picked:" : "Pick"} ${im.choice.label.replace(/\s*\(recommended\)\s*$/i, "")}`}</span>
                </button>
              ) : null}
            </div>
          ) : null}
          {many ? <Filmstrip list={list} index={index} onIndex={go} rpc={rpc} /> : null}
        </div>
      ) : null}
    </div>,
    host,
  );
}

const BAR_BUTTON = "iris-hit grid size-8 shrink-0 place-items-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50";

/** How wide the image draws when zoomed: its own pixels, and at least twice what fits, within reason. */
export function zoomWidth(natural: number, shown: number): number {
  if (!(shown > 0)) return natural;
  return Math.round(Math.min(Math.max(natural, shown * 2), shown * 8));
}

/** The image itself: fitted, or zoomed around the point that was clicked and moved by dragging. */
function Stage({ im, state, zoomed, onZoom, onSwipe, children }: { im: ViewerImage; state: ImageState; zoomed: boolean; onZoom: (z: boolean) => void; onSwipe?: (d: number) => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  /** The point to keep in place: where on the image (0 to 1) and where in the box (px). */
  const focus = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null);
  const fitted = useRef(0);
  const [width, setWidth] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const drag = useRef<{ x: number; y: number; left: number; top: number; mouse: boolean; moved: boolean } | null>(null);
  const moved = useRef(false);

  useLayoutEffect(() => {
    if (!zoomed) return setWidth(null);
    // Measured once the picture is there: a zoom asked for while it loads waits for it.
    if (!loaded || !img.current?.naturalWidth) return;
    fitted.current = img.current.getBoundingClientRect().width;
    setWidth(zoomWidth(img.current.naturalWidth, fitted.current));
  }, [zoomed, loaded]);
  useLayoutEffect(() => {
    const el = box.current;
    const pic = img.current;
    if (width === null || !el || !pic) return;
    const f = focus.current ?? { fx: 0.5, fy: 0.5, x: el.clientWidth / 2, y: el.clientHeight / 2 };
    focus.current = null;
    el.scrollLeft = pic.offsetLeft + f.fx * pic.offsetWidth - f.x;
    el.scrollTop = pic.offsetTop + f.fy * pic.offsetHeight - f.y;
  }, [width]);

  const onDown = (e: ReactPointerEvent) => {
    moved.current = false;
    const el = box.current;
    if (!e.isPrimary || !el || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, mouse: e.pointerType === "mouse", moved: false };
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    const el = box.current;
    if (!d || !el || !e.isPrimary) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = moved.current = true;
    // A finger scrolls the zoomed image itself; a mouse drags it.
    if (zoomed && d.mouse) {
      el.scrollLeft = d.left - dx;
      el.scrollTop = d.top - dy;
    }
  };
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.mouse || zoomed || !onSwipe) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(e.clientY - d.y) * 1.5) onSwipe(dx < 0 ? 1 : -1);
  };
  const onImage = (e: ReactMouseEvent<HTMLImageElement>) => {
    e.stopPropagation();
    if (moved.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    const b = box.current?.getBoundingClientRect();
    if (!zoomed && b) focus.current = { fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height, x: e.clientX - b.left, y: e.clientY - b.top };
    onZoom(!zoomed);
  };
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={box}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => (drag.current = null)}
        // A drag that ends beside the image is not a click on the backdrop.
        onClick={(e) => moved.current && e.stopPropagation()}
        className={cn("absolute inset-0", width !== null ? "overflow-auto overscroll-contain [touch-action:pan-x_pan-y]" : "flex items-center justify-center overflow-hidden px-3 pb-3 sm:px-16")}
      >
        {state.status === "loading" ? (
          <Shimmer className="aspect-video w-[min(720px,90%)]" />
        ) : state.status === "error" ? (
          <div className="max-w-md text-center text-[13px] text-muted-foreground">Couldn't show this image: {state.error}</div>
        ) : im.kind === "video" ? (
          <video src={state.url} controls autoPlay muted playsInline aria-label={im.alt} onClick={(e) => e.stopPropagation()} className="max-h-full max-w-full rounded-lg" />
        ) : (
          <div className={width !== null ? "flex h-max min-h-full w-max min-w-full items-center justify-center" : "contents"}>
            <img
              ref={img}
              src={state.url}
              alt={im.alt}
              draggable={false}
              onLoad={() => setLoaded(true)}
              onClick={onImage}
              className={cn("rounded-lg object-contain", width !== null ? "max-w-none cursor-grab active:cursor-grabbing" : "max-h-full max-w-full cursor-zoom-in shadow-[0_20px_60px_-30px_rgb(0_0_0/0.6)]")}
              style={width !== null ? { width } : undefined}
            />
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

function Arrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={side === "left" ? "Previous image" : "Next image"}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      // A finger swipes instead, so on a phone the arrows don't cover the image.
      className={cn(
        "absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-card/90 shadow-[0_0_0_1px_var(--border)] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50 max-sm:[@media(hover:none)]:hidden",
        side === "left" ? "left-2 sm:left-4" : "right-2 sm:right-4",
      )}
    >
      <Glyph name={side === "left" ? "chevron-left" : "chevron-right"} size={18} />
    </button>
  );
}

function Filmstrip({ list, index, onIndex, rpc }: { list: ViewerImage[]; index: number; onIndex: (k: number) => void; rpc: Rpc }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    const now = el?.children[index] as HTMLElement | undefined;
    if (el && now) el.scrollTo({ left: now.offsetLeft - (el.clientWidth - now.offsetWidth) / 2 });
  }, [index, list]);
  return (
    <div ref={row} role="group" aria-label="All images" className="iris-scroll-x relative flex max-w-full gap-1.5 overflow-x-auto p-0.5 [touch-action:pan-x]">
      {list.map((im, k) => (
        <FilmTile key={`${k}:${im.src}`} im={im} on={k === index} label={`Show image ${k + 1}: ${im.caption ?? im.alt}`} onClick={() => onIndex(k)} rpc={rpc} />
      ))}
    </div>
  );
}

/** One thumbnail. Its file is read only once it scrolls into the strip. */
function FilmTile({ im, on, label, onClick, rpc }: { im: ViewerImage; on: boolean; label: string; onClick: () => void; rpc: Rpc }) {
  const el = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!el.current || typeof IntersectionObserver === "undefined") return setNear(true);
    const io = new IntersectionObserver(([e]) => e.isIntersecting && (setNear(true), io.disconnect()), { rootMargin: "0px 120px" });
    io.observe(el.current);
    return () => io.disconnect();
  }, []);
  const state = useRead(near ? im : null, rpc);
  return (
    <button
      ref={el}
      type="button"
      tabIndex={on ? 0 : -1}
      aria-current={on ? "true" : undefined}
      aria-label={label}
      title={im.caption ?? im.alt}
      onClick={onClick}
      className={cn("relative h-12 w-14 shrink-0 overflow-hidden rounded-md bg-muted transition-opacity focus-visible:outline-none", on ? "opacity-100 ring-2 ring-foreground" : "opacity-60 ring-1 ring-border hover:opacity-100 focus-visible:opacity-100")}
    >
      {state.status === "ok" ? (
        im.kind === "video" ? (
          <>
            <video src={`${state.url}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} aria-hidden className="size-full object-cover" />
            <span aria-hidden className="absolute inset-0 grid place-items-center">
              <span className="grid size-5 place-items-center rounded-full bg-card/90">
                <Glyph name="play" size={10} />
              </span>
            </span>
          </>
        ) : (
          <img src={state.url} alt="" draggable={false} decoding="async" className="size-full object-cover object-top" />
        )
      ) : state.status === "loading" ? (
        <Shimmer className="size-full rounded-none" />
      ) : (
        <span className="grid size-full place-items-center text-muted-foreground">
          <Glyph name="image-off" size={14} />
        </span>
      )}
    </button>
  );
}

/** A card's images as the viewer reads them: each keeps the thread and block it was written in. */
export function useWritten(threadId: string | null, source: string): (list: readonly ViewerImage[]) => ViewerImage[] {
  return useMemo(() => (list) => list.map((im) => ({ ...im, threadId, source })), [threadId, source]);
}
