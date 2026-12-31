// ThreadTimeline: a lane per thread, time left to right. Working is a solid bar, waiting on the
// person a shorter one in the warning color, a failure a red mark, idle a hairline, so the gaps
// and overlaps read at a glance. Logic lives in core/thread-timeline.ts.
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Glyph, Shimmer, cn, str, useEnv, useNow, useWidth } from "@iris/ui";
import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatWhen } from "../../core/forecast";
import { type Lane, type SpanState, STATE_WORD, condense, normalizeLanes, spanText, summarize, timeTicks, withGaps } from "../../core/thread-timeline";
import type { ViewProps } from "../../ui/render";
import { FOCUS_RING, Head, Notes, QUIET, Quiet, bbSource, pendingList } from "./kit";

const SHOWN = 12;
const LANE = 30;
const BAR = 16;
const NAME_WIDTH = 176;

const MIN = 60_000;
const t0 = Date.now();
/** The gallery has no thread to read, so it shows how a morning's work looks. */
const SAMPLE = [
  { name: "Onboarding: welcome screens", spans: [{ from: t0 - 174 * MIN, to: t0 - 121 * MIN }, { from: t0 - 121 * MIN, to: t0 - 96 * MIN, state: "waiting" }, { from: t0 - 96 * MIN, to: t0 - 62 * MIN }] },
  { name: "Onboarding: permissions step", spans: [{ from: t0 - 168 * MIN, to: t0 - 133 * MIN }, { from: t0 - 88 * MIN, to: null }] },
  { name: "Review: onboarding copy", spans: [{ from: t0 - 58 * MIN, to: t0 - 31 * MIN }, { from: t0 - 31 * MIN, to: null, state: "waiting" }] },
];

interface Spot {
  lane: number;
  at: number;
}

