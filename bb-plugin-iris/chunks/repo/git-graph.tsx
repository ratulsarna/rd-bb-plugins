// GitGraph (chunk "repo"): history as lanes. Rows are plain text, newest first, with the lines drawn
// beside them; a row opens to the commit's detail. Lanes, order and counts come from core/gitgraph.ts.

import { Chip, Glyph, Shimmer, cn, fmt, num, str, useEnv, useRovingGroup, useWidth } from "@iris/ui";
import { useMemo, useState } from "react";
import { isPendingValue, signature } from "../../core/evaluate";
import { type GitRef, type GraphBranch, type GraphCommit, type GraphModel, type GraphRow, normalizeGraph, standing } from "../../core/gitgraph";
import type { ViewProps } from "../../ui/render";
import { FOCUS, Nothing, tint } from "../agents-kit";
import { Problems, readFile } from "../codework-kit";
import { SAMPLE_GRAPH } from "./samples";

const DOT_Y = 18;
/** Where a merged line has reached its own lane, below the dot. */
const OUT_Y = 34;
const DEFAULT_ROWS = 30;

export function GitGraphView({ props, text }: ViewProps) {
  const env = useEnv();
  const given = props.commits !== undefined ? props.commits : text?.trim() ? text : undefined;
  // Without commits it reads the thread's project, again every 2 s while on screen.
  const live = given === undefined && env.threadId ? readFile(env, "bb:graph", { live: true }) : null;
  const data = given !== undefined ? given : live ? (live.status === "ok" ? live.value : undefined) : SAMPLE_GRAPH;
  const pending = isPendingValue(given) || live?.status === "loading";
  const base = str(props.base);
  const key = pending ? "" : signature([data, base]);
  const model = useMemo(() => (pending || data === undefined ? null : normalizeGraph(data, { base })), [key, pending]); // eslint-disable-line react-hooks/exhaustive-deps
  if (live && (live.status === "error" || live.status === "missing")) return <Nothing>{live.status === "error" ? live.error : "bb has no history to show here"}</Nothing>;
  if (!model) return <Shimmer className="h-56" />;
  if (!model.rows.length) return model.problems.length ? <Problems list={model.problems} what="<GitGraph>" /> : <Nothing>No commits yet</Nothing>;
  return <History model={model} title={str(props.title)} limit={num(props.limit)} sample={given === undefined && !env.threadId} live={live !== null} />;
}

