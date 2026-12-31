import { addressOf, isPass } from "./names.js";
import { cue, promptFor } from "./prompts.js";
import type { Block, Doing, RetryCue } from "./wire.js";

export interface Seat {
  id: string;
  name: string;
  /** What this member hasn't been told yet; handed over the next time they are asked. */
  unheard: Block[];
}

export interface Reply {
  /** Everything they said, as shown. */
  text: string;
  /** The last thing they said: their answer, without any "let me check". */
  answer: string;
  /** How many tools they used on the way. */
  steps: number;
}

/** One message on screen, by one member. */
export interface Voice {
  write(text: string): void;
  end(steps: number): void;
}

/** Everything the conversation needs from outside. */
export interface Floor {
  ask(name: string, blocks: Block[], onText?: (text: string) => void): Promise<Reply>;
  speak(name: string, manner?: "lead" | "point"): Voice;
  trouble(name: string, error: unknown, retry: RetryCue): void;
  doing(name: string, what: Doing | null): void;
  /** Aborted once the user has said something new: no more reactions to the old. */
  movedOn: AbortSignal;
  /** How the others can look at this member's steps. */
  record(name: string): string;
}

export const textBlock = (text: string): Block => ({ type: "text", text, mentions: [] });

const plainText = (blocks: readonly Block[]) =>
  blocks.map((block) => (block.type === "text" ? String(block.text) : "")).join("\n").trim();

const OPTIONAL_CUES = new Set<RetryCue["kind"]>(["weigh", "reconsider", "discuss"]);

function createSession(seats: Seat[], floor: Floor) {
  const names = seats.map((seat) => seat.name);
  const lastTurn = new Map<Seat, Promise<unknown>>();
  let lastSpeaker = seats[0]?.name ?? "";

  const tell = (blocks: Block[], except?: Seat) => {
    for (const seat of seats) if (seat !== except) seat.unheard.push(...blocks);
  };

  /** One turn of one member. A member's turns never overlap. */
  const ask = (seat: Seat, what: Doing, prompt: () => string, onText?: (text: string) => void) => {
    const before = lastTurn.get(seat) ?? Promise.resolve();
    const turn = before.catch(() => undefined).then(async () => {
      const news = seat.unheard.splice(0);
      floor.doing(seat.name, what);
      try {
        return await floor.ask(seat.name, [...news, textBlock(`\n\n${prompt()}`)], onText);
      } catch (error) {
        seat.unheard.unshift(...news);
        throw error;
      } finally {
        floor.doing(seat.name, null);
      }
    });
    lastTurn.set(seat, turn);
    turn.catch(() => undefined);
    return turn;
  };

  const said = (seat: Seat, reply: Reply, text: string) => {
    lastSpeaker = seat.name;
    const how = reply.steps > 0 ? ` (what's behind it: ${floor.record(seat.name)})` : "";
    tell([textBlock(`\n\n${seat.name} said${how}:\n${text}`)], seat);
  };

  /** Speak up, live on screen. `null` when they couldn't. */
  const speak = async (seat: Seat, task: RetryCue, manner?: "lead") => {
    let voice: Voice | undefined;
    try {
      const reply = await ask(seat, "thinking", () => promptFor(task), (text) => {
        voice ??= floor.speak(seat.name, manner);
        voice.write(text);
      });
      voice?.end(reply.steps);
      if (reply.text === "") throw new Error("The reply was empty.");
      said(seat, reply, reply.text);
      return reply;
    } catch (error) {
      voice?.end(0);
      floor.trouble(seat.name, error, task);
      return null;
    }
  };

  /** Read what was said, then make one point or stay quiet. Returns `"spoke"`, `"passed"`, or `"failed"`. */
  const weigh = async (seat: Seat, task: RetryCue, manner: "lead" | "point" = "point"): Promise<"spoke" | "passed" | "failed"> => {
    try {
      const reply = await ask(seat, "reading", () => promptFor(task));
      if (isPass(reply.answer, names)) return "passed";
      const voice = floor.speak(seat.name, manner);
      voice.write(reply.answer);
      voice.end(reply.steps);
      said(seat, reply, reply.answer);
      return "spoke";
    } catch (error) {
      floor.trouble(seat.name, error, task);
      return "failed";
    }
  };

  const newMessage = new Promise<null>((resolve) => {
    if (floor.movedOn.aborted) resolve(null);
    floor.movedOn.addEventListener("abort", () => resolve(null), { once: true });
  });

  /** The first of these to be free, or `null` once the user has moved on. */
  const nextFree = (waiting: Iterable<Seat>) =>
    Promise.race([
      newMessage,
      ...[...waiting].map((seat) => (lastTurn.get(seat) ?? Promise.resolve()).then(() => seat, () => seat)),
    ]);

  return {
    names,
    get lastSpeaker() {
      return lastSpeaker;
    },
    setLastSpeaker(name: string) {
      lastSpeaker = name;
    },
    tell,
    ask,
    speak,
    weigh,
    nextFree,
  };
}

