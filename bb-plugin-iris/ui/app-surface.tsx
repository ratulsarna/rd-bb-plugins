import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Glyph } from "./views/kit";

export const fullscreenSurface = (frame: HTMLIFrameElement | null) => frame?.closest<HTMLDialogElement>(".iris-app-surface:modal");

export function exitFullscreen(frame: HTMLIFrameElement | null) {
  fullscreenSurface(frame)?.close();
}

export function AppSurface({ app, children, previewTools }: { app: ReactNode; children?: ReactNode; previewTools?: ReactNode }) {
  const surface = useRef<HTMLDialogElement>(null);
  const [inlineHeight, setInlineHeight] = useState<number | null>(null);
  const expanded = inlineHeight !== null;
  const label = expanded ? "Exit full screen" : previewTools ? "Open preview full screen" : "Open app full screen";

  useLayoutEffect(() => {
    const el = surface.current;
    if (!el || !expanded) return;
    el.showModal();
    return () => {
      el.querySelector("iframe")?.contentWindow?.postMessage({ __irisMeasure: true }, "*");
    };
  }, [expanded]);

  return (
    <div style={{ height: inlineHeight ?? undefined }}>
      <dialog
        ref={surface}
        open={!expanded}
        role={expanded ? undefined : "presentation"}
        aria-label={expanded ? (previewTools ? "Full-screen preview" : "Full-screen app") : undefined}
        onClose={() => setInlineHeight(null)}
        className="iris-app-surface"
      >
        {app ? (
          <div className={previewTools ? "iris-preview-toolbar" : "flex justify-end"}>
            {!expanded && previewTools}
            {typeof HTMLDialogElement !== "undefined" && "showModal" in HTMLDialogElement.prototype && <button
              type="button"
              aria-label={label}
              title={label}
              aria-expanded={expanded}
              className="iris-hit flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground"
              onClick={() => {
                const el = surface.current;
                if (!el) return;
                if (expanded) el.close();
                else setInlineHeight(el.offsetHeight);
              }}
            >
              <Glyph name={expanded ? "x" : "maximize"} size={14} />
              {expanded ? label : null}
            </button>}
          </div>
        ) : null}
        <div className="iris-app-content">{app}</div>
        {children}
      </dialog>
    </div>
  );
}
