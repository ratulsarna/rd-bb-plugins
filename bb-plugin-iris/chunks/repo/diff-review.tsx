// DiffReview (chunk "repo"): the person goes through a change, comments on lines or ranges, accepts
// or rejects hunks and hands the agent one precise summary. It changes no files. Parsing, anchoring
// and the summary live in core/diffreview.ts; a thread's own changes come from bb, as Changes reads them.

import { useRpc } from "@get-bb/plugin-sdk/app";
import { Glyph, Shimmer, cn, str, useBound, useEnv, useWidth } from "@iris/ui";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { type Anchor, type DiffHunk, type DiffLine, type DiffReviewState, type LineComment, type ReviewFile, type Verdict, allComments, anchorLineComments, commentOn, firstLines, hasReview, hunkSpan, keepDraft, packReview, parseDiff, readReview, reviewAnswer, sameSpot } from "../../core/diffreview";
import { isPendingValue } from "../../core/evaluate";
import { parseChangesTarget, parsePathFilter, targetKey, type ChangedFile } from "../../core/project";
import { hasPlainSubmit } from "../../core/proposals";
import type { RpcContract } from "../../shared/rpc";
import type { ViewProps } from "../../ui/render";
import { Chevron, FOCUS, Nothing, tint } from "../agents-kit";
import { PRIMARY, Problems, SECONDARY, useMemory } from "../codework-kit";
import { SAMPLE_DIFF } from "./samples";

/** Files that start open, and lines of one file drawn before "Show the rest". */
const OPEN_FILES = 8;
const OPEN_LINES = 200;
const LINES_CAP = 400;
const MORE_LINES = 1000;
/** Files of a branch whose patches are read; the rest are named. */
const MAX_FILES = 60;

interface Change {
  files: ReviewFile[];
  problems: string[];
  note?: string;
}

export function DiffReviewView(p: ViewProps) {
  const { props, text } = p;
  const env = useEnv();
  const given = props.patch !== undefined ? props.patch : text?.trim() ? text : undefined;
  if (isPendingValue(given)) return <Shimmer className="h-56" />;
  if (given !== undefined) return <PatchReview {...p} patch={typeof given === "string" ? given : ""} />;
  if (!env.threadId) return <PatchReview {...p} patch={SAMPLE_DIFF} sample />;
  return <LiveReview {...p} />;
}

function PatchReview({ patch, sample, ...p }: ViewProps & { patch: string; sample?: boolean }) {
  const path = str(p.props.path);
  const change = useMemo<Change>(() => parseDiff(patch, path), [patch, path]);
  // Not kept by the patch's own text: when it changes, comments follow their lines or are named as left behind.
  return <Review {...p} change={change} identity={["patch", path ?? null]} sample={sample} />;
}

/** The thread's own changes: the branch against its base, or what target says. */
function LiveReview(p: ViewProps) {
  const env = useEnv();
  const rpc = useRpc<RpcContract>();
  const target = parseChangesTarget(p.props.target);
  const paths = parsePathFilter(p.props.path);
  const wire = target.ok ? targetKey(target.value) : null;
  const pathKey = JSON.stringify(paths.ok ? paths.value : null);
  const [state, setState] = useState<{ change: Change | null; error: string | null; busy: boolean }>({ change: null, error: null, busy: true });
  const run = useRef(0);
  const read = useCallback(async () => {
    const n = ++run.current;
    const threadId = env.threadId;
    if (!threadId) return;
    setState((s) => ({ ...s, busy: true }));
    const done = (next: { change?: Change; error: string | null }) => {
      if (n === run.current) setState((s) => ({ change: next.change ?? s.change, error: next.error, busy: false }));
    };
    try {
      const r = await rpc.call("project_changes", { threadId, target: wire, paths: JSON.parse(pathKey) as string[] | null });
      if (!r.ok) return done({ error: r.error });
      const shown = r.files.slice(0, MAX_FILES);
      const out: Change = { files: [], problems: [] };
      const skipped: string[] = [];
      const patches = await Promise.all(
        shown.map(async (f) => {
          if (f.binary || f.tooLarge) return null;
          if (r.patches[f.path]) return r.patches[f.path];
          const one = await rpc.call("project_patch", { threadId, target: wire, path: f.path, revision: f.revision });
          return one.ok ? one.patch : null;
        }),
      );
      shown.forEach((f, k) => {
        const patch = patches[k];
        const file = patch ? parseDiff(patch.patch, f.path).files[0] : undefined;
        if (!file && !f.binary) skipped.push(f.path);
        out.files.push(file ? { ...file, path: f.path, previous: f.previousPath, kind: kindOf(f) } : { path: f.path, previous: f.previousPath, kind: kindOf(f), binary: f.binary, added: f.additions, removed: f.deletions, hunks: [] });
        if (patch?.truncated) out.problems.push(`the diff of ${f.path} is cut short by bb`);
      });
      if (skipped.length) out.problems.push(`bb gave no diff for ${skipped.slice(0, 3).join(", ")}${skipped.length > 3 ? ` and ${skipped.length - 3} more` : ""}`);
      if (r.files.length > shown.length || r.truncated) out.problems.push(`showing the first ${shown.length} of ${r.files.length}${r.truncated ? " or more" : ""} changed files`);
      const s = r.scope;
      out.note = s.kind === "commit" ? `Commit ${s.sha?.slice(0, 7)}` : s.kind === "uncommitted" || s.onBase || s.noBase ? "Uncommitted changes" : `${s.branch ?? "This checkout"} against ${s.base}`;
      done({ change: out, error: null });
    } catch (e) {
      done({ error: e instanceof Error ? e.message : String(e) });
    }
  }, [env.threadId, rpc, wire, pathKey]);
  useEffect(() => {
    void read();
    return () => void run.current++;
  }, [read]);
  if (!target.ok) return <Problems list={[target.error]} what="<DiffReview>" />;
  if (!paths.ok) return <Problems list={[paths.error]} what="<DiffReview>" />;
  if (!state.change) return state.error ? <Nothing>{state.error}</Nothing> : <Shimmer className="h-56" />;
  // The person decides when the diff moves on: nothing shifts under a comment being written.
  return <Review {...p} change={state.change} identity={[wire, pathKey]} refresh={{ busy: state.busy, error: state.error, run: () => void read() }} />;
}

