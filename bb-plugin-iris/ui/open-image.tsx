// What makes an image in a card open full screen: the image as a button, or, where a click on the
// image already means something (a wipe divider, a drawing surface), a small button in its corner.
import { type ReactNode, useEffect, useRef } from "react";
import { useEnv } from "./env";
import type { ViewerImage } from "./image-viewer";
import { Glyph, cn } from "./views/kit";

/** Keeps the card told of this image while it is drawn. */
function useDrawn(image: ViewerImage) {
  const { drawnImage } = useEnv();
  const el = useRef<HTMLButtonElement>(null);
  const latest = useRef(image);
  latest.current = image;
  useEffect(() => drawnImage({ el: () => el.current, image: () => latest.current }), [drawnImage]);
  return el;
}

const openLabel = (alt: string) => (alt ? `Open ${alt} full screen` : "Open image full screen");

/** Wraps a drawn image: a click opens it in the viewer, at its place among the card's other images. */
export function OpenImage({ image, own, className, children }: { image: ViewerImage; own?: readonly ViewerImage[]; className?: string; children: ReactNode }) {
  const env = useEnv();
  const el = useDrawn(image);
  return (
    <button
      ref={el}
      type="button"
      aria-label={openLabel(image.alt)}
      // The corner mark needs room: a small icon gets only the cursor.
      onPointerEnter={(e) => e.currentTarget.toggleAttribute("data-roomy", e.currentTarget.offsetWidth >= 96 && e.currentTarget.offsetHeight >= 64)}
      onClick={(e) => {
        // Inside a clickable row, the image opens and the row stays put.
        e.stopPropagation();
        env.viewImage(image, own);
      }}
      className={cn("group/shot relative block max-w-full cursor-zoom-in rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50", className)}
    >
      {children}
      <span aria-hidden data-iris-snapshot-skip="" className="pointer-events-none absolute right-2 top-2 grid size-7 place-items-center rounded-full bg-card/90 text-foreground opacity-0 shadow-[0_0_0_1px_var(--border)] transition-opacity group-data-[roomy]/shot:group-hover/shot:opacity-100">
        <Glyph name="maximize" size={13} />
      </span>
    </button>
  );
}

/** Opens an image whose own surface is taken. Sits in the corner of a `relative` box. */
export function OpenImageCorner({ image, own, className }: { image: ViewerImage; own?: readonly ViewerImage[]; className?: string }) {
  const env = useEnv();
  const el = useDrawn(image);
  return (
    <button
      ref={el}
      type="button"
      data-iris-snapshot-skip=""
      aria-label={openLabel(image.alt)}
      title="Open full screen"
      // The surface under it drags or draws from the first press.
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        env.viewImage(image, own);
      }}
      className={cn("absolute bottom-2 right-2 z-[4] grid size-8 cursor-pointer after:absolute after:-inset-1.5 after:content-[''] place-items-center rounded-full bg-card/90 text-foreground shadow-[0_0_0_1px_var(--border)] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50", className)}
    >
      <Glyph name="maximize" size={13} />
    </button>
  );
}
