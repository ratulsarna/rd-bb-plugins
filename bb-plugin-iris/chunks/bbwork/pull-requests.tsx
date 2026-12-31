// PullRequests: several pull requests, the ones that need somebody first, each with one phrase for
// what blocks it. Rules live in core/pullrequests.ts; bb:prs reads GitHub through the gh CLI.

import { useId, useMemo, useState } from "react";
import { Glyph, Shimmer, cn, num, str, useEnv, useNow, useWidth } from "@iris/ui";
import { isPendingValue } from "../../core/evaluate";
import { type PrItem, type PrRow, prRollup, prRows, readPullRequests } from "../../core/pullrequests";
import { ageText } from "../../core/thread-status";
import type { ViewProps } from "../../ui/render";
import { Chevron, FOCUS, Nothing } from "../agents-kit";
import { CHECKS, CheckBar, MERGE, PR_STATE, REVIEW } from "../pr-kit";
import { DataProblems, LIST, MoreButton, NOT_READ, Notes, Summary, Unavailable, glue, moreText, readLive, sentence, sourceSpec, usePaged } from "./kit";
import { samplePrs } from "./samples";

const FIRST_OPEN = 12;
const FIRST_DONE = 3;
/** Under this the phrase goes below the title. */
const WIDE = 520;

export function PullRequestsView({ props }: ViewProps) {
  const env = useEnv();
  const [box, width] = useWidth<HTMLDivElement>();
  const now = useNow(30_000, { ref: box });
  const given = props.items !== undefined;
  const sample = !given && !env.threadId;
  const read = given ? (isPendingValue(props.items) ? { ...NOT_READ, loading: true } : { ...NOT_READ, value: props.items }) : sample ? { ...NOT_READ, value: samplePrs } : readLive(env, sourceSpec("prs", { state: props.state, author: props.author, label: props.label, limit: num(props.limit) }));
  const model = useMemo(() => {
    const list = readPullRequests(read.value, Date.now());
    return { list, rows: prRows(list.items) };
  }, [read.value]);
  if (read.loading) return <Shimmer className="h-40" />;
  if (read.error) return <Unavailable>{sentence(read.error)}</Unavailable>;
  const { list, rows } = model;
  const done = rows.filter((r) => r.verdict.group === "merged" || r.verdict.group === "closed");
  const open = rows.filter((r) => !done.includes(r));
  const scope = [str(props.author) ? (props.author === "@me" ? "yours" : `by ${str(props.author)}`) : null, str(props.label) ? `labeled ${str(props.label)}` : null].filter(Boolean).join(", ");
  const state = str(props.state) ?? "open";
  return (
    <div ref={box} className="min-w-0">
      {rows.length ? (
        <Summary title={str(props.title)} aside={sample ? "Sample data" : scope ? scope[0].toUpperCase() + scope.slice(1) : null}>
          {glue(prRollup(rows))}
        </Summary>
      ) : list.problems.length ? null : (
        <Nothing>{given ? "No pull requests" : `No ${state === "all" ? "" : `${state} `}pull requests${scope ? ` ${scope}` : ""}`}</Nothing>
      )}
      {open.length ? <PrList rows={open} first={FIRST_OPEN} now={now} wide={width >= WIDE} /> : null}
      {done.length ? (
        <div className={cn(open.length > 0 && "mt-2.5")}>
          <PrList rows={done} first={open.length ? FIRST_DONE : FIRST_OPEN} now={now} wide={width >= WIDE} />
        </div>
      ) : null}
      <Notes items={[list.more ? `More pull requests match; these are the newest ${list.items.length}` : null, list.note]} />
      <DataProblems items={list.problems} />
    </div>
  );
}

function PrList({ rows, first, now, wide }: { rows: PrRow[]; first: number; now: number; wide: boolean }) {
  const { shown, more, next } = usePaged(rows.length, first);
  return (
    <>
      <ul className={LIST}>
        {rows.slice(0, shown).map((r, k) => (
          <PrLine key={r.pr.url ?? r.pr.number ?? k} row={r} now={now} wide={wide} />
        ))}
      </ul>
      {more ? <MoreButton onClick={next}>{moreText(more)}</MoreButton> : null}
    </>
  );
}

const PHRASE_ICON = { good: "circle-check", bad: "circle-x", warn: "clock", info: "circle-dashed", neutral: "circle-minus" } as const;

