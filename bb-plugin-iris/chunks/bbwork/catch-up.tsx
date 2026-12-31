// CatchUp: what happened since the person last looked, a few lines per section and the rest one tap
// away. Rules live in core/catchup.ts; bb:since reads bb. The agent adds what bb can't know, such
// as what was decided.

import { useMemo, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Glyph, Shimmer, cn, str, useEnv, useNow } from "@iris/ui";
import { CATCH_CAP, CATCH_LABEL, type CatchItem, type CatchKind, type CatchSection, catchSections, catchSummary, mergeCatch, readCatchItems, readSince } from "../../core/catchup";
import { isPendingValue } from "../../core/evaluate";
import { ageText } from "../../core/thread-status";
import type { ViewProps } from "../../ui/render";
import { FOCUS } from "../agents-kit";
import { DataProblems, MoreButton, NOT_READ, Notes, Unavailable, fold, glue, moreText, readLive, sentence, sourceSpec } from "./kit";
import { sampleSince } from "./samples";

const LOOK: Record<CatchKind, { icon: string; tone?: "warn" | "bad" }> = {
  waiting: { icon: "circle-alert", tone: "warn" },
  failed: { icon: "circle-x", tone: "bad" },
  landed: { icon: "git-merge" },
  decided: { icon: "scale" },
  finished: { icon: "circle-check" },
  running: { icon: "circle-dashed" },
};
const STEP = 50;

export function CatchUpView({ props }: ViewProps) {
  const env = useEnv();
  const now = useNow(30_000);
  const pending = isPendingValue(props.since) || isPendingValue(props.items);
  const live = props.live !== false;
  const sample = live && !env.threadId;
  const since = pending ? undefined : props.since;
  // A time bb can't read is said once, here, rather than asked of the server.
  const asked = readSince(since, now);
  const read = pending || !asked.ok || !live ? NOT_READ : sample ? { ...NOT_READ, value: sampleSince } : readLive(env, sourceSpec("since", { since: asked.at === null ? undefined : since }));
  const got = read.value && typeof read.value === "object" ? (read.value as { since?: unknown; basis?: unknown; items?: unknown; notes?: unknown }) : null;
  const model = useMemo(() => {
    const given = readCatchItems(props.items, Date.now());
    const theirs = readCatchItems(got?.items, Date.now());
    const at = typeof got?.since === "number" ? got.since : asked.ok ? asked.at : null;
    return { at, m: catchSections(mergeCatch(given.items, theirs.items), at, given.problems) };
  }, [props.items, got?.items, got?.since, asked.ok ? asked.at : null]); // eslint-disable-line react-hooks/exhaustive-deps
  if (pending || read.loading) return <Shimmer className="h-40" />;
  if (!asked.ok) return env.streaming ? <Shimmer className="h-40" /> : <Unavailable>{sentence(asked.error)}</Unavailable>;
  const { at, m } = model;
  if (read.error && !m.total) return <Unavailable>{sentence(read.error)}</Unavailable>;
  const notes = Array.isArray(got?.notes) ? got.notes.filter((n): n is string => typeof n === "string").map(sentence) : [];
  return (
    <div className="min-w-0">
      {str(props.title) ? <div className="mb-0.5 break-words text-xs text-muted-foreground">{str(props.title)}</div> : null}
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="min-w-0 break-words text-[15px] font-semibold leading-snug tracking-[-0.01em]">
          {glue(catchSummary(m, at, now))}
        </span>
        {sample ? <span className="text-xs text-muted-foreground">Sample data</span> : null}
      </div>
      {got?.basis === "day" ? <div className="mt-0.5 text-xs text-muted-foreground">Nothing says when you last looked, so this covers the last 24 hours.</div> : null}
      {m.sections.length ? (
        <div className="mt-2.5">
          {m.sections.map((s, k) => (
            <Section key={s.kind} s={s} ruled={k > 0} now={now} sample={sample} />
          ))}
        </div>
      ) : null}
      <Notes items={[read.error ? `bb's part is missing: ${sentence(read.error)}` : null, ...notes]} />
      <DataProblems items={m.problems} />
    </div>
  );
}

function Section({ s, ruled, now, sample }: { s: CatchSection; ruled: boolean; now: number; sample: boolean }) {
  const tone = useEnv().palette.tone;
  const [count, setCount] = useState(CATCH_CAP[s.kind]);
  const look = LOOK[s.kind];
  const shown = fold(s.items.length, count);
  const more = s.items.length - shown;
  return (
    <section className={cn("min-w-0 py-2.5 @lg/iris:grid @lg/iris:grid-cols-[7.5rem_minmax(0,1fr)]", ruled && "border-t border-border")} style={{ columnGap: 12 }} aria-label={CATCH_LABEL[s.kind]}>
      <h3 className="flex items-center gap-1.5 mb-1 text-[12.5px] font-medium leading-5" style={{ alignSelf: "start" }}>
        <Glyph name={look.icon} size={14} color={look.tone ? tone[look.tone] : undefined} className={cn("shrink-0", !look.tone && "text-muted-foreground")} />
        {CATCH_LABEL[s.kind]}
      </h3>
      <div className="min-w-0">
        <ul className="space-y-1.5">
          {s.items.slice(0, shown).map((i, k) => (
            <Line key={`${i.threadId ?? i.href ?? ""}${i.title}${k}`} i={i} now={now} sample={sample} />
          ))}
        </ul>
        {more > 0 ? <MoreButton onClick={() => setCount((c) => c + STEP)}>{moreText(more, STEP)}</MoreButton> : null}
      </div>
    </section>
  );
}

function Line({ i, now, sample }: { i: CatchItem; now: number; sample: boolean }) {
  const env = useEnv();
  const navigate = useBbNavigate();
  const go = i.href ? () => env.perform([{ $iris: "action", kind: "openUrl", args: [i.href as string] }]) : i.threadId && i.threadId !== env.threadId ? () => void (sample || navigate.toThread(i.threadId as string)) : null;
  return (
    <li className="flex min-w-0 items-start gap-3 text-[13px] leading-5">
      <div className="min-w-0 flex-1">
        {go ? (
          <button type="button" onClick={go} title={i.href ? "Open the link" : "Open the thread"} className={cn("iris-hit max-w-full rounded-md break-words text-left hover:underline", FOCUS)}>
            {i.title}
          </button>
        ) : (
          <span className="break-words">{i.title}</span>
        )}
        {i.detail ? <div className="break-words text-xs text-muted-foreground">{i.detail}</div> : null}
      </div>
      {i.at ? <span className="shrink-0 whitespace-nowrap text-xs leading-5 tabular-nums text-muted-foreground">{ageText(i.at, now)}</span> : null}
    </li>
  );
}
