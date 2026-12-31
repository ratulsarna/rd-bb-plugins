// Machines: every bb machine, whether it is connected, the threads running on it, and its load,
// memory and disk where someone gave them.
import { Glyph, Shimmer, cn, str, useEnv, useNow, useWidth } from "@iris/ui";
import { useMemo, useState } from "react";
import { type Amount, type Machine, mergeMachines, normalizeMachines, sortMachines, strainOf } from "../../core/machines";
import { ageText } from "../../core/thread-status";
import type { ViewProps } from "../../ui/render";
import { Bar, CALM, Head, Notes, QUIET, Quiet, bbSource, pendingList } from "./kit";

const SHOWN = 30;
const ICONS: Record<string, string> = { laptop: "laptop", desktop: "monitor", server: "server", cloud: "cloud", phone: "smartphone" };
type Metric = "load" | "memory" | "disk";
const METRICS: { key: Metric; label: string }[] = [
  { key: "load", label: "Load" },
  { key: "memory", label: "Memory" },
  { key: "disk", label: "Disk" },
];

export function MachinesView({ props }: ViewProps) {
  const env = useEnv();
  const [box, width] = useWidth<HTMLDivElement>();
  const live = props.live !== false;
  const src = bbSource(env, "bb:machines", live);
  const now = useNow(30_000, { ref: box });
  const [all, setAll] = useState(false);
  const loadingItems = pendingList(props.items);
  const extra = useMemo(() => (loadingItems ? { machines: [], problems: [] } : normalizeMachines(props.items)), [loadingItems, props.items]);
  const merged = useMemo(() => {
    const base = normalizeMachines(src.value).machines;
    // Without bb's list (a snapshot, or bb didn't answer) the card's own rows stand by themselves.
    const { machines, unmatched } = base.length ? mergeMachines(base, extra.machines) : { machines: extra.machines, unmatched: [] };
    return { machines: sortMachines(machines), unmatched };
  }, [src.value, extra]);
  const { machines } = merged;
  const waiting = src.loading || (!live && loadingItems);
  const connected = machines.filter((m) => m.presence === "connected").length;
  const running = machines.some((m) => m.threads !== null) ? machines.reduce((n, m) => n + (m.threads ?? 0), 0) : null;
  const metrics = METRICS.filter(({ key }) => machines.some((m) => m[key]));
  const shown = all ? machines : machines.slice(0, SHOWN);
  const notes = [
    ...extra.problems,
    ...(src.error && machines.length ? [`Couldn't read bb's machines: ${src.error}`] : []),
    // The gallery shows this person's own machines beside an example's figures: no news there.
    ...(merged.unmatched.length && env.mode !== "gallery" ? [`No bb machine is called ${merged.unmatched.slice(0, 3).join(", ")}${merged.unmatched.length > 3 ? ` (and ${merged.unmatched.length - 3} more)` : ""}`] : []),
  ];
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-2.5">
      <Head title={str(props.title)}>
        {!waiting && machines.length ? (
          <>
            <span>
              {connected} of {machines.length} connected
            </span>
            {running !== null ? (
              <span>
                {running} {running === 1 ? "thread" : "threads"} running
              </span>
            ) : null}
          </>
        ) : null}
      </Head>
      {waiting ? (
        <Shimmer className="h-28" />
      ) : src.error && !machines.length ? (
        <Quiet icon="circle-alert">Couldn't read bb's machines: {src.error}</Quiet>
      ) : !machines.length ? (
        extra.problems.length ? null : <Quiet icon="server-off">No machines</Quiet>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border" aria-label={str(props.title) ?? "Machines"}>
          {shown.map((m, k) => (
            <Row key={m.id ?? `${m.name}:${k}`} m={m} now={now} metrics={metrics} wide={width >= 600} />
          ))}
        </ul>
      )}
      {machines.length > SHOWN ? (
        <button type="button" className={cn(QUIET, "self-start")} onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "Show fewer" : `Show ${machines.length - SHOWN} more`}
        </button>
      ) : null}
      <Notes items={notes} />
    </div>
  );
}

