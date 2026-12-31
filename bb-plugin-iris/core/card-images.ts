// Every image a card holds, in reading order: what the full-screen viewer browses. The walk reads
// the card's tree, not the page, so it also finds the images of variants that aren't picked and
// tabs that aren't open.
import type { ElementNode, Node } from "./ast";
import { findComponent } from "./catalog/runtime";
import { normalizePairs } from "./compare";
import { type Scope, isElementValue, toText } from "./evaluate";
import { normalizeCompareImages } from "./evidence";
import { fileLabel, normalizeGallery, screenMatrix } from "./media";
import type { CardRuntime } from "./program";
import { readFlow } from "./screenflow";
import { fitShape } from "./shape-hints";

/** The option an image shows, when it sits in a <Variant>: the viewer can pick it. */
export interface ImageChoice {
  bind: string;
  value: unknown;
  label: string;
}

export interface CardImage {
  src: string;
  alt: string;
  caption?: string;
  /** Where in the card it sits: the variant's or the tab's label. */
  group?: string;
  choice?: ImageChoice;
}

/** Most images one card hands the viewer. */
export const MAX_CARD_IMAGES = 400;

const text = (v: unknown): string | undefined => (v == null || v === "" || typeof v === "object" ? undefined : toText(v));

/** The images a component draws from its own props. */
export function componentImages(name: string, props: Record<string, unknown>): CardImage[] {
  switch (name) {
    case "Image":
    case "Hotspots":
    case "Annotate":
    case "DeviceFrame":
    case "MarkUp": {
      const src = text(props.src)?.trim();
      return src ? [{ src, alt: text(props.alt) ?? text(props.caption) ?? fileLabel(src), caption: text(props.caption) }] : [];
    }
    case "AccessibilityAudit": {
      const src = text(props.screenshot)?.trim();
      return src ? [{ src, alt: "The audited page", caption: text(props.title) }] : [];
    }
    case "Gallery":
    case "Table": {
      // Drawn as another component when the data has its shape (ui/render.tsx does the same).
      const fit = fitShape(name, props);
      if (fit) return componentImages(fit.component, fit.props as Record<string, unknown>);
      return name === "Gallery" ? normalizeGallery(props.images) : [];
    }
    case "Screens":
      return screenMatrix(props.shots, props.columns).shots.map((s) => ({ src: s.src, alt: `${s.screen} on ${s.column}`, caption: [s.screen, s.column, s.caption].filter(Boolean).join(" · ") }));
    case "ScreenFlow":
      return readFlow(props.steps).steps.flatMap((s, k) => (s.src ? [{ src: s.src, alt: s.title, caption: [`${k + 1}. ${s.title}`, s.note].filter(Boolean).join(" · ") }] : []));
    case "AppPreview": {
      const src = text(props.shot)?.trim();
      return src ? [{ src, alt: text(props.title) ?? "The app", caption: text(props.title) }] : [];
    }
    case "Compare":
      return normalizeCompareImages(props.images).map((i) => ({ src: i.src, alt: i.label, caption: i.label }));
    case "CompareGrid":
      return normalizePairs(props.pairs).pairs.flatMap((p) => [
        ...(p.ref ? [{ src: p.ref, alt: `${p.label}, reference`, caption: `${p.label} · Reference` }] : []),
        ...(p.cand ? [{ src: p.cand, alt: `${p.label}, candidate`, caption: `${p.label} · Candidate` }] : []),
      ]);
    default:
      return [];
  }
}

/** Same picture under the same words: shown once. */
const sameImage = (a: CardImage, b: CardImage) => a.src === b.src && a.caption === b.caption && a.group === b.group;

interface Place {
  group?: string;
  choice?: ImageChoice;
}

/** The card's images, in the order they are written. A part that fails to evaluate is left out. */
export function collectCardImages(runtime: CardRuntime, nodes: readonly Node[] = runtime.program.nodes, scope: Scope = runtime.globals): CardImage[] {
  const out: CardImage[] = [];
  const add = (im: CardImage, place: Place) => {
    const next = { ...im, ...place };
    if (out.length < MAX_CARD_IMAGES && !out.some((x) => sameImage(x, next))) out.push(next);
  };
  const value = (v: unknown, place: Place) => {
    if (Array.isArray(v)) for (const x of v) value(x, place);
    else if (isElementValue(v)) element(v.node, v.scope, place);
  };
  const walk = (list: readonly Node[], at: Scope, place: Place) => {
    for (const n of list) {
      if (out.length >= MAX_CARD_IMAGES) return;
      if (n.kind === "element") element(n, at, place);
      else if (n.kind === "expr") {
        try {
          runtime.interp.steps = 0;
          value(runtime.interp.eval(n.expr, at), place);
        } catch {
          // The card shows this error where it is; the viewer just has fewer images.
        }
      }
    }
  };
  const element = (node: ElementNode, at: Scope, place: Place) => {
    if (node.name === "state" || node.name === "let") return;
    if (node.name === "") return walk(node.children, at, place);
    const name = findComponent(node.name)?.name;
    if (!name) return;
    const { props } = runtime.props(node, at);
    let images: CardImage[] = [];
    try {
      images = componentImages(name, props);
    } catch {
      images = [];
    }
    for (const im of images) add(im, place);
    if (name === "Variants") {
      const bind = text(props.bind);
      let k = 0;
      for (const c of node.children) {
        if (c.kind !== "element" || findComponent(c.name)?.name !== "Variant") continue;
        const { props: vp } = runtime.props(c, at);
        const label = text(vp.label) ?? `Option ${k + 1}`;
        k++;
        walk(c.children, at, { group: label, ...(bind && runtime.hasState(bind) ? { choice: { bind, value: vp.value ?? label, label } } : {}) });
      }
      return;
    }
    walk(node.children, at, name === "Tab" ? { ...place, group: place.choice ? place.group : (text(props.label) ?? place.group) } : place);
    // Elements handed over as props: a Card's footer, an Empty's action.
    for (const v of Object.values(props)) if (v && typeof v === "object") value(v, place);
  };
  walk(nodes, scope, {});
  return out;
}

/** Where the clicked image sits in a list: the same source under the same words, else the same source. */
export function findImage(list: readonly CardImage[], im: Pick<CardImage, "src" | "caption" | "alt">, picked?: (choice: ImageChoice) => boolean): number {
  const hits = list.flatMap((x, k) => (x.src === im.src ? [k] : []));
  const same = hits.filter((k) => list[k].caption === im.caption);
  const from = same.length ? same : hits;
  // One file in several variants: the click was on the variant being shown.
  const shown = picked ? from.find((k) => list[k].choice && picked(list[k].choice)) : undefined;
  return shown ?? from[0] ?? -1;
}

/**
 * The card's images with those drawn on screen worked in: one the walk can't see (a table cell's, a
 * photo found by name) joins right after the image drawn before it, and one it knows takes over
 * whatever the drawn copy already loaded.
 */
export function withDrawn<T extends CardImage & { url?: string; load?: unknown }>(list: readonly T[], drawn: readonly T[]): T[] {
  const out = [...list];
  let last = -1;
  for (const im of drawn) {
    const at = findImage(out, im);
    if (at < 0) out.splice(++last, 0, im);
    else {
      last = at;
      if (im.url || im.load) out[at] = { ...out[at], url: im.url, load: im.load };
    }
  }
  return out;
}

/** Several cards' images as one list, each file once. */
export function mergeImages<T extends Pick<CardImage, "src">>(lists: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>();
  return lists.flat().filter((im) => (seen.has(im.src) ? false : (seen.add(im.src), true)));
}
