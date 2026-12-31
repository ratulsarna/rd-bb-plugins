// Inbox: everything that waits on the person, in every project, the longest wait first. It lists
// and links: the answer is always given in the thread itself, where bb draws the question.

import { useMemo } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Glyph, Shimmer, cn, str, useEnv, useNow } from "@iris/ui";
import { isPendingValue } from "../../core/evaluate";
import { INBOX_LABEL, type InboxItem, type InboxKind, inboxCounts, readInbox } from "../../core/inbox";
import { spanText } from "../../core/when";
import type { ViewProps } from "../../ui/render";
import { DataProblems, LIST, MoreButton, NOT_READ, ROW_FOCUS, Summary, Unavailable, moreText, readLive, sentence, usePaged } from "./kit";
import { sampleInbox } from "./samples";

const ICON: Record<InboxKind, string> = { question: "message-square", approval: "shield-check", plan: "list-checks", picker: "layout-grid", input: "text-cursor-input" };
const FALLBACK: Record<InboxKind, string> = { question: "A question for you", approval: "An approval", plan: "A plan to approve", picker: "Something to pick", input: "Waiting for your answer" };
const FIRST = 8;

export function InboxView({ props }: ViewProps) {
  const env = useEnv();
  const now = useNow(20_000);
  const given = props.items !== undefined;
  const sample = !given && !env.threadId;
  const read = given ? (isPendingValue(props.items) ? { ...NOT_READ, loading: true } : { ...NOT_READ, value: props.items }) : sample ? { ...NOT_READ, value: sampleInbox } : readLive(env, "bb:waiting?scope=all");
  const { items, problems } = useMemo(() => readInbox(read.value, Date.now()), [read.value]);
  const { shown, more, next } = usePaged(items.length, FIRST);
  if (read.loading) return <Shimmer className="h-32" />;
  if (read.error) return <Unavailable>{sentence(read.error)}</Unavailable>;
  const oldest = items[0]?.since ?? null;
  return (
    <div className="min-w-0">
      {items.length ? (
        <Summary title={str(props.title)} aside={sample ? "Sample data" : items.length > 1 ? inboxCounts(items) : null}>
          {items.length === 1 ? "1 thing waits on you" : `${items.length.toLocaleString("en-US")} wait on you`}
          {oldest !== null && items.length > 1 ? `, the oldest for ${spanText(Math.max(0, now - oldest))}` : ""}
        </Summary>
      ) : problems.length ? null : (
        <div role="status" className="flex items-center gap-2 py-1 text-[13px] text-muted-foreground">
          <Glyph name="circle-check" size={14} color={env.palette.tone.good} className="shrink-0" />
          Nothing waits on you
        </div>
      )}
      {items.length ? (
        <ul className={LIST}>
          {items.slice(0, shown).map((i, k) => (
            <Row key={`${i.threadId ?? ""}${i.since ?? ""}${k}`} i={i} now={now} sample={sample} />
          ))}
        </ul>
      ) : null}
      {more ? <MoreButton onClick={next}>{moreText(more)}</MoreButton> : null}
      <DataProblems items={problems} />
    </div>
  );
}

function Row({ i, now, sample }: { i: InboxItem; now: number; sample: boolean }) {
  const env = useEnv();
  const navigate = useBbNavigate();
  const own = i.own || (i.threadId !== null && i.threadId === env.threadId);
  const waited = i.since === null ? null : spanText(Math.max(0, now - i.since));
  const body = (
    <>
      <Glyph name={ICON[i.kind]} size={15} className="mt-0.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className={cn("block break-words text-[13px] leading-snug", !i.title && "text-muted-foreground")}>{i.title ?? FALLBACK[i.kind]}</span>
        <span className="mt-0.5 block break-words text-[11.5px] leading-snug text-muted-foreground">{[INBOX_LABEL[i.kind], own ? "This thread" : i.threadTitle, i.project].filter(Boolean).join(" · ")}</span>
      </span>
      {waited ? (
        <span className="shrink-0 whitespace-nowrap text-xs leading-5 tabular-nums text-muted-foreground">
          <span className="sr-only">waited </span>
          {waited}
        </span>
      ) : null}
    </>
  );
  return (
    <li>
      {i.threadId && !own ? (
        <button type="button" onClick={() => void (sample || navigate.toThread(i.threadId as string))} title="Open the thread" className={cn("flex w-full min-w-0 items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-muted/40", ROW_FOCUS)}>
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 items-start gap-2.5 px-2.5 py-2">{body}</div>
      )}
    </li>
  );
}
