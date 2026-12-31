// Crashes (chunk "apps"): crash and error groups ranked by who they hit. New and regressed ones
// come first; a row opens to its stack, drawn by the StackTrace component itself.

import { Chip, Glyph, InlineError, Shimmer, cn, num, renderNodes, str, useEnv, useWidth } from "@iris/ui";
import { useId, useMemo, useState } from "react";
import type { ElementNode } from "../../core/ast";
import { type CrashGroup, readCrashes, seenLabel, versionSpan } from "../../core/crashes";
import { isPendingValue } from "../../core/evaluate";
import type { ViewProps } from "../../ui/render";
import { Caption, Chevron, FOCUS, Nothing, compact } from "../agents-kit";

const PAGE = 20;

export function CrashesView({ props, scope }: ViewProps) {
  const pending = isPendingValue(props.groups);
  const { palette } = useEnv();
  const [ref, width] = useWidth<HTMLDivElement>();
  const first = Math.max(1, Math.min(200, num(props.limit) ?? PAGE));
  const [limit, setLimit] = useState(first);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const read = useMemo(() => (pending ? null : readCrashes(props.groups, { version: props.version })), [pending, props.groups, props.version]);
  if (!read) return <Shimmer className="h-40 w-full" />;
  const { groups, more, problems } = read;
  if (!groups.length && problems.length) return <InlineError error={new Error(problems[0])} context="<Crashes>" />;
  const n = (f: (g: CrashGroup) => boolean) => groups.filter(f).length;
  const fresh = n((g) => g.mark === "new");
  const back = n((g) => g.mark === "regressed");
  const wide = width >= 560;
  const trends = groups.some((g) => g.trend.length > 1);
  return (
    <div ref={ref} className="min-w-0">
      {problems.length ? <InlineError error={new Error(problems[0])} context="<Crashes>" /> : null}
      <Caption title={str(props.title)}>
        {groups.length ? <span>{groups.length === 1 ? "1 group" : `${(groups.length + more).toLocaleString("en-US")} groups`}</span> : null}
        {back ? <span style={{ color: palette.tone.bad }}>{back} regressed</span> : null}
        {fresh ? <span style={{ color: palette.tone.warn }}>{fresh} new</span> : null}
      </Caption>
      {!groups.length ? (
        <Nothing>No crashes reported</Nothing>
      ) : (
        <>
          {wide ? (
            <div aria-hidden className="flex gap-2 border-b border-border pb-1.5 text-xs text-muted-foreground">
              <span className="min-w-0 flex-1" style={{ paddingLeft: 20 }}>Crash</span>
              {trends ? <span style={{ width: 84 }}>Trend</span> : null}
              <span className="text-right" style={{ width: 56 }}>
                Users
              </span>
              <span className="text-right" style={{ width: 56 }}>
                Events
              </span>
            </div>
          ) : null}
          <ul className="divide-y divide-border" aria-label={str(props.title) ?? "Crashes"}>
            {groups.slice(0, limit).map((g, k) => {
              const id = `${g.id}:${k}`;
              return (
                <Group
                  key={id}
                  g={g}
                  wide={wide}
                  trends={trends}
                  open={open.has(id)}
                  onToggle={() =>
                    setOpen((s) => {
                      const next = new Set(s);
                      if (!next.delete(id)) next.add(id);
                      return next;
                    })
                  }
                  scope={scope}
                />
              );
            })}
          </ul>
          {groups.length > limit ? (
            <button type="button" onClick={() => setLimit(limit + 50)} className={cn("iris-hit mt-2 rounded-full px-3 py-1 text-[12.5px] font-medium ring-1 ring-border hover:bg-state-hover", FOCUS)}>
              Show {Math.min(50, groups.length - limit)} more of {(groups.length - limit).toLocaleString("en-US")}
            </button>
          ) : null}
          {more && limit >= groups.length ? <p className="mt-2 text-xs text-muted-foreground">{more.toLocaleString("en-US")} more groups hit fewer people and are not listed</p> : null}
        </>
      )}
    </div>
  );
}

const count = (v: number | null) => (v === null ? "-" : v < 10_000 ? v.toLocaleString("en-US") : compact(v));

