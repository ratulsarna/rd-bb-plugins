// ScreenFlow (chunk "apps"): screenshots as steps with labeled arrows, read left to right. A
// straight journey wraps into rows; one with branches gets a lane per branch; a narrow card reads
// top to bottom. Images load, frame and open as Screens' do.

import { Glyph, InlineError, OpenImage, Shimmer, cn, str, useLoadedImages, useWidth } from "@iris/ui";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { isPendingValue } from "../../core/evaluate";
import type { GalleryImage } from "../../core/media";
import { type FlowLink, type FlowModel, type FlowStep, isLinear, layoutFlow, readFlow } from "../../core/screenflow";
import type { ViewProps } from "../../ui/render";
import { FOCUS, Nothing } from "../agents-kit";

type Loaded = ReturnType<typeof useLoadedImages>[number];

/** Room between two frames for an arrow and its label. */
const GUTTER = 76;
/** Between rows, where a wrapped arrow runs. */
const ROW_GAP = 34;
const NARROW = 520;

export function ScreenFlowView({ props }: ViewProps) {
  const pending = isPendingValue(props.steps);
  const [ref, width] = useWidth<HTMLDivElement>();
  const m = useMemo(() => (pending ? null : readFlow(props.steps)), [pending, props.steps]);
  const steps = m?.steps ?? [];
  const states = useLoadedImages(steps.flatMap((s) => (s.src ? [s.src] : [])));
  const images: (GalleryImage | null)[] = useMemo(() => steps.map((s, k) => (s.src ? { src: s.src, alt: s.title, caption: [`${k + 1}. ${s.title}`, s.note].filter(Boolean).join(" · ") } : null)), [m]);
  const wideShots = useLandscape(states, props.shape);
  if (!m) return <Shimmer className="h-64 w-full" />;
  if (!steps.length) return m.problems.length ? <InlineError error={new Error(m.problems[0])} context="<ScreenFlow>" /> : <Nothing>No screens in this flow</Nothing>;
  let at = 0;
  const shots = steps.map((s, k): Shot => ({ step: s, n: k + 1, state: s.src ? states[at++] : null, image: images[k] }));
  const own = images.filter((i): i is GalleryImage => !!i);
  const missing = shots.filter((s) => !s.step.src || s.state?.status === "error").length;
  const branches = new Set(m.links.filter((l) => !l.back && m.links.some((x) => x !== l && !x.back && x.from === l.from)).map((l) => l.from)).size;
  const facts = [`${steps.length} ${steps.length === 1 ? "screen" : "screens"}`, branches ? `${branches} ${branches === 1 ? "branch" : "branches"}` : null, missing ? `${missing} missing` : null, m.more ? `${m.more} more not shown` : null].filter(Boolean);
  return (
    <div ref={ref} className="min-w-0">
      {m.problems.length ? <InlineError error={new Error(m.problems[0])} context="<ScreenFlow>" /> : null}
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className="min-w-0 text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">{str(props.title)}</span>
        <span className="tabular-nums">{facts.join(" · ")}</span>
      </div>
      {width === 0 ? <div style={{ height: 240 }} /> : width < NARROW ? <Down shots={shots} m={m} own={own} wide={wideShots} /> : <Across shots={shots} m={m} own={own} wide={wideShots} width={width} />}
    </div>
  );
}

interface Shot {
  step: FlowStep;
  n: number;
  state: Loaded | null;
  image: GalleryImage | null;
}

/** Whether the shots are wider than tall (web pages, desktop windows), read from the first one that loads. */
function useLandscape(states: Loaded[], shape: unknown): boolean {
  const [wide, setWide] = useState(false);
  const first = states.find((s) => s.status === "ok");
  const url = first?.status === "ok" ? first.url : null;
  const asked = shape === "landscape" ? true : shape === "portrait" ? false : null;
  useEffect(() => {
    if (!url || asked !== null) return;
    let live = true;
    const im = new Image();
    im.onload = () => live && setWide(im.naturalWidth > im.naturalHeight * 1.1);
    im.src = url;
    return () => {
      live = false;
    };
  }, [url, asked]);
  return asked ?? wide;
}

function Frame({ shot, own, height }: { shot: Shot; own: GalleryImage[]; height: number }) {
  const { step, state, image } = shot;
  if (!image || !state || state.status === "error")
    return (
      <div className="grid w-full place-items-center rounded-lg border border-dashed border-border px-2 text-center text-xs text-muted-foreground [overflow-wrap:anywhere]" style={{ height }}>
        {image && state?.status === "error" ? `Missing: ${state.error}` : "Missing"}
      </div>
    );
  return (
    <OpenImage image={image} own={own} className="block w-full">
      <span className="block w-full overflow-hidden rounded-lg bg-muted ring-1 ring-border" style={{ height }}>
        {state.status === "ok" ? <img src={state.url} alt={step.title} className="block size-full object-contain p-1.5" /> : <Shimmer className="size-full" />}
      </span>
    </OpenImage>
  );
}

