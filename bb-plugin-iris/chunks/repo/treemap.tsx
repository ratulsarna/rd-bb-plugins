// Treemap (chunk "repo"): sizes as nested boxes, two levels at a time. A folder opens in place with
// a breadcrumb back; a ranked list says the same on phones, for screen readers and while choosing.
// Reading, layout and choosing live in core/treemap.ts.

import { Glyph, Shimmer, cn, fmt, num, str, useBound, useEnv, useRovingGroup, useWidth } from "@iris/ui";
import { useMemo, useRef, useState } from "react";
import { isPendingValue } from "../../core/evaluate";
import { type Box, type SizeModel, type SizeNode, chosenState, chosenTotal, drawable, fitLabel, normalizeSizes, readChosen, squarify, through, toggleChosen, trailTo } from "../../core/treemap";
import type { ViewProps } from "../../ui/render";
import { FOCUS, Nothing, tint } from "../agents-kit";
import { Problems, useMemory } from "../codework-kit";
import { textWidth } from "./measure";

const PHONE = 520;
const LIST_CAP = 12;
const HEAD_H = 20;
const PAD = 3;

type Palette = ReturnType<typeof useEnv>["palette"];

export function TreemapView({ props, node }: ViewProps) {
  const pending = isPendingValue(props.sizes);
  const model = useMemo(() => (pending ? null : normalizeSizes(props.sizes)), [props.sizes, pending]);
  const [bound, setBound, name] = useBound(props);
  const [saved, setSaved] = useMemory<string[]>(node, "chosen", null);
  if (!model) return <Shimmer className="h-64" />;
  if (!model.root) return props.sizes == null || model.problems[0] === "there are no sizes yet" ? <Nothing>No sizes yet</Nothing> : <Problems list={model.problems} what="<Treemap>" />;
  const select = props.select === true || name !== undefined;
  const chosen = readChosen(name ? bound : saved);
  const setChosen = (next: string[]) => (name ? setBound(next) : setSaved(next.length ? next : null));
  return <Sizes model={model} root={model.root} title={str(props.title)} format={props.format ?? "bytes"} height={num(props.height)} select={select} chosen={chosen} setChosen={setChosen} />;
}

const measure = (s: string) => textWidth(s, 11.5);

/** What color says: a category, or how much a box grew or shrank. Without either every box is one quiet tone. */
function fillOf(n: SizeNode, model: SizeModel, palette: Palette, group: string | undefined): string {
  if (n.rest) return "color-mix(in oklab, var(--muted-foreground) 10%, var(--card))";
  if (model.changes) {
    if (!n.change) return "color-mix(in oklab, var(--muted-foreground) 14%, var(--card))";
    // Strength follows the share of the box that changed; a quarter or more is full strength.
    const share = Math.min(1, Math.abs(n.change) / Math.max(1, n.size) / 0.25);
    return `color-mix(in oklab, ${n.change > 0 ? palette.tone.bad : palette.tone.good} ${Math.round(14 + share * 28)}%, var(--card))`;
  }
  const g = n.group ?? group;
  if (g && model.groups.length) return `color-mix(in oklab, ${palette.series[model.groups.indexOf(g) % palette.series.length]} 26%, var(--card))`;
  return "color-mix(in oklab, var(--foreground) 11%, var(--card))";
}

const signed = (v: number, format: unknown) => `${v > 0 ? "+" : "−"}${fmt(Math.abs(v), format)}`;
const share = (part: number, whole: number) => fmt(whole ? part / whole : 0, "percent");