function Group({ g, wide, trends, open, onToggle, scope }: { g: CrashGroup; wide: boolean; trends: boolean; open: boolean; onToggle: () => void; scope: ViewProps["scope"] }) {
  const env = useEnv();
  const panel = useId();
  const now = env.runtime.now();
  const opens = Boolean(g.stack || g.url || g.message);
  const quiet = g.status !== "open" && g.mark !== "regressed";
  const last = seenLabel(g.lastSeen, now);
  const first = seenLabel(g.firstSeen, now);
  const meta = [versionSpan(g), last ? `last ${last}` : null].filter(Boolean);
  const body = (
    <>
      <span className="flex h-6 w-3 shrink-0 items-center">{opens ? <Chevron open={open} /> : null}</span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1" style={{ minHeight: 24 }}>
          <span className={cn("min-w-0 text-[13px] font-medium leading-snug [overflow-wrap:anywhere]", quiet && "text-muted-foreground")}>{g.title}</span>
          {g.mark === "regressed" ? (
            <Chip tone="bad" icon="rotate-ccw">
              Regressed
            </Chip>
          ) : g.mark === "new" ? (
            <Chip tone="warn" icon="sparkles">
              New
            </Chip>
          ) : null}
          {quiet ? <Chip icon={g.status === "resolved" ? "check" : "eye-off"}>{g.status === "resolved" ? "Resolved" : "Ignored"}</Chip> : null}
        </span>
        {g.frame || meta.length ? (
          <span className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            {g.frame ? <span className="min-w-0 font-mono text-[11.5px] [overflow-wrap:anywhere]">{g.frame}</span> : null}
            {meta.length ? <span>{meta.join(" · ")}</span> : null}
          </span>
        ) : null}
        {!wide ? (
          <span className="mt-1.5 flex items-end gap-4 text-xs tabular-nums text-muted-foreground">
            <span>
              <span className="text-[13px] font-medium text-foreground">{count(g.users)}</span> {g.users === 1 ? "user" : "users"}
            </span>
            <span>
              <span className="text-[13px] font-medium text-foreground">{count(g.count)}</span> {g.count === 1 ? "event" : "events"}
            </span>
            {trends ? <Trend values={g.trend} /> : null}
          </span>
        ) : null}
      </span>
      {wide ? (
        <>
          {trends ? (
            <span style={{ width: 84 }} className="shrink-0 pt-0.5">
              <Trend values={g.trend} />
            </span>
          ) : null}
          <span className={cn("shrink-0 text-right text-[13px] tabular-nums", quiet ? "text-muted-foreground" : "font-medium")} style={{ width: 56 }}>
            {count(g.users)}
            <span className="sr-only"> users</span>
          </span>
          <span className="shrink-0 text-right text-[13px] tabular-nums text-muted-foreground" style={{ width: 56 }}>
            {count(g.count)}
            <span className="sr-only"> events</span>
          </span>
        </>
      ) : null}
    </>
  );
  const row = "flex w-full min-w-0 items-start gap-2 py-2.5 text-left";
  return (
    <li className="min-w-0">
      {opens ? (
        <button type="button" aria-expanded={open} aria-controls={panel} onClick={onToggle} className={cn(row, "rounded-md hover:bg-state-hover", FOCUS)}>
          {body}
        </button>
      ) : (
        <div className={row}>{body}</div>
      )}
      {open ? (
        <div id={panel} className="flex min-w-0 flex-col gap-2 pb-3" style={{ paddingLeft: 20, paddingTop: 5 }}>
          {g.message && !g.stack ? <p className="text-[13px] [overflow-wrap:anywhere]">{g.message}</p> : null}
          {g.stack ? renderNodes([stackNode(g.stack)], scope) : <p className="text-xs text-muted-foreground">The data has no stack for this one</p>}
          {first || g.url ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {first ? (
                <span>
                  {g.earliestHere ? "Earliest in this data" : "First seen"} {first}
                  {g.firstVersion ? ` in ${g.firstVersion}` : ""}
                </span>
              ) : null}
              {g.url ? (
                <button type="button" title={g.url} onClick={() => env.perform([{ $iris: "action", kind: "openUrl", args: [g.url] }])} className={cn("iris-hit inline-flex items-center gap-1 rounded font-medium text-foreground hover:underline", FOCUS)}>
                  Open on {new URL(g.url).host}
                  <Glyph name="arrow-up-right" size={12} />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The StackTrace component as if the card had written it, so frames fold and open files as everywhere else. */
function stackNode(trace: string): ElementNode {
  return { kind: "element", name: "StackTrace", attrs: [{ name: "trace", value: { t: "lit", v: trace }, start: 0, end: 0 }], children: [], start: 0, end: 0 } as unknown as ElementNode;
}

/** Events over time as plain bars; the numbers beside it say how many. */
function Trend({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const bars = values.length > 24 ? Array.from({ length: 24 }, (_, k) => values.slice(Math.floor((k * values.length) / 24), Math.max(Math.floor((k * values.length) / 24) + 1, Math.floor(((k + 1) * values.length) / 24))).reduce((a, b) => a + b, 0)) : values;
  const top = Math.max(...bars, 1);
  const w = 84 / bars.length;
  return (
    <svg width={84} height={20} role="img" aria-label={`Trend: ${bars.map((b) => Math.round(b)).join(", ")}`} className="block shrink-0 text-muted-foreground">
      {bars.map((b, k) => {
        const h = b ? Math.max(1.5, (b / top) * 19) : 1;
        return <rect key={k} x={k * w + 0.5} y={20 - h} width={Math.max(1, w - 1.5)} height={h} rx={0.75} fill="currentColor" opacity={b ? 0.75 : 0.3} />;
      })}
    </svg>
  );
}
