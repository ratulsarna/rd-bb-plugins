// UsageLimits: a meter per plan window, when it resets, and whether the pace so far lasts to then.
import { Glyph, Shimmer, str, useEnv, useNow } from "@iris/ui";
import { useMemo, useRef } from "react";
import { formatWhen } from "../../core/forecast";
import { type UsageGroup, type UsageWindow, countdown, elapsedShare, normalizeUsage, paceOf, paceText } from "../../core/usage-limits";
import type { ViewProps } from "../../ui/render";
import { Bar, CALM, Head, Notes, Quiet, bbSource, pendingList } from "./kit";

const WARN = 80;
const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

export function UsageLimitsView({ props }: ViewProps) {
  const env = useEnv();
  const box = useRef<HTMLDivElement | null>(null);
  const given = props.items !== undefined;
  const src = bbSource(env, "bb:usage", !given);
  const waiting = pendingList(props.items) || src.loading;
  const value = given ? props.items : src.value;
  const read = useMemo(() => (waiting ? null : normalizeUsage(value)), [waiting, value]);
  const only = str(props.provider)?.toLowerCase();
  const groups = useMemo(() => (read?.groups ?? []).filter((g) => !only || g.provider.toLowerCase().includes(only) || g.windows[0]?.provider.toLowerCase().includes(only)), [read, only]);
  // Seconds only show in a reset's last ten minutes; the rest of the time a slow clock is enough.
  const resets = groups.flatMap((g) => g.windows.map((w) => w.resetsAt)).filter((t): t is number => t !== null);
  const soon = resets.some((t) => t > Date.now() && t - Date.now() < 11 * 60_000);
  const now = useNow(soon ? 1000 : 15_000, { ref: box, on: resets.length > 0 });

  const marked = groups.some((g) => g.windows.some((w) => elapsedShare(w, now) !== null));
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-4">
      <Head title={str(props.title)} />
      {waiting ? (
        <Shimmer className="h-28" />
      ) : src.error ? (
        <Quiet icon="circle-alert">Couldn't read plan usage: {src.error}</Quiet>
      ) : !groups.length ? (
        read?.problems.length ? null : <Quiet icon="gauge">{only ? `No plan windows for ${str(props.provider)}` : "No plan windows to show. bb lists them for providers signed in with a plan."}</Quiet>
      ) : (
        groups.map((g) => <Group key={`${g.provider}\0${g.plan}`} group={g} now={now} />)
      )}
      {marked ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span aria-hidden className="h-3 w-[2px] shrink-0 rounded-full bg-foreground" />
          The mark is how much of the window has passed
        </div>
      ) : null}
      <Notes items={read?.problems ?? []} />
    </div>
  );
}

function Group({ group: g, now }: { group: UsageGroup; now: number }) {
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={g.provider || "Plan usage"}>
      {g.provider || g.plan ? (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[13px]">
          {g.provider ? <span className="font-semibold">{g.provider}</span> : null}
          {g.plan ? <span className="text-muted-foreground">{g.plan}</span> : null}
        </div>
      ) : null}
      {g.windows.map((w, k) => (
        <Row key={k} w={w} now={now} />
      ))}
    </section>
  );
}

function Row({ w, now }: { w: UsageWindow; now: number }) {
  const { palette } = useEnv();
  const passed = w.resetsAt !== null && w.resetsAt <= now;
  const pace = passed ? null : paceOf(w, now);
  const full = !passed && w.used >= 100;
  const near = !full && !passed && (w.used >= WARN || pace?.kind === "out");
  const tone = full ? palette.tone.bad : near ? palette.tone.warn : undefined;
  const pct = `${w.used > 0 && w.used < 1 ? "<1" : Math.round(w.used)}%`;
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex min-w-0 items-baseline justify-between gap-3 text-[13px]">
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{w.label}</span>
        <span className="shrink-0 tabular-nums">
          {w.spent !== null ? (
            <span className="text-muted-foreground">
              {money(w.spent)}
              {w.limit !== null ? ` of ${money(w.limit)}` : ""}{" "}
            </span>
          ) : null}
          <span className="font-medium" style={tone ? { color: tone } : undefined}>
            {pct} used
          </span>
        </span>
      </div>
      <div style={passed ? { opacity: 0.45 } : undefined}>
        <Bar percent={w.used} color={tone ?? CALM} label={`${w.label}: ${pct} used`} mark={elapsedShare(w, now)} className="h-2" />
      </div>
      <div className="mt-1.5 flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
        {w.resetsAt === null ? null : passed ? (
          <span>Reset {formatWhen(w.resetsAt, now)}. This reading is from before it.</span>
        ) : (
          <span>
            {full ? "Back" : "Resets"} in <span className="text-foreground">{countdown(w.resetsAt - now)}</span>, {formatWhen(w.resetsAt, now)}
          </span>
        )}
        {full ? (
          <span className="inline-flex items-center gap-1" style={{ color: palette.tone.bad }}>
            <Glyph name="octagon-alert" size={12} />
            Used up
          </span>
        ) : pace ? (
          <span className="inline-flex items-start gap-1" style={pace.kind === "out" ? { color: palette.tone.warn } : undefined}>
            {pace.kind === "out" ? <Glyph name="triangle-alert" size={12} className="mt-0.5" /> : null}
            {paceText(pace)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
