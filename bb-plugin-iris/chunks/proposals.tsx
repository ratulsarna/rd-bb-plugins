// Proposals (chunk "review"): the agent recommends some of N items and the person chooses. Each item
// is a choice card that opens to its evidence, risk and a note; groups carry a count; quick picks
// take the recommended ones, all or none; a running count sits on the send button ("Build 3").
// Number keys toggle items and Cmd or Ctrl+Enter sends, through bb's question form host where bb
// binds them and plain key handling elsewhere. Without a picker or a bind it is a read-only ranked list.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import {
  type Level,
  type ProposalItem,
  type ProposalsAnswer,
  digitIndex,
  displayOrder,
  finalAnswer,
  groupProposals,
  hasPlainSubmit,
  isAnswerShape,
  levelLabel,
  normalizeProposals,
  quickPickState,
  readAnswer,
  readLevel,
  stateName,
  withOtherAnswers,
  setItemNote,
  setPicks,
  submitLabel,
  togglePick,
} from "../core/proposals";
import { Chip, Glyph, InlineError, Prose, cn, hostBindsKeys, str, useBound, useEnv, useQuestionHost } from "@iris/ui";
import type { ViewProps } from "../ui/render";

const EMPTY: ProposalsAnswer = { picks: [], notes: {}, note: "" };

/** Text fields keep their keys: number keys there type numbers. */
function editable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

/** A keyboard to press: hints only show where there is a fine pointer, so phones stay clean. */
function useFinePointer(): boolean {
  const [fine] = useState(() => typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches);
  return fine;
}