function History({ model, title, limit, sample, live }: { model: GraphModel; title?: string; limit?: number; sample: boolean; live: boolean }) {
  const { palette } = useEnv();
  const [box, width] = useWidth<HTMLDivElement>();
  const step = Math.max(5, Math.min(200, limit ?? DEFAULT_ROWS));
  const [cap, setCap] = useState(step);
  const [open, setOpen] = useState<string | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const wide = width >= 560;
  // Lanes share a third of the card at most; many of them move closer together.
  const laneW = Math.max(7, Math.min(16, Math.floor((width * (wide ? 0.3 : 0.26)) / Math.max(1, model.lanes))));
  const gutter = model.lanes * laneW + 8;
  const x = (lane: number) => 4 + lane * laneW + laneW / 2;
  // The base keeps its own color however many lanes there are.
  const color = (lane: number) => palette.series[lane ? 1 + ((lane - 1) % (palette.series.length - 1)) : 0];
  const lit = useMemo(() => (branch ? ownCommits(model, branch) : null), [model, branch]);
  const rows = model.rows.slice(0, cap);
  // The lit branch keeps its line bright from its tip down to the commit it left from.
  const lane = branch ? model.branches.find((b) => b.name === branch)?.lane : null;
  const run = useMemo(() => {
    if (!lit) return null;
    const own = model.rows.flatMap((r, k) => (lit.has(r.commit.sha) ? [k] : []));
    const from = model.rows[own[own.length - 1]]?.commit.parents[0];
    const end = model.rows.findIndex((r) => r.commit.sha === from);
    return { start: own[0] ?? 0, end: end < 0 ? model.rows.length : end };
  }, [model, lit]);
  const roving = useRovingGroup({ count: rows.length, orientation: "vertical", active: open ? rows.findIndex((r) => r.commit.sha === open) : null });
  const jump = (sha: string) => {
    const k = model.rows.findIndex((r) => r.commit.sha === sha);
    if (k < 0) return;
    if (k >= cap) setCap(k + step);
    setOpen(sha);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-sha="${CSS.escape(sha)}"]`)?.focus());
  };
  const unmerged = model.branches.filter((b) => !b.base && !b.merged && !b.empty && !b.remote);
  const merged = model.branches.filter((b) => b.merged && !b.remote);
  const empty = model.branches.filter((b) => b.empty && !b.remote);
  const forks = useMemo(() => leaving(model), [model]);

  return (
    <div ref={box} className="min-w-0">
      {model.problems.length ? (
        <div className="mb-2">
          <Problems list={model.problems} what="<GitGraph>" />
        </div>
      ) : null}
      <div className="mb-2 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="min-w-0 break-words text-[13.5px] font-semibold">{title ?? "Branches"}</span>
        <span className="min-w-0 text-[12px] tabular-nums text-muted-foreground">
          {unmerged.length ? `${unmerged.length} not merged${model.base ? ` into ${model.base}` : ""}` : merged.length && !empty.length && model.base ? `All merged into ${model.base}` : empty.length && model.base ? `Nothing to merge into ${model.base}` : `${model.rows.length.toLocaleString("en-US")} ${model.rows.length === 1 ? "commit" : "commits"}`}
        </span>
        {sample ? <Chip>Sample</Chip> : null}
      </div>
      {unmerged.length ? <Branches branches={unmerged} color={color} picked={branch} onPick={(b) => setBranch(branch === b ? null : b)} /> : null}
      {width === 0 ? (
        <Shimmer className="h-48" />
      ) : (
        <ol className="min-w-0" aria-label={`${model.rows.length} commits, newest first`} onKeyDown={roving.group.onKeyDown}>
          {rows.map((r, k) => (
            <CommitRow key={r.commit.sha} row={r} open={open === r.commit.sha} onToggle={() => setOpen(open === r.commit.sha ? null : r.commit.sha)} dim={lit != null && !lit.has(r.commit.sha)} bright={run ? (l) => l === lane && k >= run.start && k <= run.end : null} gutter={gutter} laneW={laneW} x={x} color={color} wide={wide} roving={roving.item(k)} model={model} onJump={jump} left={forks.get(r.commit.sha)} last={k === rows.length - 1} />
          ))}
        </ol>
      )}
      {model.rows.length > cap ? (
        <button type="button" onClick={() => setCap(cap + Math.max(step, 50))} className={cn("iris-hit mt-1 rounded-md px-1 text-[12px] text-muted-foreground hover:text-foreground", FOCUS)}>
          Show {Math.min(Math.max(step, 50), model.rows.length - cap).toLocaleString("en-US")} more of {(model.rows.length - cap).toLocaleString("en-US")} older commits
        </button>
      ) : null}
      {merged.length ? <Names label="Merged" names={merged.map((b) => b.name)} /> : null}
      {empty.length ? <Names label="No commits of their own" names={empty.map((b) => b.name)} /> : null}
      {model.undrawn.length ? <Names label={live ? "Not drawn, no checkout" : "Not drawn"} names={model.undrawn} more={model.undrawnMore > 0} /> : null}
    </div>
  );
}

/** What only this branch has: its line down to where it left the base. */
function ownCommits(model: GraphModel, name: string): Set<string> {
  const b = model.branches.find((x) => x.name === name);
  const out = new Set<string>();
  if (!b?.tip) return out;
  const base = new Set<string>();
  const walk = (from: string, into: Set<string>, stop?: Set<string>) => {
    const queue = [from];
    for (let k = 0; k < queue.length; k++) {
      const c = model.byId.get(queue[k]);
      if (!c || into.has(c.sha) || stop?.has(c.sha)) continue;
      into.add(c.sha);
      queue.push(...c.parents);
    }
  };
  const baseTip = model.branches.find((x) => x.base)?.tip;
  if (baseTip) walk(baseTip, base);
  walk(b.tip, out, base);
  return out.size ? out : new Set([b.tip]);
}

/** For base commits known by id only: which branches left there. */
function leaving(model: GraphModel): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const b of model.branches) {
    if (b.base || !b.tip) continue;
    let at = model.byId.get(b.tip);
    for (let guard = 0; at && at.lane !== 0 && guard < 2000; guard++) at = model.byId.get(at.parents[0]);
    if (at && at.sha !== b.tip) out.set(at.sha, [...(out.get(at.sha) ?? []), b.name]);
  }
  return out;
}

function Branches({ branches, color, picked, onPick }: { branches: GraphBranch[]; color: (lane: number) => string; picked: string | null; onPick: (name: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? branches : branches.slice(0, 8);
  return (
    <div className="mb-2 flex min-w-0 flex-wrap gap-1.5">
      {shown.map((b) => (
        <button key={b.name} type="button" aria-pressed={picked === b.name} disabled={!b.tip} onClick={() => onPick(b.name)} title={b.tip ? "Show only this branch's commits" : undefined} className={cn("iris-hit inline-flex min-w-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-left text-[12px] leading-tight ring-1 ring-border", b.tip && "hover:bg-state-hover", picked === b.name && "bg-state-hover", FOCUS)}>
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: b.lane != null ? color(b.lane) : "var(--muted-foreground)" }} />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-medium">{b.name}</span>
            <span className="tabular-nums text-muted-foreground"> {[b.current ? "checked out" : "", standing(b)].filter(Boolean).join(", ")}</span>
          </span>
        </button>
      ))}
      {branches.length > shown.length ? (
        <button type="button" onClick={() => setAll(true)} className={cn("iris-hit rounded-full px-2 py-1 text-[12px] text-muted-foreground hover:text-foreground", FOCUS)}>
          {branches.length - shown.length} more
        </button>
      ) : null}
    </div>
  );
}

function Names({ label, names, more }: { label: string; names: string[]; more?: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? names : names.slice(0, 6);
  return (
    <p className="mt-1.5 text-[12px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
      {label}: {shown.join(", ")}
      {names.length > shown.length ? (
        <>
          {" "}
          <button type="button" onClick={() => setAll(true)} className={cn("iris-hit rounded text-foreground hover:underline", FOCUS)}>
            and {names.length - shown.length} more
          </button>
        </>
      ) : more ? (
        " and more"
      ) : null}
    </p>
  );
}

function Refs({ refs, color }: { refs: GitRef[]; color: string }) {
  if (!refs.length) return null;
  return (
    <>
      {refs.map((r) => (
        <span key={`${r.kind}:${r.name}`} className="mr-1.5 inline-flex max-w-full items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium [overflow-wrap:anywhere]" style={{ lineHeight: "17px", verticalAlign: 1, ...(r.kind === "tag" ? { boxShadow: "inset 0 0 0 1px var(--border)" } : { background: tint(color, 18) }) }}>
          {r.kind === "tag" ? <Glyph name="tag" size={10} className="text-muted-foreground" /> : r.current ? <Glyph name="check" size={11} /> : null}
          <span className="min-w-0">{r.name}</span>
          {r.current ? <span className="sr-only">, checked out</span> : null}
        </span>
      ))}
    </>
  );
}

function CommitRow({ row, open, onToggle, dim, bright, gutter, laneW, x, color, wide, roving, model, onJump, left, last }: { row: GraphRow; open: boolean; onToggle: () => void; dim: boolean; bright: ((lane: number) => boolean) | null; gutter: number; laneW: number; x: (lane: number) => number; color: (lane: number) => string; wide: boolean; roving: object; model: GraphModel; onJump: (sha: string) => void; left?: string[]; last: boolean }) {
  const c = row.commit;
  const merge = c.parents.length > 1;
  const when = c.at ? fmt(c.at, "relative") : "";
  const known = c.subject !== "";
  const text = known ? c.subject : left ? `Where ${left.slice(0, 3).join(", ")}${left.length > 3 ? ` and ${left.length - 3} more` : ""} left ${model.base ?? "the base"}` : c.refs.length ? "" : "A commit on the base";
  const dot = Math.min(4.5, laneW / 2 - 0.5);
  const faint = (l: number) => (bright && !bright(l) ? 0.3 : 1);
  return (
    <li className="relative min-w-0">
      {c.above ? <Gap gutter={gutter} text={`About ${c.above.toLocaleString("en-US")} newer ${c.above === 1 ? "commit" : "commits"} on ${model.base ?? "the base"}`} x={x(c.lane)} color={color(c.lane)} /> : null}
      <div className="relative min-w-0">
        {/* A pixel taller than the row, so lines meet across rows of fractional height. */}
        <svg width={gutter} className="pointer-events-none absolute left-0 top-0 overflow-visible" style={{ height: "calc(100% + 1px)" }} aria-hidden>
          <g>
            {row.lines.map((l, k) => (
              <line key={k} x1={x(l.lane)} x2={x(l.lane)} y1={l.from === "top" ? 0 : l.lane === c.lane ? DOT_Y : OUT_Y} y2={l.to === "dot" ? DOT_Y : "100%"} stroke={color(l.lane)} strokeWidth={1.8} strokeDasharray={l.dashed ? "2 4" : undefined} strokeOpacity={faint(l.lane) * (last && l.to === "bottom" ? 0.5 : 1)} />
            ))}
            {row.curves.map((v, k) => {
              const a = x(v.lane);
              const b = x(c.lane);
              // In: down from the lane above into the dot. Out: from the dot down into the merged lane, which runs on below.
              return v.kind === "in" ? (
                <path key={`c${k}`} d={`M${a},0 C${a},${DOT_Y * 0.75} ${b},${DOT_Y * 0.35} ${b},${DOT_Y}`} fill="none" stroke={color(v.lane)} strokeWidth={1.8} strokeOpacity={faint(v.lane)} strokeDasharray={v.dashed ? "2 4" : undefined} />
              ) : (
                <g key={`c${k}`} opacity={faint(v.lane)}>
                  <path d={`M${b},${DOT_Y} C${b},${DOT_Y + 12} ${a},${DOT_Y + 4} ${a},${OUT_Y}`} fill="none" stroke={color(v.lane)} strokeWidth={1.8} />
                  <line x1={a} x2={a} y1={OUT_Y} y2="100%" stroke={color(v.lane)} strokeWidth={1.8} />
                </g>
              );
            })}
            {/* A merge is a ring, a commit a dot: shape says it, not color. */}
            <circle opacity={dim ? 0.3 : 1} cx={x(c.lane)} cy={DOT_Y} r={dot} fill={merge || !known ? "var(--card)" : color(c.lane)} stroke={merge || !known ? color(c.lane) : "var(--card)"} strokeWidth={merge || !known ? 1.8 : 1} />
          </g>
        </svg>
        <button
          type="button"
          {...roving}
          data-sha={c.sha}
          onClick={onToggle}
          aria-expanded={open}
          aria-label={[text || "Commit", c.refs.map((r) => (r.kind === "tag" ? `tag ${r.name}` : r.name)).join(", "), c.author, when, merge ? "merge" : "", c.sha.slice(0, 7)].filter(Boolean).join(", ")}
          className={cn("flex w-full min-w-0 items-start gap-3 rounded-md py-2 pr-1.5 text-left hover:bg-state-hover", FOCUS)}
          style={{ paddingLeft: gutter + 4, opacity: dim ? 0.4 : 1, minHeight: 40 }}
        >
          <span className="min-w-0 flex-1">
            <span className={cn("block break-words text-[13px] leading-5", (merge || !known) && "text-muted-foreground")}>
              <Refs refs={c.refs} color={color(c.lane)} />
              {text}
            </span>
            {!wide && (c.author || when) ? <span className="block text-[11.5px] leading-snug text-muted-foreground">{[c.author, when].filter(Boolean).join(" · ")}</span> : null}
          </span>
          {wide ? (
            <>
              <span className="w-28 shrink-0 break-words text-right text-[12px] leading-5 text-muted-foreground">{c.author}</span>
              <span className="w-24 shrink-0 text-right text-[12px] leading-5 tabular-nums text-muted-foreground">{when}</span>
            </>
          ) : null}
          <span className="shrink-0 font-mono text-[11.5px] leading-5 text-muted-foreground">{c.sha.slice(0, 7)}</span>
        </button>
        {open ? <div style={{ paddingLeft: gutter + 4, paddingBottom: 8 }}><CommitDetail commit={c} model={model} onJump={onJump} /></div> : null}
      </div>
      {c.skipped ? <Gap gutter={gutter} text={`About ${c.skipped.toLocaleString("en-US")} ${c.skipped === 1 ? "commit" : "commits"} not listed`} x={x(c.lane)} color={color(c.lane)} /> : null}
    </li>
  );
}

/** Commits the source left out, said where they belong. */
function Gap({ gutter, text, x, color }: { gutter: number; text: string; x: number; color: string }) {
  return (
    <div className="relative text-[11.5px] leading-6 text-muted-foreground" style={{ paddingLeft: gutter + 4 }}>
      <svg width={gutter} className="pointer-events-none absolute left-0 top-0 h-full" aria-hidden>
        <line x1={x} x2={x} y1={0} y2="100%" stroke={color} strokeWidth={1.8} strokeDasharray="2 4" />
      </svg>
      {text}
    </div>
  );
}

function CommitDetail({ commit: c, model, onJump }: { commit: GraphCommit; model: GraphModel; onJump: (sha: string) => void }) {
  const env = useEnv();
  const parents = c.parents.map((p) => model.byId.get(p) ?? null);
  return (
    <div className="min-w-0 rounded-lg bg-muted/40 px-3 py-2 text-[12.5px]">
      <div className="flex min-w-0 items-start gap-2">
        <span className="min-w-0 flex-1 pt-0.5 font-mono text-[11.5px] [overflow-wrap:anywhere]">{c.sha}</span>
        <button type="button" onClick={() => env.perform([{ $iris: "action", kind: "copy", args: [c.sha] }])} className={cn("iris-hit inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] ring-1 ring-border hover:bg-state-hover", FOCUS)}>
          <Glyph name="copy" size={12} />
          Copy id
        </button>
      </div>
      {c.author || c.at ? <div className="mt-1 text-muted-foreground">{[c.author, c.at ? fmt(c.at, "datetime") : ""].filter(Boolean).join(" · ")}</div> : null}
      {c.parents.length ? (
        <div className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-muted-foreground">{c.parents.length > 1 ? "Merges" : "After"}</span>
          {c.parents.map((p, k) =>
            parents[k] ? (
              <button key={p} type="button" onClick={() => onJump(p)} className={cn("iris-hit min-w-0 rounded text-left hover:underline", FOCUS)}>
                <span className="font-mono text-[11.5px]">{p.slice(0, 7)}</span> {parents[k]!.subject}
              </button>
            ) : (
              <span key={p} className="font-mono text-[11.5px] text-muted-foreground">
                {p.slice(0, 7)} (not listed)
              </span>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