function Row({ m, now, metrics, wide }: { m: Machine; now: number; metrics: { key: Metric; label: string }[]; wide: boolean }) {
  const { palette } = useEnv();
  const seen = m.lastSeen !== null ? ageText(m.lastSeen, now) : "";
  const word = m.word ?? (m.presence === "connected" ? "Connected" : m.presence === "offline" ? "Offline" : "Status not known");
  const threads = m.threads === null ? null : m.threadLimit !== null ? `${m.threads} of ${m.threadLimit} threads running` : m.threads === 0 ? "No threads running" : `${m.threads} ${m.threads === 1 ? "thread" : "threads"} running`;
  const atLimit = m.threads !== null && m.threadLimit !== null && m.threads >= m.threadLimit;
  const given = metrics.filter(({ key }) => m[key]);
  return (
    <li className="flex min-w-0 gap-x-5 gap-y-2.5 py-2.5 first:pt-0.5 last:pb-0" style={{ flexDirection: wide ? "row" : "column", alignItems: wide ? "flex-start" : "stretch" }}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Glyph name={ICONS[m.kind ?? ""] ?? "server"} size={16} className="mt-0.5 text-muted-foreground" />
        <div className="min-w-0">
          <div className="text-[13.5px] font-medium leading-snug [overflow-wrap:anywhere]">{m.name}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 shrink-0 rounded-full" style={m.presence === "connected" ? { background: palette.tone.good } : { boxShadow: `inset 0 0 0 1.5px ${palette.tone.neutral}` }} />
              {word}
              {m.presence !== "connected" && seen ? `, last seen ${seen}` : ""}
            </span>
            {threads ? (
              <span style={atLimit ? { color: palette.tone.warn } : undefined}>
                {threads}
                {atLimit ? ", at its limit" : ""}
              </span>
            ) : null}
          </div>
          {m.note ? <div className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{m.note}</div> : null}
        </div>
      </div>
      {wide
        ? metrics.length
          ? metrics.map(({ key, label }) => <Figure key={key} what={key} label={label} amount={m[key]} machine={m.name} style={{ width: 112 }} />)
          : null
        : given.length
          ? (
              <div className="grid gap-x-4 gap-y-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(92px, 1fr))", paddingLeft: 26 }}>
                {given.map(({ key, label }) => (
                  <Figure key={key} what={key} label={label} amount={m[key]} machine={m.name} />
                ))}
              </div>
            )
          : null}
    </li>
  );
}

function Figure({ what, label, amount, machine, style }: { what: Metric; label: string; amount: Amount | null; machine: string; style?: { width: number } }) {
  const { palette } = useEnv();
  const strain = strainOf(what, amount);
  const color = strain === "ok" ? undefined : palette.tone[strain];
  return (
    <div className="min-w-0 shrink-0 text-xs tabular-nums" style={style}>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="text-muted-foreground">{label}</span>
        {amount?.percent != null ? (
          <span className="font-medium" style={color ? { color } : undefined}>
            {Math.round(amount.percent)}%
          </span>
        ) : null}
      </div>
      {!amount ? (
        <div className="mt-1 text-muted-foreground">Not given</div>
      ) : amount.percent !== null ? (
        <>
          <Bar percent={amount.percent} color={color ?? CALM} label={`${machine}, ${label.toLowerCase()} ${Math.round(amount.percent)}%`} className="mt-1.5 h-1.5" />
          {!/^<?\d+%$/.test(amount.text) || strain !== "ok" ? (
            <div className="mt-1 leading-snug text-muted-foreground">
              {/^<?\d+%$/.test(amount.text) ? "" : amount.text}
              {strain !== "ok" ? <span style={{ color }}>{/^<?\d+%$/.test(amount.text) ? "" : ", "}{what === "load" ? "busy" : "nearly full"}</span> : null}
            </div>
          ) : null}
        </>
      ) : (
        <div className="mt-1">{amount.text}</div>
      )}
    </div>
  );
}
