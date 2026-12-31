// ActionLog: what an agent changed outside the repo, by kind, what can't be undone first, each
// with the command that undoes it. It runs nothing.
import { Glyph, Shimmer, cn, str, useEnv, useNow, useWidth } from "@iris/ui";
import { useMemo, useState } from "react";
import { type LogGroup, type LogRow, normalizeLog } from "../../core/action-log";
import { formatWhen } from "../../core/forecast";
import { formatBytes } from "../../core/format";
import type { ViewProps } from "../../ui/render";
import { CommandText, Copy, Head, Notes, QUIET, Quiet, pendingList } from "./kit";

const SHOWN = 6;
const STEP = 100;

export function ActionLogView({ props }: ViewProps) {
  const [box, width] = useWidth<HTMLDivElement>();
  const now = useNow(60_000, { ref: box });
  const pending = pendingList(props.items);
  const read = useMemo(() => (pending ? null : normalizeLog(props.items)), [pending, props.items]);
  const { palette } = useEnv();
  if (!read) return <Shimmer className="h-40" />;
  const { model: m, problems } = read;
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-3">
      <Head title={str(props.title)}>
        {m.count ? (
          <>
            <span>
              {m.count.toLocaleString("en-US")} {m.count === 1 ? "change" : "changes"}
            </span>
            {m.freed > 0 ? (
              <span>
                <span className="font-medium text-foreground">{formatBytes(m.freed)}</span> freed{m.unsized ? `, ${m.unsized} not measured` : ""}
              </span>
            ) : null}
            {m.never ? (
              <span className="inline-flex items-center gap-1 self-center" style={{ color: palette.tone.warn }}>
                <Glyph name="triangle-alert" size={12} />
                {m.never} can't be undone
              </span>
            ) : null}
          </>
        ) : null}
      </Head>
      {!m.count ? problems.length ? null : <Quiet icon="list-checks">Nothing was changed outside the repo</Quiet> : m.groups.map((g) => <Group key={g.kind} g={g} now={now} wide={width >= 560} />)}
      <Notes items={problems} />
    </div>
  );
}

function Group({ g, now, wide }: { g: LogGroup; now: number; wide: boolean }) {
  const [limit, setLimit] = useState(SHOWN);
  const n = g.rows.length;
  const bits = [`${n.toLocaleString("en-US")} ${n === 1 ? "change" : "changes"}`, g.sized && n > 1 ? `${formatBytes(g.bytes)}${g.sized < n ? " measured" : ""}` : null].filter(Boolean);
  return (
    <section className="min-w-0" aria-label={g.label}>
      <h4 className="flex min-w-0 items-center gap-2 border-b border-border pb-1.5 text-[13px] font-semibold">
        <Glyph name={g.icon} size={14} className="text-muted-foreground" />
        {g.label}
        <span className="text-xs font-normal tabular-nums text-muted-foreground">{bits.join(", ")}</span>
      </h4>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {g.rows.slice(0, limit).map((r, k) => (
          <Row key={k} r={r} now={now} wide={wide} />
        ))}
      </ul>
      {n > SHOWN ? (
        <button type="button" className={cn(QUIET, "mt-1")} aria-expanded={limit > SHOWN} onClick={() => setLimit(limit >= n ? SHOWN : limit + STEP)}>
          {limit >= n ? "Show fewer" : n - limit <= STEP ? `Show ${n - limit} more` : `Show ${STEP} more of ${(n - limit).toLocaleString("en-US")}`}
        </button>
      ) : null}
    </section>
  );
}

function Row({ r, now, wide }: { r: LogRow; now: number; wide: boolean }) {
  const { palette } = useEnv();
  const facts = [r.sizeText, r.at !== null ? formatWhen(r.at, now) : null].filter((f): f is string => f !== null);
  const u = r.undo;
  return (
    <li className="flex min-w-0 flex-col gap-1 py-2">
      <div className="flex min-w-0 gap-x-4" style={wide ? undefined : { flexWrap: "wrap" }}>
        <span className="min-w-0 flex-1 text-[13px] font-medium leading-snug [overflow-wrap:anywhere]">{r.what}</span>
        {facts.length ? (
          <span className="flex shrink-0 gap-x-3 text-xs leading-[1.6] tabular-nums text-muted-foreground">
            {facts.map((f, k) => (
              <span key={k}>{f}</span>
            ))}
          </span>
        ) : null}
      </div>
      {r.where ? <div className="font-mono text-[11.5px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{r.where}</div> : null}
      {r.note ? <div className="text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">{r.note}</div> : null}
      {u.kind === "never" ? (
        <div className="flex min-w-0 items-start gap-1.5 text-xs leading-snug" style={{ color: palette.tone.warn }}>
          <Glyph name="triangle-alert" size={12} className="mt-0.5" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            Cannot be undone{u.why ? <span className="text-muted-foreground">. {u.why}</span> : null}
          </span>
        </div>
      ) : u.kind === "unsaid" ? (
        <div className="text-xs text-muted-foreground">How to undo it wasn't given</div>
      ) : (
        <div className="flex min-w-0 items-start gap-2">
          <span className="shrink-0 text-xs text-muted-foreground" style={{ lineHeight: "26px" }}>
            Undo
          </span>
          <div className="min-w-0 flex-1 rounded-md bg-muted/50 px-2" style={{ paddingBlock: 4 }}>
            <CommandText pieces={u.reading.pieces} className="text-[11.5px] leading-[1.6]" />
          </div>
          {u.reading.refuse ? null : <Copy text={u.reading.command} what={`the command that undoes ${r.what}`} />}
        </div>
      )}
      {u.kind === "command" && (u.reading.refuse || u.reading.lookalikes.length) ? (
        <div className="text-xs leading-snug" style={{ color: u.reading.refuse ? palette.tone.bad : palette.tone.warn }}>
          {u.reading.refuse ?? `Check it: ${u.reading.lookalikes.slice(0, 3).join(", ")}`}
        </div>
      ) : null}
    </li>
  );
}