/**
 * One message from the user, until everyone has gone quiet again. `leadId`
 * picks who leads. The rules of the room live here and nowhere else.
 */
export async function converse(seats: Seat[], leadId: string, message: Block[], floor: Floor): Promise<void> {
  const lead = seats.find((seat) => seat.id === leadId) ?? seats[0]!;
  const others = seats.filter((seat) => seat !== lead);
  const session = createSession(seats, floor);
  session.setLastSpeaker(lead.name);

  const reactions = async (listeners: Iterable<Seat>, prepareErrors?: Map<Seat, unknown>): Promise<boolean> => {
    const waiting = new Set(listeners);
    let contributed = false;
    while (waiting.size > 0) {
      const seat = await session.nextFree(waiting);
      if (seat === null) return contributed;
      waiting.delete(seat);
      const task: RetryCue = { kind: "weigh", speaker: session.lastSpeaker };
      if (prepareErrors?.has(seat)) {
        floor.trouble(seat.name, prepareErrors.get(seat), task);
        continue;
      }
      if ((await session.weigh(seat, task, "point")) === "spoke") contributed = true;
    }
    return contributed;
  };

  const wholeRoom = async () => {
    // They think while the lead talks, without seeing the lead's answer, so
    // that each arrives with a view of their own instead of just agreeing.
    const prepareErrors = new Map<Seat, unknown>();
    for (const seat of others) {
      void session.ask(seat, "thinking", () => cue.prepare(lead.name)).catch((error: unknown) => {
        prepareErrors.set(seat, error);
      });
    }
    let answeredBy: Seat | null = (await session.speak(lead, { kind: "lead" }, "lead")) === null ? null : lead;
    const listeners = new Set(others);
    while (answeredBy === null && listeners.size > 0) {
      const seat = await session.nextFree(listeners);
      if (seat === null) return;
      listeners.delete(seat);
      const standIn: RetryCue = { kind: "standIn", lead: lead.name };
      if (prepareErrors.has(seat)) {
        floor.trouble(seat.name, prepareErrors.get(seat), standIn);
        continue;
      }
      if ((await session.speak(seat, standIn)) !== null) answeredBy = seat;
    }
    if (answeredBy === null) return;
    const contributed = await reactions(listeners, prepareErrors);
    if (contributed && !floor.movedOn.aborted) {
      await session.weigh(answeredBy, { kind: "reconsider" }, answeredBy === lead ? "lead" : "point");
    }
  };

  const namedOnes = async (called: string[]) => {
    let foundSomething = false;
    for (const seat of seats.filter((seat) => called.includes(seat.name))) {
      const reply = await session.speak(seat, { kind: "named" });
      foundSomething ||= (reply?.steps ?? 0) > 0;
    }
    // A plain answer needs no echo. New facts do deserve a look from everyone.
    if (!foundSomething) return;
    await reactions(seats.filter((seat) => !called.includes(seat.name)));
  };

  const discussion = async () => {
    const order = [lead, ...others];
    const failed = new Set<Seat>();
    let opened = false;
    let passesInARow = 0;
    for (let turn = 0; turn < order.length * 2 && !floor.movedOn.aborted; turn++) {
      const seat = order[turn % order.length]!;
      if (failed.has(seat)) continue;
      if (!opened) {
        const reply = await session.speak(seat, { kind: "open" }, seat === lead ? "lead" : undefined);
        if (reply === null) failed.add(seat);
        else {
          opened = true;
          passesInARow = 0;
        }
        continue;
      }
      const alive = order.filter((member) => !failed.has(member)).length;
      if (passesInARow >= Math.max(1, alive - 1)) break;
      const result = await session.weigh(seat, { kind: "discuss", speaker: session.lastSpeaker }, "point");
      if (result === "failed") failed.add(seat);
      else if (result === "spoke") passesInARow = 0;
      else passesInARow += 1;
    }
    const closer = order.find((seat) => !failed.has(seat));
    if (opened && closer !== undefined && !floor.movedOn.aborted) {
      await session.speak(closer, { kind: "close" }, closer === lead ? "lead" : undefined);
    }
  };

  session.tell([textBlock("\n\nThe user said:\n"), ...message]);
  const address = addressOf(plainText(message), session.names);
  if (address.to === "room") await wholeRoom();
  else if (address.to === "discussion") await discussion();
  else await namedOnes(address.names);
}

/** Repeat just the one failed part for `memberId`, without re-running the whole round. */
export async function retrySeat(
  seats: Seat[],
  leadId: string,
  memberId: string,
  task: RetryCue,
  floor: Floor,
): Promise<void> {
  const seat = seats.find((candidate) => candidate.id === memberId);
  if (seat === undefined) return;
  const session = createSession(seats, floor);
  const isLead = seat.id === leadId;
  if (OPTIONAL_CUES.has(task.kind)) {
    await session.weigh(seat, task, task.kind === "reconsider" && isLead ? "lead" : "point");
    return;
  }
  await session.speak(seat, task, isLead ? "lead" : undefined);
}