const kindOf = (f: ChangedFile): ReviewFile["kind"] => (f.kind === "added" ? "added" : f.kind === "deleted" ? "deleted" : f.kind === "renamed" ? "renamed" : "modified");

/** The comment being written (its lines and words) and the saved one it replaces. */
interface Editing {
  on: LineComment;
  old: LineComment | null;
  /** What takes the focus when the editor opens under another line. */
  focus: "text" | "less" | "more" | "none";
}

/** Where the open editor is in the diff as it is now. */
interface Place {
  hunk: string;
  from: number;
  to: number;
}

const FIELD = "iris-field min-h-14 w-full min-w-0 resize-y rounded-lg bg-card px-2.5 py-1.5 text-[13px] ring-1 ring-border outline-none placeholder:text-muted-foreground focus-visible:ring-foreground/40";
const NO_COMMENTS: Anchor[] = [];

function Review({ props, node, change, identity, sample, refresh }: ViewProps & { change: Change; identity: unknown; sample?: boolean; refresh?: { busy: boolean; error: string | null; run: () => void } }) {
  const env = useEnv();
  const { palette } = env;
  const { files } = change;
  const inPicker = Boolean(env.submit);
  const plainSubmit = inPicker && hasPlainSubmit(env.runtime.program.nodes);
  // A card's own Submit sends its states, so without a bind the review still needs one.
  const [bound, setBound, name] = useBound({ bind: str(props.bind) ?? (plainSubmit ? "review" : undefined) });
  const [saved, setSaved] = useMemory<unknown>(node, "review", identity);
  const review = useMemo(() => readReview(name ? bound : saved), [name, bound, saved]);
  const latest = useRef(review);
  latest.current = review;
  const write = (next: DiffReviewState) => {
    latest.current = next;
    if (!name) return setSaved(packReview(next));
    // The state holds what the agent reads too, so a picker's own Submit sends a full answer.
    const a = reviewAnswer(files, next);
    setBound({ ...packReview(next), rejected: a.rejected, undecided: a.undecided, summary: a.summary });
  };
  const [box, width] = useWidth<HTMLDivElement>();
  // Words left in an open editor come back with the card.
  const [editing, setEditing] = useState<Editing | null>(() => (review.draft ? { ...review.draft, focus: "none" } : null));
  const spotKey = editing ? JSON.stringify({ ...editing.on, note: "" }) : "";
  const place = useMemo<Place | null>(() => {
    const a = editing ? anchorLineComments(files, [editing.on]).at[0] : undefined;
    return a ? { hunk: a.hunk, from: a.from, to: a.to } : null;
  }, [files, spotKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Reading the state gives new objects each time; typing must not make every line of the diff new.
  const commentsKey = JSON.stringify(review.comments);
  const comments = useMemo(() => review.comments, [commentsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const { at, lost } = useMemo(() => anchorLineComments(files, comments), [files, comments]);
  const byHunk = useMemo(() => {
    const out = new Map<string, Anchor[]>();
    for (const a of at) out.set(a.hunk, [...(out.get(a.hunk) ?? []), a]);
    return out;
  }, [at]);
  const hunks = useMemo(() => files.flatMap((f) => f.hunks), [files]);
  const accepted = hunks.filter((h) => review.hunks[h.id] === "accept").length;
  const rejected = hunks.filter((h) => review.hunks[h.id] === "reject").length;
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  const [gone, setGone] = useState(false);

  // With words written on it, even an empty diff keeps the review on screen.
  if (!files.length && !editing && !hasReview(files, review)) return <div ref={box}>{change.problems.length ? <Problems list={change.problems} what="<DiffReview>" /> : <Nothing>{refresh ? "Nothing has changed yet" : "The diff is empty"}</Nothing>}</div>;

  const setComment = (old: LineComment | null, next: LineComment | null) => {
    const rest = latest.current.comments.filter((c) => c !== old && !(old && sameSpot(c, old)) && !(next && sameSpot(c, next)));
    write({ ...latest.current, comments: next && next.note.trim() ? [...rest, next] : rest });
  };
  /** Types into, moves or closes the editor. Its words are saved as they are typed, so nothing drops them. */
  const edit = (next: Editing | null) => {
    setEditing(next);
    const draft = next?.on.note.trim() ? { on: next.on, old: next.old } : null;
    if (draft || latest.current.draft) write({ ...latest.current, draft });
  };
  const keep = () => {
    // Emptied and saved, the comment it replaced goes.
    if (editing?.old && !editing.on.note.trim()) setComment(editing.old, null);
    else if (latest.current.draft) write(keepDraft(latest.current));
    setEditing(null);
  };
  /** Opens the editor on some lines, with the comment already there. On the lines being written on it only takes the focus. */
  const openOn = (hunkId: string, from: number, to: number, stretch: boolean) => {
    const file = files.find((f) => f.hunks.some((h) => h.id === hunkId));
    const hunk = file?.hunks.find((h) => h.id === hunkId);
    if (!file || !hunk?.lines[to]) return;
    const here = place?.hunk === hunkId ? place : null;
    if (stretch && editing && here) return edit({ ...editing, on: commentOn(file, hunk, from, to, editing.on.note), focus: "text" });
    // The comment being rewritten is the editor's now, wherever its lines were.
    const mine = byHunk.get(hunkId)?.find((a) => a.from === from && a.to === to && !(editing?.old && sameSpot(a.comment, editing.old)))?.comment ?? null;
    if (editing && here && from >= here.from && to <= here.to && !mine) {
      box.current?.querySelector<HTMLElement>('[data-edit="text"]')?.focus();
      return;
    }
    // Moving on keeps the words written so far as a comment on their lines.
    const kept = keepDraft(latest.current);
    const next: Editing = { on: commentOn(file, hunk, from, to, mine?.note ?? ""), old: mine, focus: "text" };
    setEditing(next);
    if (kept !== latest.current || mine) write({ ...kept, draft: mine ? { on: next.on, old: mine } : null });
  };
  const decide = (ids: string[], v: Verdict | null) => {
    const next = { ...latest.current.hunks };
    for (const id of ids) {
      if (v) next[id] = v;
      else delete next[id];
    }
    write({ ...latest.current, hunks: next });
  };
  const ready = hasReview(files, review);
  const send = () => {
    keep();
    if (!hasReview(files, latest.current)) return;
    const a = reviewAnswer(files, latest.current);
    if (!inPicker) return env.perform([{ $iris: "action", kind: "insert", args: [a.summary] }]);
    const rest = { ...env.runtime.answers() };
    if (name) delete rest[name];
    env.submit?.({ ...rest, ...a });
  };
  const said = allComments(review).length;
  const words = [said ? `${said} ${said === 1 ? "comment" : "comments"}` : "", accepted ? `${accepted} accepted` : "", rejected ? `${rejected} rejected` : ""].filter(Boolean).join(", ");
  const undecided = hunks.filter((h) => !review.hunks[h.id]);
  let lines = 0;
  const paths = new Map<string, number>();

  return (
    <div ref={box} className="min-w-0">
      {change.problems.length ? (
        <div className="mb-2">
          <Problems list={change.problems} what="<DiffReview>" />
        </div>
      ) : null}
      <div className="mb-2 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="min-w-0 break-words text-[13.5px] font-semibold">{str(props.title) ?? change.note ?? "Review this change"}</span>
        <span className="text-[12px] text-muted-foreground">
          {str(props.title) && change.note ? `${change.note}, ` : ""}
          {files.length.toLocaleString("en-US")} {files.length === 1 ? "file" : "files"}
          {sample ? ", a sample" : ""}
        </span>
        <span className="ml-auto inline-flex items-center gap-2">
          <Counts added={added} removed={removed} />
          {refresh ? (
            <button type="button" onClick={refresh.run} aria-label="Read the changes again" title="Read the changes again" className={cn("iris-hit grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-state-hover hover:text-foreground", FOCUS)}>
              <Glyph name="refresh-cw" size={13} className={cn(refresh.busy && "iris-spin")} />
            </button>
          ) : null}
        </span>
      </div>
      {refresh?.error ? <p className="mb-2 text-[12px] text-muted-foreground">Showing the last diff read. {refresh.error}</p> : null}
      {files.length ? null : <Nothing>{refresh ? "Nothing in the diff any more" : "The diff is empty"}</Nothing>}
      <div className="flex min-w-0 flex-col gap-2.5">
        {files.map((f, k) => {
          const size = f.hunks.reduce((n, h) => n + h.lines.length, 0);
          lines += size;
          // By name, not by place in the list: a refresh that adds a file must not fold the ones being read.
          const nth = (paths.get(f.path) ?? 0) + 1;
          paths.set(f.path, nth);
          return (
            <FileSection
              key={`${f.path}:${nth}`}
              file={f}
              startOpen={k === 0 || (k < OPEN_FILES && lines <= OPEN_LINES)}
              wide={width >= 560}
              review={review}
              comments={byHunk}
              editing={editing}
              place={place && f.hunks.some((h) => h.id === place.hunk) ? place : null}
              onOpen={openOn}
              onEdit={edit}
              onKeep={keep}
              onComment={setComment}
              onDecide={decide}
            />
          );
        })}
      </div>
      {editing && !place ? (
        <div className="mt-2.5 rounded-[10px] bg-muted/40 px-3 py-2 text-[12.5px]" role="group" aria-label="Your unsaved comment">
          <p className="text-muted-foreground">The lines you were writing about have since changed. Your words are still here.</p>
          <p className="mt-1 font-mono text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">
            {editing.on.file}:{editing.on.line} {editing.on.quote}
          </p>
          <textarea rows={2} value={editing.on.note} onChange={(e) => edit({ ...editing, on: { ...editing.on, note: e.target.value } })} aria-label="Your unsaved comment" className={cn("mt-1.5", FIELD)} />
          <div className="mt-1.5 flex items-center justify-end gap-1.5">
            <button type="button" className={cn("iris-hit", SECONDARY, "h-7 px-3 text-[12px] ring-0")} onClick={() => edit(null)}>
              Discard
            </button>
            <button type="button" className={cn("iris-hit", PRIMARY, "h-7 px-3 text-[12px]")} disabled={!editing.on.note.trim()} onClick={keep}>
              Keep comment
            </button>
          </div>
        </div>
      ) : null}
      {lost.length ? (
        <div className="mt-2.5 rounded-[10px] bg-muted/40 px-3 py-2 text-[12.5px]">
          <button type="button" onClick={() => setGone(!gone)} aria-expanded={gone} className={cn("iris-hit flex items-center gap-1 text-muted-foreground hover:text-foreground", FOCUS)}>
            <Chevron open={gone} />
            {lost.length} {lost.length === 1 ? "comment is" : "comments are"} on lines that have since changed
          </button>
          {gone
            ? lost.map((c, k) => (
                <div key={k} className="mt-1.5 flex min-w-0 items-start gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">
                      {c.file}:{c.line} {c.quote}
                    </span>
                    <span className="block whitespace-pre-wrap break-words">{c.note}</span>
                  </span>
                  <button type="button" onClick={() => setComment(c, null)} aria-label={`Delete the comment on ${c.file} line ${c.line}`} className={cn("iris-hit grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-state-hover hover:text-foreground", FOCUS)}>
                    <Glyph name="trash-2" size={13} />
                  </button>
                </div>
              ))
            : null}
        </div>
      ) : null}
      <textarea
        rows={2}
        value={review.note}
        onChange={(e) => write({ ...latest.current, note: e.target.value })}
        placeholder="Overall note, if there is one"
        aria-label="Overall note on this change"
        className={cn("mt-3", FIELD)}
      />
      <div className="mt-2 flex min-w-0 flex-wrap items-center justify-end gap-2">
        <span className={cn("min-w-0 text-[12px] tabular-nums text-muted-foreground", width >= 560 ? "flex-1" : "w-full")} aria-live="polite">
          {words ? `${words}${undecided.length && (accepted || rejected) ? `, ${undecided.length} left` : ""}` : "Choose a line number to comment on it"}
        </span>
        {undecided.length && hunks.length > 1 ? (
          <button type="button" className={cn("iris-hit", SECONDARY)} onClick={() => decide(undecided.map((h) => h.id), "accept")}>
            <Glyph name="list-checks" size={14} />
            {undecided.length === hunks.length ? "Accept all" : "Accept the rest"}
          </button>
        ) : null}
        {plainSubmit ? null : (
          <button type="button" className={cn("iris-hit", PRIMARY)} disabled={!ready || env.streaming} onClick={send}>
            {inPicker ? "Send review" : "Add review to message"}
            <Glyph name="arrow-up" size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

function Counts({ added, removed }: { added: number; removed: number }) {
  const { palette } = useEnv();
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] tabular-nums">
      <span style={{ color: `var(--diff-added, ${palette.tone.good})` }}>+{added.toLocaleString("en-US")}</span>
      <span style={{ color: `var(--diff-removed, ${palette.tone.bad})` }}>−{removed.toLocaleString("en-US")}</span>
    </span>
  );
}

const KIND_WORD: Partial<Record<ReviewFile["kind"], string>> = { added: "new", deleted: "deleted", renamed: "renamed" };

interface SectionProps {
  file: ReviewFile;
  startOpen: boolean;
  wide: boolean;
  review: DiffReviewState;
  comments: Map<string, Anchor[]>;
  editing: Editing | null;
  /** Where the editor is, when it is in this file. */
  place: Place | null;
  onOpen: (hunk: string, from: number, to: number, stretch: boolean) => void;
  onEdit: (e: Editing | null) => void;
  onKeep: () => void;
  onComment: (old: LineComment | null, next: LineComment | null) => void;
  onDecide: (ids: string[], v: Verdict | null) => void;
}

/** What the lines of a file call. One object for the section's whole life, so typing redraws only the editor. */
interface Acts {
  line: (hunk: string, k: number, shift: boolean) => void;
  focus: (hunk: string, k: number) => void;
  open: (hunk: string, from: number, to: number) => void;
  decide: (hunk: string, v: Verdict | null) => void;
  remove: (c: LineComment, hunk: string, k: number) => void;
  type: (note: string) => void;
  stretch: (to: number, focus: "less" | "more") => void;
  keep: () => void;
  cancel: () => void;
}

function FileSection({ file: f, startOpen, wide, review, comments, editing, place, onOpen, onEdit, onKeep, onComment, onDecide }: SectionProps) {
  const { palette } = useEnv();
  const [open, setOpen] = useState(startOpen || place !== null);
  const [cap, setCap] = useState(LINES_CAP);
  const body = useRef<HTMLDivElement | null>(null);
  // Where a range starts. Kept apart from focus, which a click moves before Shift is read.
  const anchor = useRef<{ hunk: string; from: number } | null>(null);
  // One line of the file takes the Tab stop; arrows move it, Shift with an arrow stretches a range.
  const [focus, setFocus] = useState<Place | null>(null);
  const { shown, hidden } = firstLines(f.hunks, cap, place);
  const flat = shown.flatMap((s) => s.hunk.lines.slice(0, s.count).map((_, k) => ({ hunk: s.hunk.id, k })));
  const notes = f.hunks.reduce((n, h) => n + (comments.get(h.id)?.length ?? 0), 0);
  const drawn = shown.reduce((n, s) => n + (comments.get(s.hunk.id) ?? NO_COMMENTS).filter((a) => a.to < s.count).length, 0);
  const add = `var(--diff-added, ${palette.tone.good})`;
  const del = `var(--diff-removed, ${palette.tone.bad})`;
  const digits = Math.max(2, ...f.hunks.map((h) => String(Math.max(h.oldStart, h.newStart) + h.lines.length).length));
  const stop = focus && flat.some((x) => x.hunk === focus.hunk && x.k === focus.to) ? focus : flat[0] ? { hunk: flat[0].hunk, from: flat[0].k, to: flat[0].k } : null;

  const focusLine = (hunk: string, k: number) => requestAnimationFrame(() => body.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(`${hunk}:${k}`)}"]`)?.focus());
  const now: Acts = {
    line: (hunk, k, shift) => {
      const from = shift && anchor.current?.hunk === hunk ? anchor.current.from : k;
      if (!shift) anchor.current = { hunk, from: k };
      setFocus({ hunk, from, to: k });
      const writing = place?.hunk === hunk && k >= place.from && k <= place.to;
      const mine = shift || writing ? null : comments.get(hunk)?.find((a) => k >= a.from && k <= a.to && !(editing?.old && sameSpot(a.comment, editing.old)));
      if (mine) onOpen(hunk, mine.from, mine.to, false);
      else onOpen(hunk, Math.min(from, k), Math.max(from, k), shift);
    },
    focus: (hunk, k) => setFocus((s) => (s?.hunk === hunk && (s.to === k || s.from === k) ? s : { hunk, from: k, to: k })),
    open: (hunk, from, to) => onOpen(hunk, from, to, false),
    decide: (hunk, v) => onDecide([hunk], v),
    remove: (c, hunk, k) => (onComment(c, null), focusLine(hunk, k)),
    type: (note) => editing && onEdit({ ...editing, on: { ...editing.on, note } }),
    stretch: (to, what) => {
      const hunk = f.hunks.find((h) => h.id === place?.hunk);
      if (editing && place && hunk) onEdit({ ...editing, on: commentOn(f, hunk, place.from, to, editing.on.note), focus: what });
    },
    keep: () => (onKeep(), place && focusLine(place.hunk, place.to)),
    cancel: () => (onEdit(null), place && focusLine(place.hunk, place.to)),
  };
  const latest = useRef(now);
  latest.current = now;
  const acts = useMemo<Acts>(
    () => ({
      line: (...a) => latest.current.line(...a),
      focus: (...a) => latest.current.focus(...a),
      open: (...a) => latest.current.open(...a),
      decide: (...a) => latest.current.decide(...a),
      remove: (...a) => latest.current.remove(...a),
      type: (...a) => latest.current.type(...a),
      stretch: (...a) => latest.current.stretch(...a),
      keep: () => latest.current.keep(),
      cancel: () => latest.current.cancel(),
    }),
    [],
  );
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest?.("[data-line]");
    if (!el || !stop || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = flat.findIndex((x) => x.hunk === stop.hunk && x.k === stop.to);
    const key = e.key.toLowerCase();
    const step = e.key === "ArrowDown" || key === "j" ? 1 : e.key === "ArrowUp" || key === "k" ? -1 : 0;
    if (step) {
      e.preventDefault();
      e.stopPropagation();
      const next = flat[i + step];
      if (!next) return;
      // A range stays inside one hunk.
      if (e.shiftKey && next.hunk === stop.hunk) setFocus({ ...stop, to: next.k });
      else if (e.shiftKey) return;
      else {
        anchor.current = { hunk: next.hunk, from: next.k };
        setFocus({ hunk: next.hunk, from: next.k, to: next.k });
      }
      focusLine(next.hunk, next.k);
    } else if (e.key === "Enter" || key === "c") {
      e.preventDefault();
      onOpen(stop.hunk, Math.min(stop.from, stop.to), Math.max(stop.from, stop.to), false);
    } else if (key === "a" || key === "r") {
      e.preventDefault();
      const v = key === "a" ? "accept" : "reject";
      onDecide([stop.hunk], review.hunks[stop.hunk] === v ? null : v);
    }
  };

  return (
    <section className="min-w-0 overflow-hidden rounded-[10px] ring-1 ring-border" aria-label={f.path}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} style={{ minHeight: 40 }} className="flex w-full min-w-0 items-center gap-2 bg-muted/30 px-2.5 py-1.5 text-left hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--iris-accent)]">
        <Chevron open={open} />
        <span className="min-w-0 flex-1 font-mono text-[12px] leading-snug [overflow-wrap:anywhere]">
          {f.previous && f.previous !== f.path ? <span className="text-muted-foreground">{f.previous} → </span> : null}
          {f.path}
          {KIND_WORD[f.kind] ? <span className="font-sans text-[11.5px] text-muted-foreground"> {KIND_WORD[f.kind]}</span> : null}
        </span>
        {notes ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] tabular-nums text-muted-foreground" aria-label={`${notes} ${notes === 1 ? "comment" : "comments"}`}>
            <Glyph name="message-square" size={12} />
            {notes}
          </span>
        ) : null}
        <Counts added={f.added} removed={f.removed} />
      </button>
      {open ? (
        <div ref={body} onKeyDown={onKey} className="min-w-0 border-t border-border">
          {!f.hunks.length ? <div className="px-3 py-2 text-[12.5px] text-muted-foreground">{f.binary ? "A binary file; there are no lines to review" : f.kind === "renamed" ? "Renamed, nothing else changed" : "No diff to show for this file"}</div> : null}
          {shown.map(({ hunk: h, count }, n) => {
            const mine = place?.hunk === h.id ? place : null;
            const at = stop?.hunk === h.id ? stop : null;
            return <HunkBlock key={h.id} path={f.path} hunk={h} count={count} first={n === 0} wide={wide} digits={digits} add={add} del={del} good={palette.tone.good} bad={palette.tone.bad} verdict={review.hunks[h.id] ?? null} comments={comments.get(h.id) ?? NO_COMMENTS} editing={mine ? editing : null} from={mine?.from ?? -1} to={mine?.to ?? -1} stopFrom={at?.from ?? -1} stopTo={at?.to ?? -1} acts={acts} />;
          })}
          {hidden ? (
            <button type="button" onClick={() => setCap(Math.max(cap, flat.length) + MORE_LINES)} style={{ minHeight: 40 }} className={cn("flex w-full items-center border-t border-border px-3 text-left text-[12px] text-muted-foreground hover:bg-state-hover hover:text-foreground", FOCUS)}>
              Show {hidden > MORE_LINES ? `${MORE_LINES.toLocaleString("en-US")} more of ${hidden.toLocaleString("en-US")} hidden lines` : `${hidden.toLocaleString("en-US")} more ${hidden === 1 ? "line" : "lines"}`}
              {notes > drawn ? `, with ${notes - drawn} ${notes - drawn === 1 ? "comment" : "comments"}` : ""}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

interface HunkProps {
  path: string;
  hunk: DiffHunk;
  /** Lines of it that are drawn. */
  count: number;
  first: boolean;
  wide: boolean;
  digits: number;
  add: string;
  del: string;
  good: string;
  bad: string;
  verdict: Verdict | null;
  comments: Anchor[];
  editing: Editing | null;
  /** The editor's lines, and the lines the keyboard is on; -1 when elsewhere. */
  from: number;
  to: number;
  stopFrom: number;
  stopTo: number;
  acts: Acts;
}

const HunkBlock = memo(function HunkBlock({ path, hunk: h, count, first, wide, digits, add, del, good, bad, verdict, comments, editing, from, to, stopFrom, stopTo, acts }: HunkProps) {
  const span = hunkSpan(h);
  const tone = verdict === "accept" ? good : verdict === "reject" ? bad : null;
  const name = span.end > span.line ? `Lines ${span.line} to ${span.end}` : `Line ${span.line}`;
  const context = h.context ? <span className={cn("min-w-0 font-mono text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]", wide ? "flex-1" : "w-full pb-1 leading-snug")}>{h.context}</span> : null;
  const low = Math.min(stopFrom, stopTo);
  const high = Math.max(stopFrom, stopTo);
  const noted = new Set<number>();
  for (const a of comments) for (let k = a.from; k <= a.to; k++) noted.add(k);
  return (
    <div className={cn("relative min-w-0", !first && "border-t border-border")}>
      {tone ? <span aria-hidden className="absolute inset-y-0 left-0 z-[1] w-[3px]" style={{ background: tone }} /> : null}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 bg-muted/20 py-1 pl-3 pr-1.5 text-[12px]">
        <span className="shrink-0 tabular-nums text-muted-foreground">{name}</span>
        {wide ? context : null}
        <span className="ml-auto flex shrink-0 items-center gap-1" role="group" aria-label={`${name}: accept or reject`}>
          <VerdictButton on={verdict === "accept"} tone={good} icon="check" label={verdict === "accept" ? "Accepted" : "Accept"} onClick={() => acts.decide(h.id, verdict === "accept" ? null : "accept")} what={name} />
          <VerdictButton on={verdict === "reject"} tone={bad} icon="x" label={verdict === "reject" ? "Rejected" : "Reject"} onClick={() => acts.decide(h.id, verdict === "reject" ? null : "reject")} what={name} />
        </span>
        {wide ? null : context}
      </div>
      <div className="min-w-0 py-0.5 font-mono text-[12px] leading-5" role="group" aria-label={`${path}, ${name}. Arrow keys move between lines, Enter comments, A accepts, R rejects.`}>
        {h.lines.slice(0, count).map((l, k) => (
          <div key={k} className="min-w-0">
            <Row line={l} hunk={h.id} k={k} wide={wide} digits={digits} sign={l.kind === "add" ? add : l.kind === "del" ? del : null} lit={(k >= from && k <= to) || (low !== high && k >= low && k <= high)} noted={noted.has(k)} stop={k === stopTo} acts={acts} />
            {comments.map((a) => (a.to !== k || (editing?.old && sameSpot(a.comment, editing.old)) ? null : <CommentCard key={`${a.from}-${a.to}`} comment={a.comment} onEdit={() => acts.open(h.id, a.from, a.to)} onDelete={() => acts.remove(a.comment, h.id, k)} />))}
            {editing && to === k ? <Editor path={path} editing={editing} canShrink={to > from} canGrow={to < h.lines.length - 1} to={to} acts={acts} /> : null}
          </div>
        ))}
      </div>
    </div>
  );
});

const Row = memo(function Row({ line: l, hunk, k, wide, digits, sign, lit, noted, stop, acts }: { line: DiffLine; hunk: string; k: number; wide: boolean; digits: number; sign: string | null; lit: boolean; noted: boolean; stop: boolean; acts: Acts }) {
  const n = l.new ?? l.old;
  const numW = `${digits + 1}ch`;
  return (
    <div className="group/line flex min-w-0 items-stretch" style={{ background: lit ? tint("var(--iris-accent)", 16) : sign ? tint(sign, 12) : undefined }}>
      <button
        type="button"
        data-line={`${hunk}:${k}`}
        tabIndex={stop ? 0 : -1}
        onFocus={() => acts.focus(hunk, k)}
        onClick={(e) => acts.line(hunk, k, e.shiftKey)}
        aria-label={`${l.kind === "add" ? "Added line" : l.kind === "del" ? "Removed line" : "Line"} ${n}: ${l.text.trim() || "empty"}. ${noted ? "Has a comment" : "Comment"}`}
        className="relative flex shrink-0 select-none items-start gap-1 pl-2 pr-1 text-right text-[11px] tabular-nums text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--iris-accent)]"
      >
        {wide ? <span style={{ width: numW }}>{l.old ?? ""}</span> : null}
        <span style={{ width: numW }}>{wide ? (l.new ?? "") : n}</span>
        <span className={cn("flex w-3.5 items-start self-stretch pt-1 transition-opacity", noted ? "opacity-100" : "opacity-0 group-hover/line:opacity-100")} aria-hidden>
          <Glyph name={noted ? "message-square" : "plus"} size={12} />
        </span>
      </button>
      <span aria-hidden className="w-3.5 shrink-0 select-none text-center" style={sign ? { color: sign } : undefined}>
        {l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}
      </span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap pr-2 [overflow-wrap:anywhere]" style={{ tabSize: 2 }}>
        {l.text || " "}
      </span>
    </div>
  );
});

function VerdictButton({ on, tone, icon, label, what, onClick }: { on: boolean; tone: string; icon: string; label: string; what: string; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label={`${label}, ${what}`} onClick={onClick} className={cn("iris-hit inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] transition-colors", on ? "font-medium" : "text-muted-foreground hover:bg-state-hover hover:text-foreground", FOCUS)} style={on ? { background: tint(tone, 15), color: tone } : undefined}>
      <Glyph name={icon} size={13} />
      {label}
    </button>
  );
}

const spot = (c: { line: number; end: number; side: string; lines?: number }) => `${c.side === "old" ? "Removed line" : "Line"}${c.end > c.line ? `s ${c.line} to ${c.end}` : ` ${c.line}`}${c.lines ? `, ${c.lines} lines of the diff` : ""}`;

function CommentCard({ comment: c, onEdit, onDelete }: { comment: LineComment; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="mx-2 my-2 flex min-w-0 items-start gap-1 rounded-lg bg-card py-1.5 pl-3 pr-1 font-sans ring-1 ring-border">
      <button type="button" onClick={onEdit} aria-label={`Edit the comment on ${spot(c).toLowerCase()}`} className={cn("min-w-0 flex-1 rounded text-left", FOCUS)}>
        <span className="block text-[11.5px] leading-snug text-muted-foreground">{spot(c)}</span>
        <span className="block whitespace-pre-wrap break-words text-[13px] leading-snug">{c.note}</span>
      </button>
      <button type="button" onClick={onDelete} aria-label={`Delete the comment on ${spot(c).toLowerCase()}`} className={cn("iris-hit grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-state-hover hover:text-foreground", FOCUS)}>
        <Glyph name="trash-2" size={13} />
      </button>
    </div>
  );
}

function Editor({ path, editing, canShrink, canGrow, to, acts }: { path: string; editing: Editing; canShrink: boolean; canGrow: boolean; to: number; acts: Acts }) {
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (editing.focus === "none") return;
    root.current?.querySelector<HTMLElement>(`[data-edit="${editing.focus}"]:not(:disabled)`)?.focus({ preventScroll: true });
    // Only as it opens: the editor is a new one under each range's last line.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const c = editing.on;
  const step = "iris-hit grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-state-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-40";
  return (
    <div ref={root} className="mx-2 my-2 min-w-0 rounded-lg bg-card p-2 font-sans ring-1 ring-border">
      <div className="mb-1 flex min-w-0 items-center gap-1 pl-1 text-[12px] text-muted-foreground">
        <span className="min-w-0 flex-1 tabular-nums">{spot(c)}</span>
        {/* Stretching the range needs no Shift key, so it works on a phone as well. */}
        <button type="button" className={cn(step, FOCUS)} data-edit="less" disabled={!canShrink} onClick={() => acts.stretch(to - 1, "less")} aria-label="One line less" title="One line less">
          <Glyph name="minus" size={13} />
        </button>
        <button type="button" className={cn(step, FOCUS)} data-edit="more" disabled={!canGrow} onClick={() => acts.stretch(to + 1, "more")} aria-label="Add the next line" title="Add the next line">
          <Glyph name="plus" size={13} />
        </button>
      </div>
      <textarea
        data-edit="text"
        rows={2}
        value={c.note}
        onChange={(e) => acts.type(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            acts.cancel();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            acts.keep();
          }
        }}
        placeholder="What should change here?"
        aria-label={`Comment on ${spot(c).toLowerCase()} of ${path}`}
        className={FIELD}
      />
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <button type="button" className={cn("iris-hit", SECONDARY, "h-7 px-3 text-[12px] ring-0")} onClick={acts.cancel}>
          Cancel
        </button>
        <button type="button" className={cn("iris-hit", PRIMARY, "h-7 px-3 text-[12px]")} disabled={!c.note.trim() && !editing.old} onClick={acts.keep}>
          {editing.old ? "Save" : "Comment"}
        </button>
      </div>
    </div>
  );
}