const clamp = (lines: number): CSSProperties => ({ display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" });

/** Left to right on a grid, the arrows drawn between the frames. */
function Across({ shots, m, own, wide, width }: { shots: Shot[]; m: FlowModel; own: GalleryImage[]; wide: boolean; width: number }) {
  const linear = isLinear(m);
  const min = wide ? 156 : 124;
  const max = wide ? 260 : 168;
  const fit = (cols: number, side: number) => (width - side * 2 - GUTTER * (cols - 1)) / cols;
  const flow = useMemo(() => (linear ? null : layoutFlow(m)), [linear, m]);
  const wraps = linear && fit(shots.length, 0) < min;
  const side = wraps ? 14 : 0;
  let cols = flow ? flow.cols : shots.length;
  if (wraps) while (cols > 1 && fit(cols, side) < min) cols--;
  // Rows of four and one read worse than three and two.
  if (wraps) while (cols > 2 && shots.length % cols === 1 && Math.ceil(shots.length / (cols - 1)) === Math.ceil(shots.length / cols)) cols--;
  const w = Math.round(Math.max(min, Math.min(max, fit(cols, side))));
  const h = Math.round(wide ? w * 0.68 : Math.max(192, w * 1.45));
  const notes = shots.some((s) => s.step.note);
  const words = 24 + 18 * 2 + (notes ? 34 : 0);
  const pitch = h + words + ROW_GAP;
  const cell = (k: number) => (flow ? flow.cells[k] : { col: k % cols, lane: Math.floor(k / cols) });
  const x = (col: number) => side + col * (w + GUTTER);
  const y = (lane: number) => lane * pitch;
  const lanes = flow ? flow.lanes : Math.ceil(shots.length / cols);
  const full = x(cols - 1) + w + side;
  const back = m.links.filter((l) => l.back);
  return (
    <>
      {/* Only a flow with more columns than fit scrolls, inside its own box. */}
      <div className={cn("max-w-full", full > width && "overflow-x-auto pb-2", FOCUS)} tabIndex={full > width ? 0 : undefined} role={full > width ? "group" : undefined} aria-label={full > width ? "The flow, scrolls sideways" : undefined}>
        <div className="relative" style={{ width: full, height: lanes * pitch - ROW_GAP }}>
          <svg aria-hidden width={full} height={lanes * pitch - ROW_GAP} className="pointer-events-none absolute left-0 top-0 text-muted-foreground" style={{ overflow: "visible" }}>
            {m.links.map((l, k) => (l.back ? null : <Arrow key={k} d={route(l)} />))}
          </svg>
          {m.links.map((l, k) => (l.back || !l.label ? null : <ArrowLabel key={k} text={l.label} {...labelSpot(l)} />))}
          <ol className="contents">
            {shots.map((s, k) => {
              const c = cell(k);
              return (
                <li key={k} className="absolute" style={{ left: x(c.col), top: y(c.lane), width: w }}>
                  <Frame shot={s} own={own} height={h} />
                  <div className="mt-1.5 text-[13px] font-medium leading-snug" style={clamp(2)} title={s.step.title}>
                    <span className="tabular-nums text-muted-foreground">{s.n}</span> {s.step.title}
                  </div>
                  {s.step.note ? (
                    <div className="mt-0.5 text-xs leading-snug text-muted-foreground" style={clamp(2)} title={s.step.note}>
                      {s.step.note}
                    </div>
                  ) : null}
                  <span className="sr-only">{outgoing(m, k)}</span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      {back.length ? (
        <ul className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
          {back.map((l, k) => (
            <li key={k} className="flex items-start gap-1.5">
              <Glyph name="arrow-left" size={13} className="mt-px" />
              <span className="min-w-0">
                {l.from + 1} {m.steps[l.from].title} goes back to {l.to + 1} {m.steps[l.to].title}
                {l.label ? `: ${l.label}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );

  function wrapsRow(l: FlowLink) {
    return !flow && cell(l.from).lane !== cell(l.to).lane;
  }
  function route(l: FlowLink): string {
    const a = cell(l.from);
    const b = cell(l.to);
    const y1 = y(a.lane) + h / 2;
    const y2 = y(b.lane) + h / 2;
    const x1 = x(a.col) + w + 5;
    const x2 = x(b.col) - 5;
    if (wrapsRow(l)) {
      // Out on the right, along the gap between the rows, in on the left.
      const gap = y(b.lane) - ROW_GAP / 2;
      return corner([[x1, y1], [full - 3, y1], [full - 3, gap], [3, gap], [3, y2], [x2, y2]]);
    }
    const lane = flow?.via.get(l) ?? b.lane;
    const mid = y(lane) + h / 2;
    const out = x(a.col) + w + 16;
    const into = x(b.col) - 20;
    return corner([[x1, y1], ...(mid !== y1 ? [[out, y1], [out, mid]] : []), ...(mid !== y2 ? [[into, mid], [into, y2]] : []), [x2, y2]] as [number, number][]);
  }
  function labelSpot(l: FlowLink): { left: number; top: number; width: number; center: boolean } {
    const a = cell(l.from);
    const b = cell(l.to);
    if (wrapsRow(l)) return { left: 12, top: y(b.lane) - ROW_GAP / 2, width: full - 24, center: false };
    const lane = flow?.via.get(l) ?? b.lane;
    const bent = lane !== a.lane;
    return { left: x(a.col) + w + (bent ? 20 : 6), top: y(lane) + h / 2, width: GUTTER - (bent ? 26 : 14), center: true };
  }
}

/** A path through points with small round corners. */
function corner(p: [number, number][]): string {
  let d = `M${p[0][0]} ${p[0][1]}`;
  for (let i = 1; i < p.length; i++) {
    const [x, y] = p[i];
    const next = p[i + 1];
    if (!next) return `${d}L${x} ${y}`;
    const [px, py] = p[i - 1];
    const r = Math.min(7, Math.hypot(x - px, y - py) / 2, Math.hypot(next[0] - x, next[1] - y) / 2);
    const from = [x - Math.sign(x - px) * r, y - Math.sign(y - py) * r];
    const to = [x + Math.sign(next[0] - x) * r, y + Math.sign(next[1] - y) * r];
    d += `L${from[0]} ${from[1]}Q${x} ${y} ${to[0]} ${to[1]}`;
  }
  return d;
}

/** Every route ends running right, so its head is two strokes at the last point. */
function Arrow({ d }: { d: string }) {
  const [x, y] = d.slice(d.lastIndexOf("L") + 1).split(" ").map(Number);
  return (
    <g fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
      <path d={`M${x - 4.5} ${y - 4}L${x} ${y}L${x - 4.5} ${y + 4}`} />
    </g>
  );
}

/** Words on the line's upper side, where they never cross it. */
function ArrowLabel({ text, left, top, width, center }: { text: string; left: number; top: number; width: number; center: boolean }) {
  return (
    <span aria-hidden title={text} className={cn("absolute text-[11.5px] leading-tight text-muted-foreground", center && "text-center")} style={center ? { left, width, bottom: `calc(100% - ${top - 6}px)`, overflowWrap: "anywhere" } : { left, maxWidth: width, top, transform: "translateY(-50%)", background: "var(--card)", padding: "0 6px" }}>
      {text}
    </span>
  );
}

const outgoing = (m: FlowModel, k: number) =>
  m.links
    .filter((l) => l.from === k)
    .map((l) => `${l.label ? `${l.label}, ` : ""}${l.back ? "back to" : "leads to"} ${l.to + 1} ${m.steps[l.to].title}.`)
    .join(" ");

/** Top to bottom: each screen beside its words, then where it leads. */
function Down({ shots, m, own, wide }: { shots: Shot[]; m: FlowModel; own: GalleryImage[]; wide: boolean }) {
  return (
    <ol className="flex flex-col">
      {shots.map((s, k) => {
        const out = m.links.filter((l) => l.from === k);
        const plain = out.length === 1 && out[0].to === k + 1;
        return (
          <li key={k} className="min-w-0">
            <div className={cn("flex min-w-0 gap-3", wide ? "flex-col" : "items-center")}>
              <div className="shrink-0" style={{ width: wide ? "100%" : 116 }}>
                <Frame shot={s} own={own} height={wide ? 180 : 168} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium leading-snug [overflow-wrap:anywhere]">
                  <span className="tabular-nums text-muted-foreground">{s.n}</span> {s.step.title}
                </div>
                {s.step.note ? <div className="mt-0.5 text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">{s.step.note}</div> : null}
              </div>
            </div>
            {out.length ? (
              <ul className="flex flex-col gap-1 py-2.5 text-xs text-muted-foreground" style={{ paddingLeft: wide ? 0 : 51 }}>
                {out.map((l, i) => (
                  <li key={i} className="flex min-w-0 items-start gap-2">
                    <Glyph name={l.back ? "arrow-left" : plain ? "arrow-down" : "corner-down-right"} size={14} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {plain ? l.label : `${l.label ? `${l.label}: ` : ""}${l.back ? "back to " : ""}${l.to + 1} ${m.steps[l.to].title}`}
                      {plain && !l.label ? <span className="sr-only">then</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : k < shots.length - 1 ? (
              <div className="py-2.5 text-xs text-muted-foreground" style={{ paddingLeft: wide ? 0 : 51 }}>
                Ends here
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