export function ThreadTimelineView({ props }: ViewProps) {
  const env = useEnv();
  const navigate = useBbNavigate();
  const [box, width] = useWidth<HTMLDivElement>();
  const given = props.items !== undefined;
  const src = bbSource(env, "bb:threads?timeline=1", !given);
  const sample = !given && !env.threadId && src.error !== null;
  const now = useNow(15_000, { ref: box, on: !sample });
  const loading = pendingList(props.items) || src.loading;
  const value = given ? props.items : sample ? SAMPLE : src.value;
  const read = useMemo(() => (loading ? null : normalizeLanes(value)), [loading, value]);
  const lanes = useMemo(() => [...(read?.lanes ?? [])].sort((a, b) => (a.spans[0]?.from ?? Infinity) - (b.spans[0]?.from ?? Infinity)), [read]);
  const sum = useMemo(() => summarize(lanes, now), [lanes, now]);
  const [all, setAll] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const hintId = useId();
  /** What last pressed or moved on a lane: mouse, touch or pen. */
  const pointer = useRef("");

  if (loading) return <Shimmer className="h-48" />;
  const problems = read?.problems ?? [];
  if (!sample && src.error)
    return <Quiet icon="circle-alert">Couldn't read the threads' history: {src.error}</Quiet>;
  if (!sum)
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <Head title={str(props.title)} />
        {problems.length ? null : <Quiet icon="clock">{lanes.length ? "These threads haven't run yet" : given ? "No threads to show" : "This thread hasn't started any others"}</Quiet>}
        <Notes items={problems} />
      </div>
    );

  const drawn = lanes.filter((l) => l.spans.length);
  const quiet = lanes.length - drawn.length;
  const shown = all ? drawn : drawn.slice(0, SHOWN);
  const narrow = width < 560;
  const trackWidth = Math.max(80, narrow ? width : width - NAME_WIDTH - 12);
  const span = sum.to - sum.from;
  const x = (t: number) => ((Math.min(sum.to, Math.max(sum.from, t)) - sum.from) / span) * trackWidth;
  const ticks = timeTicks(sum.from, sum.to, Math.max(2, Math.floor(trackWidth / 84)));

  const spotLane = spot ? shown[spot.lane] : undefined;
  const pieces = spotLane ? withGaps(spotLane.spans, sum.to) : [];
  const index = spot ? pieces.findIndex((p, k) => spot.at >= p.from && (spot.at < p.to || k === pieces.length - 1)) : -1;
  const piece = pieces[index];
  const open = (l: Lane | undefined) => {
    if (l?.id && !sample) navigate.toThread(l.id);
  };
  const point = (e: PointerEvent<HTMLElement>, lane: number) => {
    const r = e.currentTarget.getBoundingClientRect();
    const at = sum.from + ((e.clientX - r.left) / Math.max(1, r.width)) * span;
    const near = withGaps(shown[lane].spans, sum.to);
    if (!near.length) return;
    // Slivers are hard to hit: a short span within a few pixels of the pointer wins over the gap beside it.
    const reach = (5 / trackWidth) * span;
    const close = near.find((p) => p.state !== "idle" && p.to - p.from < reach * 2 && at > p.from - reach && at < p.to + reach);
    setSpot({ lane, at: close ? close.from : Math.min(Math.max(at, near[0].from), near[near.length - 1].to) });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && spot) {
      e.stopPropagation();
      setSpot(null);
      return;
    }
    // Enter on a thread's name is that button's own.
    if (e.key === "Enter" && spotLane && e.target === e.currentTarget) {
      e.preventDefault();
      open(spotLane);
      return;
    }
    const dx = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const dy = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    if (!spot || !piece) return setSpot({ lane: 0, at: shown[0].spans[0].from });
    if (dx) {
      const to = pieces[index + dx];
      if (to) setSpot({ lane: spot.lane, at: to.from });
      return;
    }
    const lane = Math.min(shown.length - 1, Math.max(0, spot.lane + dy));
    const next = withGaps(shown[lane].spans, sum.to);
    setSpot({ lane, at: Math.min(Math.max(spot.at, next[0].from), next[next.length - 1].to) });
  };

  const states = (["working", "waiting", "failed"] as SpanState[]).filter((s) => drawn.some((l) => l.spans.some((p) => p.state === s)));
  const notes = [
    ...problems,
    ...(quiet ? [`${quiet} ${quiet === 1 ? "thread has" : "threads have"} no history to draw`] : []),
    ...(read?.unread ? [`Covers the ${lanes.length} most recently active threads; ${read.unread.toLocaleString("en-US")} older ${read.unread === 1 ? "one isn't" : "ones aren't"} read`] : []),
    ...(read?.hidden ? [`${read.hidden.toLocaleString("en-US")} more threads aren't shown`] : []),
    ...(drawn.some((l) => l.truncated) ? ["Longer histories start partway: only the latest events are read"] : []),
  ];
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-3">
      <Head title={str(props.title)}>{sample ? <span>Sample data</span> : null}</Head>
      <div className="flex min-w-0 flex-wrap gap-x-6 gap-y-2.5">
        <Figure label={sum.live ? "Total so far" : "Total"} value={spanText(span)} />
        <Figure label="Something ran for" value={spanText(sum.busy)} />
        {sum.peak > 1 ? <Figure label="Most at once" value={`${sum.peak} threads`} /> : null}
        {sum.longestWait ? <Figure label={sum.longestWait.open ? "Longest wait, still open" : "Longest wait"} value={spanText(sum.longestWait.ms)} sub={sum.longestWait.lane} /> : null}
      </div>
      <div
        role="group"
        tabIndex={0}
        aria-label={`Timeline of ${drawn.length} ${drawn.length === 1 ? "thread" : "threads"}, ${formatWhen(sum.from, now)} to ${sum.live ? "now" : formatWhen(sum.to, now)}`}
        aria-describedby={hintId}
        onKeyDown={onKey}
        onFocus={(e) => e.target === e.currentTarget && !spot && e.currentTarget.matches(":focus-visible") && setSpot({ lane: 0, at: shown[0].spans[0].from })}
        onPointerLeave={(e) => e.pointerType === "mouse" && setSpot(null)}
        className={cn("min-w-0 rounded-md", FOCUS_RING)}
      >
        <span id={hintId} className="sr-only">
          Arrow keys move between stretches and threads. Enter opens the thread.
        </span>
        <ul className="flex min-w-0 flex-col" style={{ gap: narrow ? 6 : 0 }}>
          {shown.map((l, k) => (
            <li key={l.id ?? `${l.name}:${k}`} className="flex min-w-0" style={narrow ? { flexDirection: "column" } : { alignItems: "center", gap: 12 }}>
              <Name lane={l} width={narrow ? undefined : NAME_WIDTH} onOpen={l.id && !sample ? () => open(l) : null} />
              {width > 0 ? (
                <Track
                  lane={l}
                  width={trackWidth}
                  x={x}
                  end={sum.to}
                  minMs={(1.5 / trackWidth) * span}
                  ticks={ticks}
                  mark={spot?.lane === k && piece ? piece : null}
                  onPoint={(e) => {
                    pointer.current = e.pointerType;
                    point(e, k);
                  }}
                  // A mouse already read the times on hover; a finger's first tap shows them, with a button to open.
                  // The pointer is remembered from its press: not every browser says on a click which it was.
                  onClick={() => pointer.current !== "touch" && open(l)}
                  opens={Boolean(l.id) && !sample}
                />
              ) : (
                <div style={{ height: LANE }} />
              )}
            </li>
          ))}
        </ul>
        {width > 0 ? <Axis ticks={ticks} x={x} width={trackWidth} live={sum.live} /> : <div style={{ height: 18 }} />}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" style={{ minHeight: narrow ? 40 : 28 }} aria-live="polite">
        {spotLane && piece ? (
          <>
            <span className="min-w-0 tabular-nums [overflow-wrap:anywhere]">
              <span className="font-medium text-foreground">{STATE_WORD[piece.state]}</span> {formatWhen(piece.from, now)} to {piece.open ? "now" : formatWhen(piece.to, now)}, <span className="text-foreground">{spanText(piece.to - piece.from)}</span>. {spotLane.name}
            </span>
            {spotLane.id && !sample ? (
              <button type="button" tabIndex={-1} className={QUIET} style={{ marginBlock: -4, marginLeft: -10 }} onClick={() => open(spotLane)}>
                Open thread
                <Glyph name="arrow-up-right" size={12} />
              </button>
            ) : null}
          </>
        ) : (
          <>
            {states.map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <Swatch state={s} />
                {STATE_WORD[s]}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <Swatch state="idle" />
              Idle
            </span>
          </>
        )}
      </div>
      {drawn.length > SHOWN ? (
        <button type="button" className={cn(QUIET, "self-start")} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${drawn.length - SHOWN} more`}
        </button>
      ) : null}
      <Notes items={notes} />
    </div>
  );
}

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[11.5px] text-muted-foreground">{label}</div>
      <div className="text-[17px] font-semibold leading-tight tabular-nums">{value}</div>
      {sub ? <div className="text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">{sub}</div> : null}
    </div>
  );
}

function Name({ lane, width, onOpen }: { lane: Lane; width?: number; onOpen: (() => void) | null }) {
  // Two lines at most; the whole title is one tap away, in the thread itself and in the line below.
  const text = (
    <span className="min-w-0 [overflow-wrap:anywhere]" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
      {lane.name}
    </span>
  );
  const cls = "flex min-w-0 shrink-0 py-0.5 text-left text-[12.5px] leading-snug";
  return onOpen ? (
    <button type="button" onClick={onOpen} title={lane.name} className={cn(cls, "iris-hit rounded hover:underline", FOCUS_RING)} style={{ width }}>
      {text}
    </button>
  ) : (
    <span title={lane.name} className={cls} style={{ width }}>
      {text}
    </span>
  );
}

/** Budget's calm fill, but solid: the lane's line runs behind the bars. */
const WORKING = "color-mix(in oklab, var(--foreground) 55%, var(--card))";
const colorOf = (palette: ReturnType<typeof useEnv>["palette"], s: SpanState) => (s === "working" ? WORKING : s === "waiting" ? palette.tone.warn : s === "failed" ? palette.tone.bad : "var(--border)");

function Track(p: { lane: Lane; width: number; x: (t: number) => number; end: number; minMs: number; ticks: { t: number }[]; mark: { from: number; to: number } | null; opens: boolean; onPoint: (e: PointerEvent<HTMLElement>) => void; onClick: () => void }) {
  const { palette } = useEnv();
  const mid = LANE / 2;
  const boxes = useMemo(() => condense(p.lane.spans, p.minMs), [p.lane, p.minMs]);
  const first = p.x(p.lane.spans[0].from);
  const last = p.lane.spans[p.lane.spans.length - 1];
  const lastX = p.x(last.to ?? p.end);
  return (
    <div onPointerMove={p.onPoint} onPointerDown={p.onPoint} onClick={p.onClick} className="shrink-0" style={{ width: p.width, height: LANE, cursor: p.opens ? "pointer" : "default", touchAction: "pan-y" }}>
      <svg width={p.width} height={LANE} aria-hidden style={{ display: "block", overflow: "visible" }}>
        {p.ticks.map((t) => (
          <line key={t.t} x1={p.x(t.t)} x2={p.x(t.t)} y1={0} y2={LANE} stroke="var(--border)" strokeDasharray="2 4" />
        ))}
        <line x1={first} x2={Math.max(first, lastX)} y1={mid} y2={mid} stroke="var(--muted-foreground)" strokeOpacity={0.55} strokeWidth={1.25} />
        {p.mark ? <rect x={p.x(p.mark.from) - 2} y={1} width={Math.max(5, p.x(p.mark.to) - p.x(p.mark.from) + 4)} height={LANE - 2} rx={5} fill="var(--foreground)" fillOpacity={0.1} /> : null}
        {boxes.map((s, k) => {
          const a = p.x(s.from);
          const w = Math.max(2, p.x(s.to ?? p.end) - a);
          if (s.state === "failed")
            return (
              <g key={k}>
                <line x1={a} x2={a + w} y1={mid} y2={mid} stroke={palette.tone.bad} strokeWidth={1.5} />
                <path d={`M${a - 1} ${mid - 5} l8 10 m0 -10 l-8 10`} stroke={palette.tone.bad} strokeWidth={2} strokeLinecap="round" fill="none" />
              </g>
            );
          const h = s.state === "waiting" ? BAR / 2 : BAR;
          return <rect key={k} x={a} y={mid - h / 2} width={w} height={h} rx={Math.min(3, w / 2)} fill={colorOf(palette, s.state)} />;
        })}
      </svg>
    </div>
  );
}

function Swatch({ state }: { state: SpanState }) {
  const { palette } = useEnv();
  return (
    <svg width={16} height={12} aria-hidden className="shrink-0">
      {state === "failed" ? (
        <path d="M4 2 l7 8 m0 -8 l-7 8" stroke={palette.tone.bad} strokeWidth={2} strokeLinecap="round" fill="none" />
      ) : state === "idle" ? (
        <line x1={0} x2={16} y1={6} y2={6} stroke="var(--muted-foreground)" strokeWidth={1.25} strokeOpacity={0.7} />
      ) : (
        <rect x={0} y={state === "waiting" ? 3 : 0} width={16} height={state === "waiting" ? 6 : 12} rx={2.5} fill={colorOf(palette, state)} />
      )}
    </svg>
  );
}

function Axis({ ticks, x, width, live }: { ticks: { t: number; label: string }[]; x: (t: number) => number; width: number; live: boolean }) {
  // "Now" owns the right end; a tick label that would touch it, or either edge, gives way.
  const right = live ? width - 34 : width;
  return (
    <svg width={width} height={18} aria-hidden className="ml-auto" style={{ display: "block", overflow: "visible" }}>
      {ticks.map((t) => {
        const at = x(t.t);
        const half = t.label.length * 3.1;
        const anchor = at < half ? "start" : at > width - half && !live ? "end" : "middle";
        if (live && at + half > right) return null;
        return (
          <text key={t.t} x={anchor === "start" ? 0 : anchor === "end" ? width : at} y={13} textAnchor={anchor} className="fill-muted-foreground" style={{ fontSize: 11 }}>
            {t.label}
          </text>
        );
      })}
      {live ? (
        <text x={width} y={13} textAnchor="end" className="fill-foreground" style={{ fontSize: 11 }}>
          Now
        </text>
      ) : null}
    </svg>
  );
}
