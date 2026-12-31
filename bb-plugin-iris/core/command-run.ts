// Running a Command, in the person's own bb session. Iris's server has no part in it: there is no
// RPC, tool, CLI command or action that runs one, so nothing but this code, called from the
// confirmation's Run button, can start it. A confirmation is made for one exact command in one
// environment, counts once, and names the terminal before it exists, so a repeat of the same
// request is refused by bb instead of running twice.
import type { CommandReading } from "./command";

/** The part of bb's terminals API a run needs. */
export interface TerminalsApi {
  create(args: { scope: { kind: "thread"; threadId: string; environmentId: string }; id: string; cols: number; rows: number; title: string; start: { mode: "command"; command: string } }): Promise<TerminalInfo>;
  get(args: { terminalId: string }): Promise<TerminalInfo>;
  output(args: { terminalId: string; tailBytes: number }): Promise<{ chunks: { dataBase64: string; seq: number }[]; status: TerminalStatus; exitCode: number | null; truncated: boolean }>;
  input(args: { terminalId: string; dataBase64: string }): Promise<unknown>;
  close(args: { terminalId: string; mode: "force" | "if-clean" }): Promise<unknown>;
}
export type TerminalStatus = "starting" | "running" | "exited" | "disconnected";
export interface TerminalInfo {
  id: string;
  threadId: string | null;
  title: string;
  status: TerminalStatus;
  exitCode: number | null;
  createdAt: number;
  initialCwd: string;
}

/** Where it runs, as bb says, never as the agent says. */
export interface CommandTarget {
  threadId: string;
  environmentId: string;
  folder: string;
  hostId: string;
  machine: string;
}

/** One question put to the person: this command, there. */
export interface Confirmation {
  readonly command: string;
  readonly target: Readonly<CommandTarget>;
  readonly terminalId: string;
  readonly askedAt: number;
}

export interface RunState {
  status: TerminalStatus | "stopped";
  exitCode: number | null;
  output: string;
  truncated: boolean;
}

/** How long a new confirmation ignores Run, so the click that opened it can't also answer it. */
export const ARM_MS = 600;
/** How much of the end of the output the card reads. */
export const TAIL_BYTES = 16_384;
const COLS = 120;
const ROWS = 32;

const ID_CHARS = "23456789abcdefghjkmnpqrstuvwxyz";
/** A new terminal id in bb's form: term_ and ten characters. */
export function newTerminalId(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return `term_${[...random(10)].map((b) => ID_CHARS[b % ID_CHARS.length]).join("")}`;
}

/** The terminal's title: the command's first line, marked as Iris's. */
export function runTitle(command: string): string {
  const line = command.split("\n")[0].trim();
  return `Iris: ${line.length > 60 ? `${line.slice(0, 57)}...` : line}`;
}

const answered = new WeakSet<Confirmation>();

/** Freezes what the person is about to be asked. A command that can't be read in full gets no question. */
export function askToRun(reading: CommandReading, target: CommandTarget, now: number, id = newTerminalId()): Confirmation {
  if (reading.refuse) throw new Error(reading.refuse);
  return Object.freeze({ command: reading.command, target: Object.freeze({ ...target }), terminalId: id, askedAt: now });
}

/**
 * Runs a confirmed command, once. The confirmation is spent before bb is asked, so a second call,
 * whatever became of the first, throws.
 */
export async function runConfirmed(terminals: TerminalsApi, c: Confirmation, now: number): Promise<TerminalInfo> {
  if (!Object.isFrozen(c) || answered.has(c)) throw new Error("This confirmation was already used");
  if (now - c.askedAt < ARM_MS) throw new Error("Read the command first");
  answered.add(c);
  try {
    return await terminals.create({
      scope: { kind: "thread", threadId: c.target.threadId, environmentId: c.target.environmentId },
      id: c.terminalId,
      cols: COLS,
      rows: ROWS,
      title: runTitle(c.command),
      start: { mode: "command", command: c.command },
    });
  } catch (cause) {
    // bb may have started it and lost the answer. The id says which: look, never start again.
    const there = await terminals.get({ terminalId: c.terminalId }).catch(() => null);
    if (there) return there;
    throw cause;
  }
}

/** Closes a question without running it; it can't be answered later. */
export function dismiss(c: Confirmation): void {
  answered.add(c);
}

function decode(chunks: { dataBase64: string; seq: number }[]): string {
  const parts = [...chunks].sort((a, b) => a.seq - b.seq).map((c) => Uint8Array.from(atob(c.dataBase64), (x) => x.charCodeAt(0)));
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return new TextDecoder().decode(all);
}

/** The run's state and the end of what it printed. */
export async function readRun(terminals: TerminalsApi, terminalId: string): Promise<RunState> {
  const r = await terminals.output({ terminalId, tailBytes: TAIL_BYTES });
  let output = decode(r.chunks);
  // A cut-off tail starts mid-line: drop the broken first line.
  const cut = r.truncated ? output.indexOf("\n") : -1;
  if (cut >= 0) output = output.slice(cut + 1);
  return { status: r.status, exitCode: r.exitCode, output, truncated: r.truncated };
}

/**
 * Whether the run was cut short by the person. A shell reports Ctrl-C as 130, but bb's terminal can
 * still end with 0; the ^C it echoes at the end tells, also after a reload.
 */
export function wasStopped(s: RunState, asked: boolean): boolean {
  if (s.status === "stopped") return true;
  return s.status === "exited" && (asked || s.exitCode === 130 || /\^C\s*$/.test(s.output));
}

/**
 * The run a card remembers from before a reload, only to show it: the terminal must be this
 * thread's and carry this command's title, or the card forgets it. Never starts anything.
 */
export async function findRun(terminals: TerminalsApi, terminalId: string, threadId: string, command: string): Promise<TerminalInfo | null> {
  if (!/^term_[A-Za-z0-9]{6,40}$/.test(terminalId)) return null;
  const t = await terminals.get({ terminalId }).catch(() => null);
  return t && t.threadId === threadId && t.title === runTitle(command) ? t : null;
}

/** Ctrl-C, as if typed. */
export function interrupt(terminals: TerminalsApi, terminalId: string): Promise<unknown> {
  return terminals.input({ terminalId, dataBase64: btoa("\u0003") });
}
