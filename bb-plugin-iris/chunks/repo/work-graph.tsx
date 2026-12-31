// WorkGraph (chunk "repo"): tasks and what they wait on. Wide cards draw the graph left to right in
// layers; phones and long lists get the same facts as groups (ready now, running, blocked, done).
// Math lives in core/workgraph.ts, the layered layout is Graph's (chunks/graph.ts).

import { Glyph, Shimmer, cn, str, useEnv, useRovingGroup, useWidth } from "@iris/ui";
import { useId, useMemo, useState, type CSSProperties } from "react";
import { isPendingValue, signature } from "../../core/evaluate";
import { type WorkModel, type WorkState, type WorkTask, chainOf, countStates, formatSize, listWords, normalizeWork, sizeOf } from "../../core/workgraph";
import type { ViewProps } from "../../ui/render";
import { Chevron, FOCUS, Nothing, tint } from "../agents-kit";
import { Problems } from "../codework-kit";
import { lineCount } from "./measure";
import { layered } from "../graph";

/** Past this many tasks a drawing is a tangle; the list says it better. */
const MAX_DRAWN = 40;
const MIN_DRAW_WIDTH = 560;
const GROUP_CAP = 40;

type Palette = ReturnType<typeof useEnv>["palette"];

const ICON: Record<WorkState, string> = { ready: "circle-play", running: "loader", blocked: "lock", failed: "octagon-alert", done: "circle-check" };
const HEADING: Record<WorkState, string> = { ready: "Ready now", running: "Running", failed: "Failed", blocked: "Blocked", done: "Done" };
const LIST_ORDER: WorkState[] = ["ready", "running", "failed", "blocked", "done"];

function stateColor(palette: Palette, s: WorkState): string {
  if (s === "failed") return palette.tone.bad;
  if (s === "done") return palette.tone.good;
  if (s === "blocked") return "var(--muted-foreground)";
  return palette.accent;
}

export function WorkGraphView({ props }: ViewProps) {
  const pending = isPendingValue(props.tasks) || (Array.isArray(props.tasks) && props.tasks.some(isPendingValue));
  const unit = str(props.unit) ?? "h";
  const key = pending ? "" : signature([props.tasks, unit]);
  const model = useMemo(() => (pending ? null : normalizeWork(props.tasks, unit)), [key, pending]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!model) return <Shimmer className="h-64" />;
  if (!model.tasks.length) return model.problems.length && props.tasks != null && !Array.isArray(props.tasks) ? <Problems list={model.problems} what="<WorkGraph>" /> : <Nothing>No tasks yet</Nothing>;
  return <WorkCard model={model} title={str(props.title)} asList={props.view === "list"} />;
}

