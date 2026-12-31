// Command: a command an agent suggests, which the person can run with their own click.
//
// The command is written by an agent, so this view is a security boundary:
// - It shows every character (core/command.ts) and won't run or copy one that hides any.
// - Run only opens a question. The question is a modal dialog in the browser's top layer, drawn by
//   this file, so nothing a card draws can cover or restyle it. It freezes the exact text it shows
//   and runs that text, whatever the card's source says by then.
// - Only a real press of the dialog's own button counts, a moment after it opened, once.
// - It runs through bb's own app session (useSdk), never through Iris's server, which has no way
//   to run anything. Sandboxed iris-app and iris-react frames have no message for it.
// - Nothing here starts a run from an effect: a reload only looks up a run that was already made.
import { useBbNavigate, useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import { Chip, Glyph, cn, literalStrings, str, useEnv, useNow, usePausableInterval } from "@iris/ui";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { type Span, parseAnsi, spanStyle } from "../../core/ansi";
import { type CommandReading, outputLines, plainWords, readCommand, readRisk, writtenOut } from "../../core/command";
import { ARM_MS, type CommandTarget, type Confirmation, type RunState, type TerminalsApi, askToRun, dismiss, findRun, interrupt, readRun, runConfirmed, wasStopped } from "../../core/command-run";
import { isPendingValue } from "../../core/evaluate";
import { formatWhen } from "../../core/forecast";
import type { RpcContract } from "../../shared/rpc";
import type { ViewProps } from "../../ui/render";
import { useMemory } from "../tools-kit";
import { CommandText, Copy, FOCUS_RING, PRIMARY, QUIET, SECONDARY } from "./kit";

type Sdk = { terminals?: TerminalsApi; hosts?: { get(args: { hostId: string }): Promise<{ name: string; status: string }> } };
/** Where it would run, or why it can't. */
type Place = { state: "loading" } | { state: "none"; why: string } | { state: "ok"; target: CommandTarget; offline: boolean };

interface Remembered {
  id: string;
  at: number;
  /** The person stopped it, kept so the card says so after a reload too. */
  stopped?: boolean;
}
interface Run extends Remembered {
  now: RunState | null;
}

const POLL_MS = 1000;
/** Lines a command may take in the card before it scrolls in a box of its own. */
const TALL = 14;
/** After Ctrl-C, how long a program gets before Stop offers to close its terminal. */
const PATIENCE_MS = 3000;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The thread's own folder and machine, asked from bb; nothing the agent wrote goes into it. */
function usePlaceReader(threadId: string | null, sdk: Sdk): () => Promise<Place> {
  const rpc = useRpc<RpcContract>();
  const latest = useRef({ rpc, sdk });
  latest.current = { rpc, sdk };
  return useCallback(async () => {
    const { rpc, sdk } = latest.current;
    if (!threadId) return { state: "none", why: "It runs only inside a bb thread" };
    if (!sdk.terminals) return { state: "none", why: "This bb can't open terminals from a card" };
    const info = await rpc.call("thread_info", { threadId, fresh: true });
    if (!info.environmentId || !info.workspacePath || !info.hostId) return { state: "none", why: "This thread has no folder to run it in" };
    const host = await sdk.hosts?.get({ hostId: info.hostId }).catch(() => null);
    return { state: "ok", target: { threadId, environmentId: info.environmentId, folder: info.workspacePath, hostId: info.hostId, machine: host?.name ?? info.hostId }, offline: host ? host.status !== "connected" : false };
  }, [threadId]);
}

export function CommandView({ props, text, node }: ViewProps) {
  const env = useEnv();
  const sdk = useSdk() as unknown as Sdk;
  const given = text?.trim() ? text : props.command;
  const pending = isPendingValue(given);
  const raw = pending ? "" : typeof given === "string" ? given : (str(given) ?? "");
  const reading = useMemo(() => readCommand(raw), [raw]);
  const what = plainWords(props.what);
  const risk = readRisk(props.risk);
  // Only a command written out in the block runs: one put together from a file, a feed or an input
  // is not the agent's alone, and could carry someone else's text.
  const written = writtenOut({ text, given, attrs: node.attrs, literals: () => literalStrings(env.source), fromFile: env.fromFile });
  const usable = !pending && !env.streaming && node.closed !== false;

  const readPlace = usePlaceReader(env.mode === "gallery" ? null : env.threadId, sdk);
  const [place, setPlace] = useState<Place>({ state: "loading" });
  useEffect(() => {
    let on = true;
    readPlace().then(
      (p) => on && setPlace(p),
      (e: unknown) => on && setPlace({ state: "none", why: `bb couldn't say where it would run: ${errorText(e)}` }),
    );
    return () => {
      on = false;
    };
  }, [readPlace]);

  const [saved, setSaved] = useMemory<Remembered>(node, "run", reading.command);
  const [run, setRun] = useState<Run | null>(null);
  const [asking, setAsking] = useState<Confirmation | null>(null);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const terminals = sdk.terminals;
  const terminalsRef = useRef(terminals);
  terminalsRef.current = terminals;

  // Back after a reload: find the run this card already made, to show it. It is never started again.
  const threadId = env.threadId;
  const savedId = saved && typeof saved === "object" && typeof saved.id === "string" ? saved.id : null;
  const savedAt = saved && typeof saved.at === "number" ? saved.at : 0;
  const savedStopped = !!saved && saved.stopped === true;
  useEffect(() => {
    const t = terminalsRef.current;
    if (!savedId || !threadId || !t || run?.id === savedId || starting) return;
    let on = true;
    void findRun(t, savedId, threadId, reading.command).then((found) => {
      if (on && found) setRun((cur) => cur ?? { id: found.id, at: savedAt || found.createdAt, stopped: savedStopped, now: null });
    });
    return () => {
      on = false;
    };
  }, [savedId, savedAt, savedStopped, threadId, reading.command, run?.id, starting]);
  // Another command in the same place (the agent edited the block) starts clean.
  const shownFor = useRef(reading.command);
  if (shownFor.current !== reading.command) {
    shownFor.current = reading.command;
    if (run) setRun(null);
    if (problem) setProblem(null);
  }

  // One question at a time: held from the click until the dialog is up or bb couldn't say where.
  const asks = useRef(false);
  const ask = async (e: MouseEvent) => {
    if (!e.nativeEvent.isTrusted || asking || starting || asks.current) return;
    asks.current = true;
    setProblem(null);
    try {
      // Asked again at the click: the thread may have moved since the card drew.
      const p = await readPlace();
      setPlace(p);
      if (p.state === "ok" && !p.offline) setAsking(askToRun(reading, p.target, performance.now()));
    } catch (err) {
      setProblem(`Couldn't ask bb where it would run: ${errorText(err)}`);
    } finally {
      asks.current = false;
    }
  };
  const cancel = () => {
    if (asking) dismiss(asking);
    setAsking(null);
  };
  const confirm = (c: Confirmation) => {
    const t = terminalsRef.current;
    if (!t || starting) return;
    setAsking(null);
    setStarting(true);
    setRun(null);
    const at = Date.now();
    const pressed = performance.now();
    // The person agreed to one folder on one machine: if the thread has moved since the dialog opened, nothing runs.
    readPlace()
      .then((p) => {
        const same = p.state === "ok" && p.target.environmentId === c.target.environmentId && p.target.folder === c.target.folder && p.target.hostId === c.target.hostId;
        if (same) return runConfirmed(t, c, pressed);
        dismiss(c);
        setPlace(p);
        throw new Error("this thread moved to another folder after you were asked, so look at it again");
      })
      .then(
        (session) => {
          setRun({ id: session.id, at, now: null });
          setSaved({ id: session.id, at });
        },
        (err: unknown) => setProblem(`It didn't start: ${errorText(err)}`),
      )
      .finally(() => setStarting(false));
  };

  const live = run !== null && (run.now === null || run.now.status === "running" || run.now.status === "starting");
  const canRun = usable && !reading.refuse && written && place.state === "ok" && !place.offline && !live && !starting;
  const why = pending || !usable || reading.refuse ? null : place.state === "none" ? place.why : place.state === "ok" && place.offline ? `${place.target.machine} is offline` : !written ? (env.fromFile ? "It can be copied but not run, because this card comes from a file" : "It can be copied but not run, because it isn't written out in the card") : null;

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {str(props.title) ? <div className="text-[13.5px] font-semibold [overflow-wrap:anywhere]">{plainWords(props.title, 200)}</div> : null}
      {what ? <div className="text-[13px] leading-relaxed [overflow-wrap:anywhere] [text-wrap:pretty]">{what}</div> : null}
      {reading.lines + reading.command.length / 90 > TALL ? (
        <div tabIndex={0} role="group" aria-label="The command" className={cn("overflow-y-auto rounded-lg", FOCUS_RING)} style={{ maxHeight: 300 }}>
          <CommandBox reading={reading} />
        </div>
      ) : (
        <CommandBox reading={reading} pending={pending} />
      )}
      <Warnings reading={reading} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" style={{ flexBasis: 200 }}>
          {risk ? <RiskChip risk={risk} /> : null}
          {place.state === "ok" ? <Where target={place.target} /> : null}
          {why ? <span className="min-w-0 [overflow-wrap:anywhere]">{why}</span> : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {reading.command && !reading.refuse && usable ? <Copy text={reading.command} what="the command" /> : null}
          {/* Outside bb (the gallery, the website) Run shows, off, beside why. */}
          {(place.state === "none" && env.threadId) || reading.refuse || !written || pending ? null : (
            <button type="button" className={run ? SECONDARY : PRIMARY} disabled={!canRun} onClick={(e) => void ask(e)} aria-haspopup="dialog">
              <Glyph name={starting ? "loader-circle" : run && !live ? "rotate-cw" : "play"} size={13} className={starting ? "iris-spin" : undefined} />
              {starting ? "Starting" : live ? "Running" : run ? "Run again" : "Run"}
            </button>
          )}
        </div>
      </div>
      {problem ? <Line tone="bad">{problem}</Line> : null}
      {run && terminals ? (
        <RunPanel
          key={run.id}
          run={run}
          terminals={terminals}
          onState={(now) => setRun((cur) => (cur?.id === run.id ? { ...cur, now } : cur))}
          onStop={() => {
            setRun((cur) => (cur?.id === run.id ? { ...cur, stopped: true } : cur));
            setSaved({ id: run.id, at: run.at, stopped: true });
          }}
        />
      ) : null}
      {asking ? <ConfirmDialog key={asking.terminalId} confirmation={asking} reading={reading.command === asking.command ? reading : readCommand(asking.command)} what={what} risk={risk} onCancel={cancel} onConfirm={confirm} /> : null}
    </div>
  );
}

function CommandBox({ reading, pending, children }: { reading: CommandReading; pending?: boolean; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2 rounded-lg bg-muted/50 px-3 py-2.5">
      <span aria-hidden className="shrink-0 select-none font-mono text-[12.5px] leading-[1.6] text-muted-foreground">
        $
      </span>
      <div className="min-w-0 flex-1">{reading.command ? <CommandText pieces={reading.pieces} /> : <span className="text-[12.5px] text-muted-foreground">{pending ? "Loading the command" : "No command given"}</span>}</div>
      {children}
    </div>
  );
}

function Line({ tone, icon, children }: { tone: "warn" | "bad"; icon?: string; children: ReactNode }) {
  const { palette } = useEnv();
  return (
    <div className="flex min-w-0 items-start gap-1.5 text-xs leading-snug" role={tone === "bad" ? "alert" : undefined}>
      <Glyph name={icon ?? (tone === "bad" ? "octagon-alert" : "triangle-alert")} size={13} className="mt-px" color={palette.tone[tone]} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

/** What Iris itself sees: why it won't run, lookalikes, and what the command plainly does. */
function Warnings({ reading: r }: { reading: CommandReading }) {
  if (!r.command || (!r.refuse && !r.lookalikes.length && !r.facts.length)) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {r.refuse ? <Line tone="bad">{r.refuse}</Line> : null}
      {r.lookalikes.length ? (
        <Line tone="warn">
          Some characters aren't what they look like: {r.lookalikes.slice(0, 5).join(", ")}
          {r.lookalikes.length > 5 ? ` and ${r.lookalikes.length - 5} more` : ""}
        </Line>
      ) : null}
      {r.facts.length ? <Line tone="warn">{r.facts.join(". ")}</Line> : null}
    </div>
  );
}

function RiskChip({ risk }: { risk: NonNullable<ReturnType<typeof readRisk>> }) {
  return (
    <Chip tone={risk.tone === "neutral" ? undefined : risk.tone} icon={risk.tone === "neutral" ? undefined : "triangle-alert"}>
      {risk.word}
    </Chip>
  );
}

function Where({ target }: { target: CommandTarget }) {
  return (
    <>
      <span className="inline-flex min-w-0 items-start gap-1">
        <Glyph name="folder" size={12} className="mt-0.5" />
        <span className="min-w-0 font-mono text-[11.5px] [overflow-wrap:anywhere]">{target.folder}</span>
      </span>
      <span className="inline-flex min-w-0 items-start gap-1">
        <Glyph name="monitor" size={12} className="mt-0.5" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{target.machine}</span>
      </span>
    </>
  );
}

// ---------- the question ----------

function ConfirmDialog({ confirmation: c, reading, what, risk, onCancel, onConfirm }: { confirmation: Confirmation; reading: CommandReading; what: string | null; risk: ReturnType<typeof readRisk>; onCancel: () => void; onConfirm: (c: Confirmation) => void }) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const scroll = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const bodyId = useId();
  const [armed, setArmed] = useState(false);
  // A command longer than its box must be scrolled to its end before Run works.
  const [seen, setSeen] = useState(false);
  const look = useCallback(() => {
    const el = scroll.current;
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) setSeen(true);
  }, []);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const back = document.activeElement as HTMLElement | null;
    // The top layer: above everything a card can draw, with the rest of the page inert.
    if (!el.open) el.showModal();
    cancelRef.current?.focus();
    look();
    const t = setTimeout(() => setArmed(true), ARM_MS);
    return () => {
      clearTimeout(t);
      if (el.open) el.close();
      back?.focus?.();
    };
  }, [look]);
  const ready = armed && seen;
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      // Nothing inside reaches the card or bb: no handler around this Command sees its clicks or keys.
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onCancel();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="text-foreground"
      style={{ position: "fixed", inset: 0, width: "100vw", height: "100dvh", maxWidth: "none", maxHeight: "none", margin: 0, border: 0, padding: 12, display: "grid", placeItems: "center", background: "color-mix(in oklab, var(--background) 80%, transparent)", cursor: "default", textAlign: "left" }}
    >
      <div className="flex min-h-0 w-full flex-col rounded-[14px] bg-card" style={{ maxWidth: 560, maxHeight: "calc(100dvh - 24px)", boxShadow: "0 0 0 1px var(--border), 0 24px 60px -20px rgb(0 0 0 / 0.5)" }}>
        <div className="shrink-0 px-5 pt-5 text-[15px] font-semibold" id={titleId}>
          Run this command?
        </div>
        <div id={bodyId} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-3">
          <div ref={scroll} onScroll={look} tabIndex={0} role="group" aria-label="The exact command" className={cn("shrink-0 overflow-y-auto rounded-lg", FOCUS_RING)} style={{ maxHeight: "40dvh" }}>
            <CommandBox reading={reading} />
          </div>
          {reading.lines > 1 ? <div className="text-xs text-muted-foreground">{reading.lines} lines, run one after another</div> : null}
          <Warnings reading={reading} />
          <dl className="grid shrink-0 gap-x-4 gap-y-1.5 text-[13px]" style={{ gridTemplateColumns: "max-content minmax(0, 1fr)" }}>
            <dt className="text-muted-foreground">Folder</dt>
            <dd className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{c.target.folder}</dd>
            <dt className="text-muted-foreground">Machine</dt>
            <dd className="[overflow-wrap:anywhere]">{c.target.machine}</dd>
            {what || risk ? (
              <>
                <dt className="text-muted-foreground">Agent's note</dt>
                <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  {what ? <span className="min-w-0 [overflow-wrap:anywhere]">{what}</span> : null}
                  {risk ? <RiskChip risk={risk} /> : null}
                </dd>
              </>
            ) : null}
          </dl>
          <div className="text-xs leading-snug text-muted-foreground">It runs once, as you, in a new terminal in this thread. Whatever it changes is not undone by closing it.</div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">
          {seen ? null : <span className="mr-auto text-xs text-muted-foreground">Scroll to the end of the command first</span>}
          <button ref={cancelRef} type="button" className={SECONDARY} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={PRIMARY} disabled={!ready} onClick={(e) => e.nativeEvent.isTrusted && ready && onConfirm(c)}>
            <Glyph name="play" size={13} />
            Run
          </button>
        </div>
      </div>
    </dialog>
  );
}