function PrLine({ row, now, wide }: { row: PrRow; now: number; wide: boolean }) {
  const { pr, verdict } = row;
  const env = useEnv();
  const tone = env.palette.tone;
  const [open, setOpen] = useState(false);
  const panel = useId();
  const done = verdict.group === "merged" || verdict.group === "closed";
  const look = PR_STATE[pr.state];
  const go = pr.url ? () => env.perform([{ $iris: "action", kind: "openUrl", args: [pr.url as string] }]) : null;
  const more = hasDetails(pr) && !done;
  const age = done ? (pr.endedAt ? `${pr.state} ${ageText(pr.endedAt, now)}` : "") : pr.createdAt ? `opened ${ageText(pr.createdAt, now)}` : pr.updatedAt ? `updated ${ageText(pr.updatedAt, now)}` : "";
  const meta = [pr.author, pr.head, age].filter(Boolean).join(" · ");
  const name = (
    <>
      {pr.title}
      {pr.number !== null ? <span className="font-normal text-muted-foreground"> #{pr.number}</span> : null}
    </>
  );
  // Merged and closed rows say it with the icon and the age; a phrase would say it a third time.
  const phrase = done ? null : (
    <span className="flex min-w-0 items-start gap-1.5 text-[12.5px] leading-snug">
      <Glyph name={verdict.group === "attention" && verdict.tone === "warn" ? "circle-alert" : PHRASE_ICON[verdict.tone]} size={14} color={tone[verdict.tone]} className="mt-0.5 shrink-0" />
      <span className="min-w-0 break-words text-left">{verdict.phrase}</span>
      {more ? <Chevron open={open} className="mt-[3px]" /> : null}
    </span>
  );
  const phraseBox = phrase ? (
    more ? (
      <button type="button" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => setOpen(!open)} className={cn("iris-hit block rounded-md", FOCUS)} title={open ? "Hide the details" : "Show checks, review and branches"}>
        {phrase}
      </button>
    ) : (
      phrase
    )
  ) : null;
  return (
    <li className={cn("px-2.5 py-2", done && "text-muted-foreground")}>
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="mt-0.5 shrink-0" title={look.label}>
          <Glyph name={look.icon} size={15} color={done ? undefined : tone[look.tone]} />
          <span className="sr-only">{look.label}: </span>
        </span>
        <div className="min-w-0 flex-1">
          {go ? (
            <button type="button" onClick={go} title="Open on GitHub" className={cn("iris-hit block max-w-full rounded-md break-words text-left text-[13px] leading-snug hover:underline", !done && "font-medium", FOCUS)}>
              {name}
            </button>
          ) : (
            <div className={cn("break-words text-[13px] leading-snug", !done && "font-medium")}>{name}</div>
          )}
          {meta ? <div className="mt-0.5 break-words text-[11.5px] leading-snug text-muted-foreground">{meta}</div> : null}
          {!wide && phraseBox ? <div className="mt-1.5 flex">{phraseBox}</div> : null}
        </div>
        {wide && phraseBox ? (
          <div className="flex shrink-0 justify-end" style={{ maxWidth: "44%" }}>
            {phraseBox}
          </div>
        ) : null}
      </div>
      {open && more ? <PrDetails id={panel} pr={pr} /> : null}
    </li>
  );
}

const hasDetails = (pr: PrItem) => pr.checks.total > 0 || pr.checks.failing.length > 0 || pr.review !== null || pr.mergeability !== null || pr.base !== null || pr.labels.length > 0;

function PrDetails({ id, pr }: { id: string; pr: PrItem }) {
  const env = useEnv();
  const tone = env.palette.tone;
  const c = pr.checks;
  const merge = pr.mergeability === "behind" ? { label: `Behind ${pr.base ?? "its base"}`, tone: "warn" as const, icon: "circle-minus" } : pr.mergeability ? MERGE[pr.mergeability === "no_conflicts" ? "mergeable" : pr.mergeability] : null;
  const lines = [c.state === "unknown" ? null : CHECKS[c.state], pr.review ? REVIEW[pr.review] : null, merge].filter((x) => x !== null);
  const hidden = c.failed - c.failing.length;
  return (
    <div id={id} className="mt-2 space-y-2 border-t border-border pt-2 text-[12.5px] leading-snug" style={{ marginLeft: 25 }}>
      {lines.map((l, k) => (
        <div key={l.label} className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <Glyph name={l.icon} size={14} color={tone[l.tone]} className="shrink-0" />
            <span className="shrink-0">{l.label}</span>
            {k === 0 && c.total ? (
              <span className="ml-auto flex min-w-0 items-center">
                <CheckBar checks={c} />
              </span>
            ) : null}
          </div>
          {k === 0 && c.failing.length ? (
            <ul className="mt-1.5 space-y-1.5" style={{ paddingLeft: 22 }}>
              {c.failing.map((f, n) => (
                <li key={n} className="min-w-0">
                  {f.url ? (
                    <button type="button" onClick={() => env.perform([{ $iris: "action", kind: "openUrl", args: [f.url as string] }])} title="Open the check" className={cn("iris-hit inline-flex max-w-full items-start gap-1.5 rounded-md text-left hover:underline", FOCUS)}>
                      <span className="min-w-0 break-words">{f.name}</span>
                      <Glyph name="external-link" size={12} className="mt-0.5 shrink-0 text-muted-foreground" />
                    </button>
                  ) : (
                    <span className="break-words">{f.name}</span>
                  )}
                </li>
              ))}
              {hidden > 0 ? <li className="text-muted-foreground">and {hidden} more</li> : null}
            </ul>
          ) : null}
          {k === 0 && c.running.length ? (
            <div className="mt-1 break-words text-muted-foreground" style={{ paddingLeft: 22 }}>
              Running: {c.running.join(", ")}
            </div>
          ) : null}
        </div>
      ))}
      {pr.base || pr.labels.length ? (
        <div className="break-words text-[11.5px] text-muted-foreground">{[pr.base ? `Into ${pr.base}${pr.head ? ` from ${pr.head}` : ""}` : null, pr.labels.length ? `Labels: ${pr.labels.join(", ")}` : null, pr.autoMerge ? "Merges by itself when ready" : null].filter(Boolean).join(" · ")}</div>
      ) : null}
    </div>
  );
}