function WorkCard({ model, title, asList }: { model: WorkModel; title?: string; asList: boolean }) {
  const { palette } = useEnv();
  const [box, width] = useWidth<HTMLDivElement>();
  const [picked, setPicked] = useState<string | null>(null);
  const [showChain, setShowChain] = useState(false);
  const counts = countStates(model.tasks);
  const chosen = picked ? (model.byId.get(picked) ?? null) : null;
  const lit = useMemo(() => (chosen ? chainOf(model.byId, chosen.id) : showChain ? new Set(model.chain) : null), [model, chosen, showChain]);
  const list = asList || width < MIN_DRAW_WIDTH || model.tasks.length > MAX_DRAWN;
  const pick = (id: string) => {
    setPicked((p) => (p === id ? null : id));
    setShowChain(false);
  };
  const drawnProblems = model.problems.filter((p) => !/^showing "/.test(p));
  const corrected = model.problems.filter((p) => /^showing "/.test(p));

  return (
    <div ref={box} className="min-w-0">
      {drawnProblems.length ? (
        <div className="mb-2">
          {drawnProblems.slice(0, 4).map((p) => (
            <Problems key={p} list={[p]} what="<WorkGraph>" />
          ))}
          {drawnProblems.length > 4 ? <Problems list={[`${drawnProblems.length - 4} more like these`]} what="<WorkGraph>" /> : null}
        </div>
      ) : null}
      <div className="mb-2.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        {title ? <span className="min-w-0 break-words text-[13.5px] font-semibold">{title}</span> : null}
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[12px] tabular-nums text-muted-foreground">
          {LIST_ORDER.filter((s) => counts[s]).map((s) => (
            <span key={s} className="inline-flex items-center gap-1">
              <Glyph name={ICON[s]} size={13} color={stateColor(palette, s)} />
              {counts[s].toLocaleString("en-US")} {s === "ready" ? "ready now" : s}
            </span>
          ))}
        </span>
      </div>
      {/* Until the card knows its width it draws nothing, so a phone never flashes the graph. */}
      {width === 0 ? (
        <Shimmer className="h-48" />
      ) : list ? (
        <WorkList model={model} lit={lit} picked={picked} onPick={pick} />
      ) : (
        <>
          <Drawing model={model} width={width} lit={lit} picked={picked} onPick={pick} chainShown={showChain} />
          {chosen ? <Detail task={chosen} model={model} onPick={setPicked} onClose={() => setPicked(null)} className="mt-2 rounded-[10px] bg-muted/40 px-3 py-2.5" /> : null}
        </>
      )}
      <ChainLine model={model} on={showChain} onToggle={() => (setShowChain(!showChain), setPicked(null))} />
      {corrected.length ? (
        <p className="mt-2 text-[12px] leading-snug text-muted-foreground">
          {corrected
            .slice(0, 3)
            .map((c) => `${c[0].toUpperCase()}${c.slice(1)}.`)
            .join(" ")}
        </p>
      ) : null}
    </div>
  );
}

/** The longest chain left, in words, and a switch that lights it. */
function ChainLine({ model, on, onToggle }: { model: WorkModel; on: boolean; onToggle: () => void }) {
  if (model.chain.length < 2) return null;
  const size = model.chainSize != null ? `${model.chainUpTo ? "up to " : ""}${formatSize(model.chainSize, model.unit)}` : null;
  const names = model.chain.map((id) => model.byId.get(id)!.title);
  const shown = names.length > 8 ? [...names.slice(0, 4), `${names.length - 7} more`, ...names.slice(-3)] : names;
  return (
    <button type="button" onClick={onToggle} aria-pressed={on} className={cn("iris-hit mt-2.5 flex w-full min-w-0 items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-state-hover", on && "bg-state-hover", FOCUS)}>
      <Glyph name="route" size={14} className="mt-0.5 text-muted-foreground" />
      <span className="min-w-0 break-words leading-snug">
        <span className="font-medium">Longest chain left: {size ?? `${model.chain.length} tasks`}</span>
        {size && model.chainUnsized ? <span className="text-muted-foreground"> plus {model.chainUnsized === 1 ? "1 task" : `${model.chainUnsized} tasks`} without an estimate</span> : null}
        <span className="text-muted-foreground"> · {shown.join(" → ")}</span>
      </span>
    </button>
  );
}

// ---------- the drawing ----------

/** Room between layers when they all fit, and when the drawing scrolls anyway. */
const GAP_X = 28;
const GAP_WIDE = 48;
const NODE_W = 118;
const LINE_H = 17;

function depthOf(model: WorkModel): number {
  const depth = new Map<string, number>();
  let left = [...model.tasks];
  let deepest = 1;
  // Each pass places what has all its parents placed; a circle ends it.
  for (let pass = 0; left.length && pass <= model.tasks.length; pass++) {
    const next: WorkTask[] = [];
    for (const t of left) {
      if (t.after.every((id) => depth.has(id))) {
        const d = 1 + Math.max(0, ...t.after.map((id) => depth.get(id)!));
        depth.set(t.id, d);
        deepest = Math.max(deepest, d);
      } else next.push(t);
    }
    if (next.length === left.length) return deepest + 1;
    left = next;
  }
  return deepest;
}

function Drawing({ model, width, lit, picked, onPick, chainShown }: { model: WorkModel; width: number; lit: Set<string> | null; picked: string | null; onPick: (id: string) => void; chainShown: boolean }) {
  const { palette } = useEnv();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const layers = useMemo(() => depthOf(model), [model]);
  // Boxes share the width between the layers; past what is legible the drawing scrolls inside its own frame.
  const room = Math.floor((width - 4 - (layers - 1) * GAP_X) / layers);
  const nodeW = room < NODE_W ? 148 : Math.min(196, room);
  const gap = room < NODE_W ? GAP_WIDE : GAP_X;
  const layout = useMemo(() => {
    const nodes = model.tasks.map((t) => ({ id: t.id, width: nodeW, height: 17 + lineCount(t.title, nodeW - 39, 12.5) * LINE_H + 17 }));
    const edges = model.tasks.flatMap((t) => t.after.map((from) => ({ from, to: t.id })));
    return { nodes: new Map(nodes.map((n) => [n.id, n])), edges, at: layered(nodes, edges, "LR", { node: 12, rank: gap, margin: 2 }) };
  }, [model, nodeW, gap]);
  // Tab reaches the graph once; arrows walk it in reading order.
  const ordered = useMemo(() => [...model.tasks].sort((a, b) => layout.at.nodes[a.id].x - layout.at.nodes[b.id].x || layout.at.nodes[a.id].y - layout.at.nodes[b.id].y), [model, layout]);
  const roving = useRovingGroup({ count: ordered.length, active: picked ? ordered.findIndex((t) => t.id === picked) : null, orientation: "both" });
  const onChain = useMemo(() => new Set(model.chain.slice(1).map((id, k) => `${model.chain[k]}\n${id}`)), [model]);
  const w = Math.max(layout.at.width, 1);
  const inner = Math.max(w, width);
  const left = Math.max(0, (width - w) / 2);
  return (
    <div className="iris-scroll-x -mx-1 overflow-x-auto px-1 py-1">
      <div className="relative" style={{ width: inner, height: layout.at.height }} role="group" aria-label={`${model.tasks.length} tasks and what they wait on. Arrow keys move between tasks.`} onKeyDown={roving.group.onKeyDown}>
        <svg width={inner} height={layout.at.height} className="pointer-events-none absolute inset-0" aria-hidden>
          <defs>
            {["quiet", "strong"].map((k) => (
              <marker key={k} id={`${uid}-${k}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M1,1 L7,4 L1,7" fill="none" stroke={k === "strong" ? "var(--foreground)" : "var(--muted-foreground)"} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
            ))}
          </defs>
          <g transform={`translate(${left},0)`}>
            {layout.edges.map((e, k) => {
              const pts = layout.at.edges[k];
              if (!pts || pts.length < 2) return null;
              const critical = onChain.has(`${e.from}\n${e.to}`);
              const on = lit ? lit.has(e.from) && lit.has(e.to) && (!chainShown || critical) : false;
              const strong = on || (!lit && critical);
              const met = model.byId.get(e.from)!.state === "done";
              return <path key={k} d={wire(pts, layout.at.nodes[e.from], layout.at.nodes[e.to], nodeW)} fill="none" stroke={strong ? "var(--foreground)" : "var(--muted-foreground)"} strokeOpacity={lit && !on ? 0.15 : strong ? 0.75 : 0.5} strokeWidth={strong ? 1.8 : 1.2} strokeDasharray={met || strong ? undefined : "4 3"} markerEnd={`url(#${uid}-${strong ? "strong" : "quiet"})`} className="transition-opacity" />;
            })}
          </g>
        </svg>
        {ordered.map((t, k) => {
          const p = layout.at.nodes[t.id];
          const n = layout.nodes.get(t.id)!;
          const dim = lit != null && !lit.has(t.id);
          return <TaskBox key={t.id} task={t} unit={model.unit} style={{ left: left + p.x - n.width / 2, top: p.y - n.height / 2, width: n.width, height: n.height }} dim={dim} on={picked === t.id} color={stateColor(palette, t.state)} onClick={() => onPick(t.id)} roving={roving.item(k)} />;
        })}
      </div>
    </div>
  );
}

type Point = { x: number; y: number };

/** A line from the right side of one box to the left side of the next, level at every turn. */
function wire(pts: Point[], from: Point, to: Point, nodeW: number): string {
  const start = { x: from.x + nodeW / 2, y: from.y };
  const end = { x: to.x - nodeW / 2, y: to.y };
  // Inside a circle some lines run backward: those follow the layout's own points.
  if (end.x <= start.x) return pts.map((p, k) => `${k ? "L" : "M"}${p.x},${p.y}`).join("");
  // Between the boxes only the turns matter: where the height changes.
  const inner = pts.slice(1, -1).filter((p) => p.x > start.x + GAP_WIDE && p.x < end.x - GAP_WIDE);
  const turns = inner.filter((p, k) => !k || k === inner.length - 1 || Math.abs(p.y - inner[k - 1].y) > 1 || Math.abs(p.y - inner[k + 1].y) > 1);
  let d = `M${start.x},${start.y}`;
  let at = start;
  for (const p of [...turns, end]) {
    const mid = (at.x + p.x) / 2;
    d += `C${mid},${at.y} ${mid},${p.y} ${p.x},${p.y}`;
    at = p;
  }
  return d;
}

function meta(t: WorkTask, unit: string): string {
  return [t.word, t.owner, sizeOf(t, unit)].filter(Boolean).join(" · ");
}

function TaskBox({ task: t, unit, style, dim, on, color, onClick, roving }: { task: WorkTask; unit: string; style: CSSProperties; dim: boolean; on: boolean; color: string; onClick: () => void; roving: object }) {
  const ready = t.state === "ready";
  const strong = ready || t.state === "running" || t.state === "failed";
  return (
    <button
      type="button"
      {...roving}
      onClick={onClick}
      aria-pressed={on}
      aria-label={`${t.title}, ${meta(t, unit)}${t.waits.length ? `, waits on ${listWords(t.waits, 5)}` : ""}`}
      className={cn("absolute flex flex-col justify-center overflow-hidden rounded-[10px] bg-card px-2.5 text-left transition-opacity", FOCUS)}
      style={{ ...style, opacity: dim ? 0.35 : 1, background: ready ? `color-mix(in oklab, ${color} 9%, var(--card))` : "var(--card)", boxShadow: `inset 0 0 0 ${on ? 2 : 1}px ${on ? "var(--foreground)" : strong ? tint(color, 60) : "var(--border)"}` }}
    >
      <span className="flex min-w-0 items-start gap-1.5">
        <Glyph name={ICON[t.state]} size={13} color={color} className="mt-0.5" />
        <span className={cn("min-w-0 flex-1 text-[12.5px] font-medium [overflow-wrap:anywhere]", t.state === "done" && "text-muted-foreground")} style={{ lineHeight: `${LINE_H}px` }}>{t.title}</span>
      </span>
      <span className="mt-0.5 truncate text-[11px] tabular-nums text-muted-foreground" style={{ lineHeight: "15px", paddingLeft: 19 }}>{t.state === "failed" || t.state === "running" || (!t.owner && t.size == null) ? meta({ ...t, owner: undefined }, unit) : meta({ ...t, word: "" }, unit)}</span>
    </button>
  );
}

// ---------- detail ----------

function Detail({ task: t, model, onPick, onClose, className }: { task: WorkTask; model: WorkModel; onPick: (id: string) => void; onClose?: () => void; className?: string }) {
  const { palette } = useEnv();
  return (
    <div className={cn("min-w-0 text-[13px]", className)}>
      {onClose ? (
        <div className="flex min-w-0 items-start gap-2">
          <Glyph name={ICON[t.state]} size={14} color={stateColor(palette, t.state)} className="mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="break-words font-medium">{t.title}</div>
            <div className="text-[12px] text-muted-foreground">{[t.id !== t.title ? t.id : null, meta(t, model.unit)].filter(Boolean).join(" · ")}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close detail" className={cn("iris-hit grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-state-hover hover:text-foreground", FOCUS)}>
            <Glyph name="x" size={14} />
          </button>
        </div>
      ) : null}
      {t.note ? <p className="mt-1.5 whitespace-pre-wrap break-words leading-snug text-muted-foreground">{t.note}</p> : null}
      <Linked label="Waits on" ids={t.after} missing={t.missing} model={model} onPick={onPick} />
      <Linked label="Unblocks" ids={t.next} missing={[]} model={model} onPick={onPick} />
      {!t.after.length && !t.missing.length && !t.next.length ? <p className="mt-1.5 text-[12px] text-muted-foreground">Stands on its own: it waits on nothing and nothing waits on it.</p> : null}
    </div>
  );
}

function Linked({ label, ids, missing, model, onPick }: { label: string; ids: string[]; missing: string[]; model: WorkModel; onPick: (id: string) => void }) {
  const { palette } = useEnv();
  const [all, setAll] = useState(false);
  if (!ids.length && !missing.length) return null;
  const shown = all ? ids : ids.slice(0, 12);
  return (
    <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 text-[12px]">
      <span className="text-muted-foreground">{label}</span>
      {shown.map((id) => {
        const t = model.byId.get(id)!;
        return (
          <button key={id} type="button" onClick={() => onPick(id)} className={cn("iris-hit inline-flex min-w-0 items-center gap-1 rounded-full bg-card px-2 py-1 text-left leading-tight ring-1 ring-border hover:bg-state-hover", FOCUS)}>
            <Glyph name={ICON[t.state]} size={12} color={stateColor(palette, t.state)} />
            <span className="min-w-0 break-words">{t.title}</span>
          </button>
        );
      })}
      {ids.length > shown.length ? (
        <button type="button" onClick={() => setAll(true)} className={cn("iris-hit rounded-full px-1.5 py-1 text-muted-foreground hover:text-foreground", FOCUS)}>
          {ids.length - shown.length} more
        </button>
      ) : null}
      {missing.map((m) => (
        <span key={m} className="text-muted-foreground">
          {m} (not in the list)
        </span>
      ))}
    </div>
  );
}

// ---------- the list ----------

function WorkList({ model, lit, picked, onPick }: { model: WorkModel; lit: Set<string> | null; picked: string | null; onPick: (id: string) => void }) {
  const groups = LIST_ORDER.map((s) => ({ state: s, tasks: model.tasks.filter((t) => t.state === s) })).filter((g) => g.tasks.length);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {groups.map((g) => (
        <WorkGroup key={g.state} state={g.state} tasks={g.tasks} model={model} lit={lit} picked={picked} onPick={onPick} />
      ))}
    </div>
  );
}

function WorkGroup({ state, tasks, model, lit, picked, onPick }: { state: WorkState; tasks: WorkTask[]; model: WorkModel; lit: Set<string> | null; picked: string | null; onPick: (id: string) => void }) {
  const { palette } = useEnv();
  const [open, setOpen] = useState(state !== "done" || tasks.length <= 5);
  const [cap, setCap] = useState(GROUP_CAP);
  const chain = useMemo(() => new Set(model.chain), [model]);
  const color = stateColor(palette, state);
  // A lit or picked task shows even when its group is folded or past the cap.
  const shown = tasks.filter((t, k) => (open && k < cap) || t.id === picked);
  return (
    <section className="min-w-0">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={cn("iris-hit flex w-full min-w-0 items-center gap-1.5 rounded-md py-0.5 text-left text-[12px] text-muted-foreground hover:text-foreground", FOCUS)}>
        <Chevron open={open} />
        <span className="font-medium">{HEADING[state]}</span>
        <span className="tabular-nums">{tasks.length.toLocaleString("en-US")}</span>
      </button>
      {shown.length ? (
        <ul className="mt-1 overflow-hidden rounded-[10px] ring-1 ring-border [&>li+li]:border-t [&>li+li]:border-border">
          {shown.map((t) => {
            const on = picked === t.id;
            return (
              <li key={t.id} className="min-w-0 transition-opacity" style={{ opacity: lit && !lit.has(t.id) ? 0.45 : 1 }}>
                <button type="button" onClick={() => onPick(t.id)} aria-expanded={on} style={{ minHeight: 40 }} className="flex w-full min-w-0 items-start gap-2 px-2.5 py-2 text-left hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--iris-accent)]">
                  <Glyph name={ICON[state]} size={14} color={color} className="mt-[3px]" />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block break-words text-[13px] leading-5", state !== "done" && "font-medium")}>{t.title}</span>
                    {state === "blocked" ? <span className="block break-words text-[12px] leading-snug text-muted-foreground">{t.waits.length ? `Blocked by ${listWords(t.waits)}` : (t.note ?? "Blocked by something outside this list")}</span> : null}
                    {t.owner || t.size != null || chain.has(t.id) ? <span className="block text-[12px] leading-snug tabular-nums text-muted-foreground">{[t.owner, sizeOf(t, model.unit), chain.has(t.id) && model.chain.length > 1 ? "on the longest chain" : null].filter(Boolean).join(" · ")}</span> : null}
                  </span>
                </button>
                {on ? <Detail task={t} model={model} onPick={onPick} className="px-2.5 pb-2.5 pl-8" /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {open && tasks.length > cap ? (
        <button type="button" onClick={() => setCap(cap + 200)} className={cn("iris-hit mt-1.5 rounded-md px-1 text-[12px] text-muted-foreground hover:text-foreground", FOCUS)}>
          Show {Math.min(200, tasks.length - cap).toLocaleString("en-US")} more of {(tasks.length - cap).toLocaleString("en-US")} hidden
        </button>
      ) : null}
    </section>
  );
}