// ---------- the run ----------

function RunPanel({ run, terminals, onState, onStop }: { run: Run; terminals: TerminalsApi; onState: (s: RunState) => void; onStop: () => void }) {
  const env = useEnv();
  const { palette } = env;
  const navigate = useBbNavigate();
  const box = useRef<HTMLDivElement | null>(null);
  const log = useRef<HTMLPreElement | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [stopAt, setStopAt] = useState<number | null>(null);
  const s = run.now;
  const live = s === null || s.status === "running" || s.status === "starting";
  const now = useNow(1000, { ref: box, on: live });

  const busy = useRef(false);
  const onStateRef = useRef(onState);
  onStateRef.current = onState;
  const read = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    readRun(terminals, run.id)
      .then(
        (next) => {
          setFailed(null);
          onStateRef.current(next);
        },
        // The last output stays on screen; the next read may work.
        (e: unknown) => setFailed(`Couldn't read the terminal: ${errorText(e)}`),
      )
      .finally(() => (busy.current = false));
    // The SDK client may be a new object on each render; the run's id is what decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run.id]);
  useEffect(() => read(), [read]);
  usePausableInterval(read, POLL_MS, { on: live, ref: box });

  const lines = useMemo(() => outputLines(s?.output ?? ""), [s?.output]);
  // Follows the end of the output unless the person scrolled up to read.
  const follow = useRef(true);
  useLayoutEffect(() => {
    if (log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [lines]);

  const stop = () => {
    const force = stopAt !== null;
    setStopAt(stopAt ?? Date.now());
    const act = async () => {
      // It may have ended by itself since the last look: then there is nothing to stop, and it says how it ended.
      const now = await readRun(terminals, run.id);
      if (now.status !== "running" && now.status !== "starting") return onState(now);
      await (force ? terminals.close({ terminalId: run.id, mode: "force" }) : interrupt(terminals, run.id));
      onStop();
      if (force) onState({ ...now, exitCode: null, status: "stopped" });
      else read();
    };
    act().catch((e: unknown) => {
      if (!force) setStopAt(null);
      setFailed(`Couldn't stop it: ${errorText(e)}`);
    });
  };
  const openTerminal = async () => {
    const ok = await navigate.experimental_openTerminal?.({ terminalId: run.id }).catch(() => false);
    if (!ok) setFailed("bb can't show this terminal here; it is in the thread's terminal panel");
  };

  const stopped = !!s && wasStopped(s, run.stopped === true);
  const good = s?.status === "exited" && s.exitCode === 0 && !stopped;
  const word = live ? "Running" : stopped ? "Stopped" : s.status === "disconnected" ? "Lost contact with the machine" : good ? "Finished" : s.exitCode === null ? "Ended" : `Failed with exit code ${s.exitCode}`;
  const color = live ? palette.tone.info : good ? palette.tone.good : !stopped && s.status === "exited" && s.exitCode !== null ? palette.tone.bad : palette.tone.warn;
  const secs = Math.max(0, Math.round((now - run.at) / 1000));
  return (
    <div ref={box} className="min-w-0 rounded-lg ring-1 ring-border">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5" style={{ minHeight: 40 }}>
        <span role="status" className="inline-flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium">
          <Glyph name={live ? "loader-circle" : good ? "circle-check" : stopped ? "square" : "circle-alert"} size={14} color={color} className={live ? "iris-spin" : undefined} />
          {word}
        </span>
        <span className="text-xs tabular-nums text-muted-foreground">{live ? (secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`) : `started ${formatWhen(run.at, now)}`}</span>
        {live ? (
          <span className="ml-auto flex items-center gap-1">
            <button type="button" className={QUIET} onClick={() => void openTerminal()}>
              <Glyph name="square-terminal" size={13} />
              Open terminal
            </button>
            <button type="button" className={QUIET} onClick={stop} disabled={stopAt !== null && now - stopAt < PATIENCE_MS}>
              <Glyph name="square" size={12} />
              {stopAt === null ? "Stop" : now - stopAt < PATIENCE_MS ? "Stopping" : "Force stop"}
            </button>
          </span>
        ) : null}
      </div>
      {lines.length || !live ? (
        <pre
          ref={log}
          tabIndex={0}
          role="log"
          aria-live="off"
          aria-label="Output"
          onScroll={(e) => (follow.current = e.currentTarget.scrollTop + e.currentTarget.clientHeight >= e.currentTarget.scrollHeight - 8)}
          className={cn("overflow-y-auto border-t border-border px-3 py-2 font-mono text-[11.5px] leading-[1.55] [overflow-wrap:anywhere]", FOCUS_RING)}
          style={{ maxHeight: 220, whiteSpace: "pre-wrap" }}
        >
          {lines.length ? lines.map((l, k) => <OutputLine key={k} text={l} last={k === lines.length - 1} />) : <span className="text-muted-foreground">It printed nothing</span>}
        </pre>
      ) : null}
      {failed ? (
        <div className="border-t border-border px-3 py-1.5">
          <Line tone="warn">{failed}</Line>
        </div>
      ) : null}
    </div>
  );
}

function OutputLine({ text, last }: { text: string; last: boolean }) {
  const spans = useMemo<Span[]>(() => parseAnsi(text), [text]);
  return (
    <>
      {spans.map((s, k) => (
        <span key={k} style={spanStyle(s)}>
          {s.text}
        </span>
      ))}
      {last ? null : "\n"}
    </>
  );
}
