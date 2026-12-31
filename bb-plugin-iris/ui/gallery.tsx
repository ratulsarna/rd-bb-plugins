// The gallery's shell in the main bundle. The gallery itself (every component's
// docs, examples and the React kit) is chunk "gallery", loaded when the panel
// opens; this passes it the main bundle's own IrisBlock, mark and palette.
import { useEffect, useState } from "react";
import type { GalleryHost, GalleryPage as GalleryView, GalleryProps } from "../chunks/gallery";
import { COMPONENT_NAMES } from "../core/catalog/runtime";
import { KIT_COMPONENTS } from "../core/react-kit-meta";
import { IrisBlock } from "./block";
import { IrisMark } from "./brand";
import { loadChunk } from "./chunks";
import { raisedSurface, usePalette } from "./palette";
import { Shimmer } from "./views/kit";

type GalleryChunk = { GalleryPage: typeof GalleryView };

const IDS = new Set([...COMPONENT_NAMES, ...KIT_COMPONENTS.map((n) => `react-${n}`)].map((id) => id.toLowerCase()));

/** True when the gallery has a page for this id (a component name, or react-<Name> for the React kit). */
export function hasGalleryEntry(id: string): boolean {
  return IDS.has(id.toLowerCase());
}

const HOST: GalleryHost = { IrisBlock, IrisMark, usePalette, raisedSurface };
let loaded: GalleryChunk | null = null;

/** brand: false drops Iris's own name and mark, for a host page (the public site) that already shows them. */
export function GalleryPage(props: GalleryProps) {
  const [mod, setMod] = useState<GalleryChunk | null>(loaded);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (mod) return;
    let alive = true;
    setError(null);
    loadChunk<GalleryChunk>("gallery").then(
      (m) => {
        loaded = m;
        if (alive) setMod(m);
      },
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [mod, attempt]);
  if (mod) return <mod.GalleryPage {...props} host={HOST} />;
  if (error)
    return (
      <div data-iris-chrome="" role="alert" className="flex h-full flex-col items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
        The gallery could not load: {error}
        <button type="button" onClick={() => setAttempt(attempt + 1)} className="iris-hit rounded-md px-2.5 py-1 text-foreground ring-1 ring-border hover:bg-state-hover">
          Try again
        </button>
      </div>
    );
  return (
    <div data-iris-chrome="" className="flex h-full min-h-0 bg-background" aria-busy="true" aria-label="Loading the gallery">
      <div className="mx-auto w-full max-w-[920px] px-6 pt-9">
        <Shimmer className="h-8 w-48 rounded-md" />
        <Shimmer className="mt-6 h-64 w-full rounded-[14px]" />
      </div>
    </div>
  );
}