export function ProposalsView({ props }: ViewProps) {
  const env = useEnv();
  const key = JSON.stringify(props.items ?? null);
  const { items, problems } = useMemo(() => normalizeProposals(props.items), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const order = useMemo(() => displayOrder(items), [items]);
  const groups = useMemo(() => groupProposals(items), [items]);
  const plainSubmit = Boolean(env.submit) && hasPlainSubmit(env.runtime.program.nodes);
  // A picker sending with its own <Submit> needs the picks in the state it sends, bound or not.
  const [bound, setBound, name] = useBound({ bind: stateName(str(props.bind), plainSubmit) });
  const interactive = Boolean(name) || Boolean(env.submit);
  const ownSubmit = interactive && Boolean(env.submit) && !plainSubmit;
  const [local, setLocal] = useState<ProposalsAnswer>(EMPTY);
  const answer = readAnswer(name ? bound : local, items);
  const latest = useRef(answer);
  latest.current = answer;
  const write = (next: ProposalsAnswer) => {
    latest.current = next;
    if (name) setBound(next);
    else setLocal(next);
  };
  // The state holds the answer's shape from the start, so an answer sent untouched still says "none picked".
  const writes = Boolean(name && (env.runtime.hasState(name) || !str(props.bind)));
  const shaped = isAnswerShape(bound);
  useEffect(() => {
    if (writes && !shaped) setBound(readAnswer(bound, items));
  }, [writes, shaped]); // eslint-disable-line react-hooks/exhaustive-deps

  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const action = str(props.action) ?? "Build";
  const toggle = (id: string) => write(togglePick(latest.current, id, items));
  const send = (): boolean => {
    // AskPicker keeps a second send from going out, and lets the person retry when bb refuses one.
    if (!ownSubmit || env.streaming) return false;
    const a = finalAnswer(latest.current, items);
    if (!submitLabel(action, a)) return false;
    env.submit?.(withOtherAnswers(env.runtime.answers(), name, a));
    return true;
  };
  const sendRef = useRef(send);
  sendRef.current = send;
  const toggleAt = (i: number): boolean => {
    const item = order[i];
    if (!interactive || !item || env.streaming) return false;
    toggle(item.id);
    return true;
  };
  const toggleAtRef = useRef(toggleAt);
  toggleAtRef.current = toggleAt;

  // bb's own bindings while a waiting picker is open: the same keys its questions use, remappable.
  // Only in a waiting picker: a card in an earlier message never takes the keys of a question.
  const picker = env.mode === "picker";
  const host = useQuestionHost();
  const hostKeys = picker && interactive && hostBindsKeys(host);
  const onChoice = host?.registerChoiceHandler;
  const onAction = host?.registerActionHandler;
  useEffect(() => {
    if (!hostKeys || !onChoice || !onAction) return;
    const offChoice = onChoice((i) => toggleAtRef.current(i));
    const offAction = onAction((a) => (a === "submit" ? sendRef.current() : false));
    return () => {
      offChoice();
      offAction();
    };
  }, [hostKeys, onChoice, onAction]);
  // Elsewhere: in a waiting picker the keys work while focus is in the picker (or nowhere in
  // particular) and outside a text field; in a chat card only while focus is inside the list, so
  // typing in the composer never toggles an item.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!interactive || hostKeys || !picker) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target as Node | null;
      const area = root.current?.closest(".iris-picker") ?? root.current;
      if (!(t === document.body || t === document.documentElement || (t && area?.contains(t)))) return;
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        if (sendRef.current()) e.preventDefault();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || editable(e.target)) return;
      const i = digitIndex(e.key);
      if (i != null && toggleAtRef.current(i)) e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [interactive, hostKeys, picker]);
  const onRootKey = (e: ReactKeyboardEvent) => {
    if (!interactive || hostKeys || picker) return;
    if (e.metaKey || e.ctrlKey || e.altKey || editable(e.target)) return;
    const i = digitIndex(e.key);
    if (i != null && toggleAt(i)) e.preventDefault();
  };

  const fine = useFinePointer();
  const hint = (i: number): string | undefined => {
    if (!interactive || !fine) return undefined;
    if (hostKeys) return host?.shortcuts.get(String(i))?.label;
    return i < 9 ? String(i + 1) : undefined;
  };

  if (!items.length) return problems.length ? <InlineError error={new Error(problems[0])} context="<Proposals>" /> : <div className="text-xs text-muted-foreground">Proposals has no items</div>;
  const label = str(props.label);
  const recommended = items.filter((i) => i.recommended).map((i) => i.id);
  const quick = quickPickState(answer.picks, items);
  const sendLabel = submitLabel(action, finalAnswer(answer, items));
  const sendHint = ownSubmit && fine ? (hostKeys ? host?.actionShortcuts.get("submit")?.label : /Mac|iPhone|iPad/.test(typeof navigator === "undefined" ? "" : navigator.platform) ? "⌘ Enter" : "Ctrl Enter") : undefined;
  const busy = env.streaming;
  let index = -1;
  return (
    <div ref={root} className="min-w-0" data-question-form="" onKeyDown={onRootKey}>
      {problems.length ? <InlineError error={new Error(`${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ""}`)} context="<Proposals>" /> : null}
      {label || interactive ? (
        <div className="mb-2 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          {label ? <span className="min-w-0 text-[12.5px] text-muted-foreground">{label}</span> : <span />}
          {interactive ? (
            <span className="flex shrink-0 items-center gap-1" role="group" aria-label="Quick picks">
              {recommended.length ? (
                <QuickButton on={quick === "recommended"} disabled={busy} onClick={() => write(setPicks(latest.current, recommended, items))}>
                  Recommended
                  <span className="tabular-nums text-muted-foreground">{recommended.length}</span>
                </QuickButton>
              ) : null}
              <QuickButton on={quick === "all"} disabled={busy} onClick={() => write(setPicks(latest.current, items.map((i) => i.id), items))}>
                All
              </QuickButton>
              <QuickButton on={false} disabled={busy || !answer.picks.length} onClick={() => write(setPicks(latest.current, [], items))}>
                None
              </QuickButton>
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col gap-3">
        {groups.map((g, gk) => {
          const picked = g.items.filter((i) => answer.picks.includes(i.id)).length;
          return (
            <section key={g.name ?? `_${gk}`} className="min-w-0" aria-label={g.name ?? undefined}>
              {g.name ? (
                <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[11.5px] font-medium text-muted-foreground">
                  <span className="min-w-0">{g.name}</span>
                  <span className="shrink-0 tabular-nums">{interactive ? `${picked} of ${g.items.length}` : g.items.length}</span>
                </div>
              ) : null}
              <ul className="flex min-w-0 flex-col gap-1.5">
                {g.items.map((item) => {
                  index += 1;
                  const i = index;
                  return (
                    <ProposalCard
                      key={item.id}
                      item={item}
                      rank={i + 1}
                      interactive={interactive}
                      on={answer.picks.includes(item.id)}
                      open={open.has(item.id)}
                      note={answer.notes[item.id] ?? ""}
                      hint={hint(i)}
                      disabled={busy}
                      onToggle={() => toggle(item.id)}
                      onOpen={() =>
                        setOpen((s) => {
                          const n = new Set(s);
                          if (n.has(item.id)) n.delete(item.id);
                          else n.add(item.id);
                          return n;
                        })
                      }
                      onNote={(t) => write(setItemNote(latest.current, item.id, t))}
                    />
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      {interactive ? (
        <label className="mt-3 block min-w-0">
          <span className="mb-1 block text-[12.5px] text-muted-foreground">Note for the agent</span>
          <textarea
            rows={2}
            value={answer.note}
            disabled={busy}
            placeholder="Optional"
            onChange={(e) => write({ ...latest.current, note: e.target.value })}
            className="w-full resize-y rounded-lg bg-card px-3 py-2 text-[13.5px] leading-relaxed ring-1 ring-border outline-none placeholder:text-muted-foreground focus-visible:ring-foreground/40"
          />
        </label>
      ) : null}
      {interactive ? (
        <div
          className={cn(
            "flex min-w-0 items-center justify-end gap-3",
            ownSubmit ? "mt-1" : "mt-2",
            ownSubmit &&
              picker &&
              "-mx-1 w-[calc(100%+0.5rem)] px-1 pt-2 pb-1 group-data-[overflow]/picker:sticky group-data-[overflow]/picker:bottom-[calc(-1*var(--iris-picker-b,0px))] group-data-[overflow]/picker:mx-[calc(-1*var(--iris-picker-x,4px))] group-data-[overflow]/picker:w-[calc(100%+2*var(--iris-picker-x,4px))] group-data-[overflow]/picker:px-[var(--iris-picker-x,4px)] group-data-[overflow]/picker:pb-[calc(var(--iris-picker-b,0px)+0.25rem)] group-data-[overflow]/picker:z-[1] group-data-[overflow]/picker:border-t group-data-[overflow]/picker:border-border group-data-[overflow]/picker:[background:var(--iris-picker-bg,var(--card))]",
          )}
        >
          <span className="mr-auto text-xs tabular-nums text-muted-foreground" aria-live="polite">
            {answer.picks.length} of {items.length} picked
          </span>
          {ownSubmit ? (
            <>
              {sendHint ? <span className="hidden text-xs text-muted-foreground @md/iris:inline">{sendHint}</span> : null}
              <button
                type="button"
                disabled={!sendLabel || busy}
                onClick={send}
                aria-keyshortcuts={hostKeys ? host?.actionShortcuts.get("submit")?.ariaKeyshortcuts : "Meta+Enter Control+Enter"}
                className="iris-hit inline-flex h-8 w-fit shrink-0 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-medium text-background hover:opacity-90 disabled:opacity-50"
              >
                {sendLabel ?? action}
                <Glyph name="arrow-up" size={14} />
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function QuickButton({ on, disabled, onClick, children }: { on: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cn("iris-hit inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] ring-1 transition-colors disabled:opacity-50", on ? "iris-picked ring-transparent font-medium" : "ring-border text-muted-foreground hover:bg-state-hover hover:text-foreground")}
    >
      {children}
    </button>
  );
}

const RISK_TONE: Record<Level, string | undefined> = { high: "bad", medium: "warn", low: undefined };

/** Impact, effort and risk as one quiet line: "High impact · Effort S · Medium risk". Only a real risk takes a color. */
function Measures({ item }: { item: ProposalItem }) {
  const { palette } = useEnv();
  const parts: { text: string; color?: string }[] = [];
  const add = (kind: "impact" | "effort", v: string | undefined) => {
    if (!v) return;
    const level = readLevel(v);
    parts.push({ text: level && /^[a-z]{3,}$/i.test(v) ? `${levelLabel(level)} ${kind}` : `${kind === "impact" ? "Impact" : "Effort"} ${v}` });
  };
  add("impact", item.impact);
  add("effort", item.effort);
  if (item.riskLevel) {
    const tone = RISK_TONE[item.riskLevel];
    parts.push({ text: `${levelLabel(item.riskLevel)} risk`, color: tone ? palette.tone[tone as "bad" | "warn"] : undefined });
  }
  if (!parts.length) return null;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[12px] text-muted-foreground">
      {parts.map((p, k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          {k ? <span aria-hidden>·</span> : null}
          <span style={p.color ? { color: p.color } : undefined}>{p.text}</span>
        </span>
      ))}
    </span>
  );
}

function ProposalCard(p: {
  item: ProposalItem;
  rank: number;
  interactive: boolean;
  on: boolean;
  open: boolean;
  note: string;
  hint?: string;
  disabled: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onNote: (t: string) => void;
}) {
  const { item, interactive, on, open, note } = p;
  const hasDetails = item.evidence.length > 0 || !!item.riskText;
  const opens = hasDetails || interactive;
  const uid = useId();
  const panelId = `${uid}-panel`;
  const titleId = `${uid}-title`;
  const restId = `${uid}-rest`;
  const body = (
    <>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span id={titleId} className="text-[13.5px] font-medium [text-wrap:pretty]">
          {item.title}
        </span>
        {item.recommended ? (
<Chip tone="good">Recommended</Chip>
        ) : null}
      </span>
      <span id={restId} className="block">
        {item.detail ? <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground [text-wrap:pretty]">{item.detail}</span> : null}
        <Measures item={item} />
      </span>
    </>
  );
  return (
    <li className={cn("min-w-0 rounded-xl ring-1 transition-shadow", on ? "iris-picked ring-transparent" : "ring-border")}>
      <div className="flex min-w-0 items-start">
        {interactive ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={on}
            aria-labelledby={titleId}
            aria-describedby={restId}
            disabled={p.disabled}
            onClick={p.onToggle}
            className={cn("flex min-w-0 flex-1 items-start gap-2.5 rounded-xl py-2.5 pl-3 pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground/40 disabled:cursor-default", !on && "hover:bg-state-hover")}
          >
            <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-[5px] ring-[1.5px]", on ? "bg-foreground ring-foreground" : "ring-border")}>{on ? <Glyph name="check" size={11} className="text-background" /> : null}</span>
            <span className="min-w-0 flex-1">{body}</span>
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-start gap-2.5 py-2.5 pl-3 pr-1">
            <span className="mt-px w-4 shrink-0 text-right text-[13px] font-medium tabular-nums text-muted-foreground">{p.rank}</span>
            <span className="min-w-0 flex-1">{body}</span>
          </div>
        )}
        <span className="flex shrink-0 items-center gap-1 py-2 pr-2">
          {p.hint ? (
            <kbd className="grid h-5 place-items-center rounded-md px-1.5 font-sans text-[11px] tabular-nums text-muted-foreground ring-1 ring-border" aria-hidden>
              {p.hint}
            </kbd>
          ) : null}
          {opens ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              aria-label={`${hasDetails ? "Evidence and note" : "Note"} for ${item.title}`}
              onClick={p.onOpen}
              className="iris-hit grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-state-hover hover:text-foreground"
            >
              <Glyph name={hasDetails ? "chevron-down" : note ? "message-square" : "message-square-plus"} size={15} className={cn("transition-transform", hasDetails && open && "rotate-180")} />
            </button>
          ) : null}
        </span>
      </div>
      {open ? (
        <div id={panelId} className={cn("min-w-0 border-t pt-2 pr-3 pb-2.5 pl-[2.375rem]", on ? "border-transparent" : "border-border/60")}>
          <div className="flex min-w-0 flex-col gap-2">
            {item.evidence.length ? (
              <div className="min-w-0">
                <div className="mb-0.5 text-[11.5px] font-medium text-muted-foreground">Evidence</div>
                <ul className="min-w-0 space-y-0.5">
                  {item.evidence.map((e, k) => (
                    <li key={k} className="flex min-w-0 items-baseline gap-2">
                      <span className="shrink-0 text-[12.5px] text-muted-foreground" aria-hidden>
                        •
                      </span>
                      <Prose text={e} className="text-[12.5px] leading-snug break-words" />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {item.riskText ? (
              <div className="min-w-0">
                <div className="mb-0.5 text-[11.5px] font-medium text-muted-foreground">Risk</div>
                <div className="text-[12.5px] leading-snug break-words">{item.riskText}</div>
              </div>
            ) : null}
            {interactive ? (
              <input
                value={note}
                disabled={p.disabled}
                onChange={(e) => p.onNote(e.target.value)}
                placeholder="Note on this item (optional)"
                aria-label={`Note on ${item.title}`}
                className="iris-field h-8 w-full rounded-lg bg-card px-3 text-[13px] ring-1 ring-border outline-none placeholder:text-muted-foreground focus-visible:ring-foreground/40"
              />
            ) : null}
          </div>
        </div>
      ) : note ? (
        <div className="flex min-w-0 items-start gap-1.5 px-3 pb-2.5 pl-[2.375rem] text-[12px] text-muted-foreground">
          <Glyph name="message-square" size={13} className="mt-px" />
          <span className="min-w-0 break-words">{note}</span>
        </div>
      ) : null}
    </li>
  );
}