function Sizes({ model, root, title, format, height, select, chosen, setChosen }: { model: SizeModel; root: SizeNode; title?: string; format: unknown; height?: number; select: boolean; chosen: string[]; setChosen: (v: string[]) => void }) {
  const { palette } = useEnv();
  const [box, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState(root.path);
  const [hover, setHover] = useState<SizeNode | null>(null);
  const trail = trailTo(root, at);
  const here = trail[trail.length - 1];
  const map = useRef<HTMLDivElement | null>(null);
  const phone = width > 0 && width < PHONE;
  const H = Math.max(160, Math.min(720, height ?? (phone ? 260 : 320)));
  const go = (path: string) => {
    setAt(path);
    setHover(null);
    // The box that was opened is gone; focus stays in the map so the keyboard can go on.
    requestAnimationFrame(() => map.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus({ preventScroll: true }));
  };
  const enter = (n: SizeNode) => go(through(n).node.path);
  const up = () => {
    const back = trail.slice(0, -1);
    const stop = back.filter((n, k) => k === 0 || n.children.length > 1).pop();
    if (stop) go(stop.path);
  };
  const inherited = trail.map((n) => n.group).filter(Boolean).pop();
  const picked = chosenTotal(root, chosen);
  const list = phone || select;
  const readout = hover ?? here;

  return (
    <div ref={box} className="min-w-0">
      {model.problems.length ? (
        <div className="mb-2">
          <Problems list={model.problems} what="<Treemap>" />
        </div>
      ) : null}
      {title ? <div className="mb-1 min-w-0 break-words text-[13.5px] font-semibold">{title}</div> : null}
      <div className="mb-1.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-4">
        <nav aria-label="Where you are" className="flex min-w-0 flex-wrap items-center gap-0.5 text-[12.5px]">
          {trail.map((n, k) => {
            const label = n.name || (k === 0 ? "All" : n.path);
            return (
              <span key={n.path} className="inline-flex min-w-0 items-center gap-0.5">
                {k ? <Glyph name="chevron-right" size={12} className="text-muted-foreground" /> : null}
                {k === trail.length - 1 ? (
                  <span aria-current="location" className="min-w-0 break-all px-0.5 py-0.5 font-medium">
                    {label}
                  </span>
                ) : (
                  <button type="button" onClick={() => go(n.path)} className={cn("iris-hit min-w-0 break-all rounded px-0.5 py-0.5 text-left text-muted-foreground hover:text-foreground", FOCUS)}>
                    {label}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
        {/* The box under the pointer, or the folder itself. */}
        <div className="flex min-h-5 min-w-0 flex-wrap items-baseline gap-x-2 text-[12.5px] tabular-nums" aria-live="off">
          {hover ? <span className="min-w-0 break-all">{here.path && hover.path.startsWith(`${here.path}/`) && !hover.rest ? hover.path.slice(here.path.length + 1) : hover.rest ? hover.name : hover.path}</span> : null}
          <span className={hover ? "text-muted-foreground" : ""}>{fmt(readout.size, format)}</span>
          {hover ? <span className="text-muted-foreground">{share(hover.size, here.size)}</span> : trail.length > 1 ? <span className="text-muted-foreground">{share(here.size, root.size)} of everything</span> : null}
          {readout.change ? <span style={{ color: readout.change > 0 ? palette.tone.bad : palette.tone.good }}>{signed(readout.change, format)}</span> : null}
          {readout.group && model.groups.length ? <span className="text-muted-foreground">{readout.group}</span> : null}
          {readout.note ? <span className="min-w-0 break-words text-muted-foreground">{readout.note}</span> : null}
        </div>
      </div>
      <div
        ref={map}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if ((e.key === "Backspace" || e.key === "Escape") && trail.length > 1) {
            e.preventDefault();
            e.stopPropagation();
            up();
          }
        }}
      >
        {width > 0 ? <Boxes here={here} width={width} height={H} model={model} palette={palette} group={inherited} format={format} select={select} chosen={chosen} onChoose={(p) => setChosen(toggleChosen(chosen, p))} onOpen={enter} hovered={hover} onHover={setHover} /> : <Shimmer className="h-64" />}
      </div>
      <Legend model={model} palette={palette} />
      {/* Beside the map on a wide card the list would only repeat it, so there it is for screen readers alone. */}
      <div className={list ? "mt-3" : "sr-only"}>
        <Ranked key={here.path} here={here} format={format} select={select} chosen={chosen} onChoose={(p) => setChosen(toggleChosen(chosen, p))} onOpen={enter} model={model} quiet={!list} />
      </div>
      {select ? (
        <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2.5 text-[13px]">
          <span className="min-w-0 flex-1 tabular-nums" aria-live="polite">
            {picked.paths.length ? (
              <>
                <span className="font-medium">{fmt(picked.size, format)}</span> in {picked.paths.length.toLocaleString("en-US")} chosen <span className="text-muted-foreground">{share(picked.size, root.size)} of everything</span>
              </>
            ) : (
              <span className="text-muted-foreground">Nothing chosen</span>
            )}
          </span>
          {chosen.length ? (
            <button type="button" onClick={() => setChosen([])} className={cn("iris-hit rounded-full px-2.5 py-1 text-[12.5px] text-muted-foreground ring-1 ring-border hover:bg-state-hover hover:text-foreground", FOCUS)}>
              Clear
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface Tile extends Box {
  /** Folder whose boxes are drawn inside it. */
  open: boolean;
  /** A box inside another; the outer one takes the click. */
  inner: boolean;
  group?: string;
}

function Boxes({ here, width, height, model, palette, group, format, select, chosen, onChoose, onOpen, hovered, onHover }: { here: SizeNode; width: number; height: number; model: SizeModel; palette: Palette; group?: string; format: unknown; select: boolean; chosen: string[]; onChoose: (path: string) => void; onOpen: (n: SizeNode) => void; hovered: SizeNode | null; onHover: (n: SizeNode | null) => void }) {
  const tiles = useMemo(() => {
    const out: Tile[] = [];
    const nodes = here.children.length ? drawable(here, width * height, 420, 60) : [here];
    for (const b of squarify(nodes, 0, 0, width, height)) {
      const open = b.node.children.length > 0 && b.w > 84 && b.h > 58;
      const g = b.node.group ?? group;
      out.push({ ...b, open, inner: false, group: g });
      if (!open) continue;
      const w = b.w - PAD * 2 - 2;
      const h = b.h - HEAD_H - PAD - 2;
      for (const c of squarify(drawable(through(b.node).node, w * h, 260, 40), b.x + PAD, b.y + HEAD_H, w, h)) out.push({ ...c, open: false, inner: true, group: c.node.group ?? g });
    }
    return out;
  }, [here, width, height, group]);
  const outer = tiles.filter((t) => !t.inner);
  const roving = useRovingGroup({ count: outer.length, orientation: "both" });
  let k = -1;
  return (
    <div className="relative overflow-hidden rounded-[10px]" style={{ height }} role="group" aria-label={`${here.name || "Everything"}, ${fmt(here.size, format)}, as boxes. Arrow keys move, Enter opens a folder, Escape goes back.`} onKeyDown={roving.group.onKeyDown}>
      {tiles.map((t) => {
        const n = t.node;
        const name = through(n).name;
        const lines = Math.floor((t.h - 6) / 14);
        const label = t.open ? fitLabel(name, t.w - 14, 1, measure) : fitLabel(name, t.w - 14, lines, measure);
        const size = fmt(n.size, format);
        const showSize = t.open ? label && measure(name) + measure(size) + 22 < t.w : label && label.length < lines && measure(size) < t.w - 14;
        const state = select && !n.rest && n !== here ? chosenState(chosen, n.path) : "no";
        // A chosen folder marks itself; the boxes inside it stay plain.
        const pick = t.inner && state === "inside" ? "no" : state;
        const inside = (
          <>
            {label ? (
              <span className={cn("pointer-events-none absolute min-w-0 whitespace-nowrap text-[11.5px] font-medium", t.open && "flex items-baseline gap-1.5")} style={{ lineHeight: "14px", left: 6, right: 6, top: 3 }}>
                {label.map((l, i) => (
                  <span key={i} className="block">
                    {l}
                  </span>
                ))}
                {showSize ? <span className="block font-normal tabular-nums opacity-70">{size}</span> : null}
              </span>
            ) : null}
            {pick !== "no" && t.w > 20 && t.h > 20 ? (
              <span className="pointer-events-none absolute right-1 grid size-4 place-items-center rounded-full bg-foreground text-background" style={t.open ? { top: 2 } : { bottom: 4 }}>
                <Glyph name={pick === "some" ? "minus" : "check"} size={11} />
              </span>
            ) : null}
          </>
        );
        const style = {
          left: t.x + 1,
          top: t.y + 1,
          width: Math.max(1, t.w - 2),
          height: Math.max(1, t.h - 2),
          background: t.open ? "color-mix(in oklab, var(--muted-foreground) 9%, var(--card))" : fillOf(n, model, palette, t.group),
          boxShadow: pick === "yes" || pick === "inside" ? "inset 0 0 0 2px var(--foreground)" : hovered === n ? "inset 0 0 0 1px color-mix(in oklab, var(--foreground) 45%, transparent)" : undefined,
        };
        const cls = "absolute overflow-hidden rounded-[5px] text-left";
        // Boxes inside a folder are part of its picture: they answer the pointer, the folder answers the click.
        if (t.inner) return <span key={`i:${n.path}`} aria-hidden className={cls} style={{ ...style, pointerEvents: "auto", cursor: "pointer" }} onPointerEnter={() => onHover(n)} onClick={() => outerOf(outer, t) && onOpen(outerOf(outer, t)!.node)}>{inside}</span>;
        const index = ++k;
        const can = n.children.length > 0 && n !== here;
        const choose = select && !can && !n.rest && n !== here;
        return (
          <button
            key={n.path}
            type="button"
            {...roving.item(index)}
            onFocus={() => (roving.item(index).onFocus(), onHover(n))}
            onPointerEnter={() => onHover(n)}
            onClick={() => (can ? onOpen(n) : choose ? onChoose(n.path) : onHover(n))}
            aria-label={`${name || "Everything"}, ${size}, ${share(n.size, here.size)}${n.change ? `, ${signed(n.change, format)}` : ""}${can ? ", folder" : ""}${pick === "yes" || pick === "inside" ? ", chosen" : ""}`}
            aria-pressed={choose ? pick !== "no" : undefined}
            className={cn(cls, can || choose ? "cursor-pointer" : "cursor-default", "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--iris-accent)]")}
            style={style}
          >
            {inside}
          </button>
        );
      })}
    </div>
  );
}

function outerOf(outer: Tile[], t: Tile): Tile | undefined {
  return outer.find((o) => t.x >= o.x && t.y >= o.y && t.x < o.x + o.w && t.y < o.y + o.h);
}

function Legend({ model, palette }: { model: SizeModel; palette: Palette }) {
  if (!model.changes && !model.groups.length) return null;
  const items = model.changes
    ? [
        { label: "Grew", color: palette.tone.bad },
        { label: "Shrank", color: palette.tone.good },
        { label: "Same", color: "var(--muted-foreground)" },
      ]
    : model.groups.slice(0, 10).map((g, k) => ({ label: g, color: palette.series[k % palette.series.length] }));
  return (
    <div className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-[11.5px] text-muted-foreground">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: tint(i.color, 55) }} />
          {i.label}
        </span>
      ))}
      {model.groups.length > 10 && !model.changes ? <span>and {model.groups.length - 10} more</span> : null}
    </div>
  );
}

function Ranked({ here, format, select, chosen, onChoose, onOpen, model, quiet }: { here: SizeNode; format: unknown; select: boolean; chosen: string[]; onChoose: (p: string) => void; onOpen: (n: SizeNode) => void; model: SizeModel; quiet: boolean }) {
  const { palette } = useEnv();
  const [cap, setCap] = useState(LIST_CAP);
  const shown = here.children.slice(0, cap);
  const top = here.children[0]?.size || 1;
  if (!here.children.length) return null;
  return (
    <>
      <ul className="min-w-0" aria-label={`In ${here.name || "everything"}, largest first`}>
        {shown.map((n) => {
          const state = select && !n.rest ? chosenState(chosen, n.path) : "no";
          const body = (
            <>
              <span className="flex min-w-0 items-baseline gap-2">
                <span className={cn("min-w-0 flex-1 break-words text-[13px] [overflow-wrap:anywhere]", n.rest && "text-muted-foreground")}>{through(n).name}</span>
                {n.change ? (
                  <span className="shrink-0 text-[12px] tabular-nums" style={{ color: n.change > 0 ? palette.tone.bad : palette.tone.good }}>
                    {signed(n.change, format)}
                  </span>
                ) : null}
                <span className="shrink-0 text-[12.5px] tabular-nums">{fmt(n.size, format)}</span>
                <span className="w-9 shrink-0 text-right text-[12px] tabular-nums text-muted-foreground">{share(n.size, here.size)}</span>
              </span>
              <span className="mt-1 block h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                <span className="block h-full rounded-full" style={{ width: `${Math.max(0.5, (n.size / top) * 100)}%`, background: "color-mix(in oklab, var(--foreground) 45%, transparent)" }} />
              </span>
            </>
          );
          const open = n.children.length > 0;
          return (
            <li key={n.path} className="flex min-w-0 items-center gap-1">
              {select ? (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={state === "some" ? "mixed" : state !== "no"}
                  aria-label={`Choose ${n.name}, ${fmt(n.size, format)}`}
                  disabled={n.rest || state === "inside"}
                  onClick={() => onChoose(n.path)}
                  className={cn("grid size-10 shrink-0 place-items-center rounded-md disabled:opacity-40", FOCUS)}
                >
                  <span className={cn("grid size-4 place-items-center rounded-[5px]", state === "no" ? "ring-1 ring-inset ring-border" : "bg-foreground text-background")}>{state !== "no" ? <Glyph name={state === "some" ? "minus" : "check"} size={12} /> : null}</span>
                </button>
              ) : null}
              {open ? (
                <button type="button" tabIndex={quiet ? -1 : undefined} onClick={() => onOpen(n)} aria-label={`Open ${n.name}, ${fmt(n.size, format)}, ${share(n.size, here.size)}`} style={{ minHeight: 40 }} className={cn("flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 text-left hover:bg-state-hover", FOCUS)}>
                  <span className="block min-w-0 flex-1">{body}</span>
                  <Glyph name="chevron-right" size={13} className="text-muted-foreground" />
                </button>
              ) : (
                <div style={{ minHeight: 40 }} className="flex min-w-0 flex-1 items-center gap-1.5 py-1">
                  <span className="block min-w-0 flex-1">{body}</span>
                  <span className="w-[13px] shrink-0" />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {here.children.length > cap ? (
        <button type="button" tabIndex={quiet ? -1 : undefined} onClick={() => setCap(cap + 100)} className={cn("iris-hit mt-1 rounded-md px-1 text-[12px] text-muted-foreground hover:text-foreground", FOCUS)}>
          Show {Math.min(100, here.children.length - cap).toLocaleString("en-US")} more of {(here.children.length - cap).toLocaleString("en-US")} smaller
        </button>
      ) : null}
    </>
  );
}
