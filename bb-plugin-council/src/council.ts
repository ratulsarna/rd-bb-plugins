import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { memberThreads } from "./member.js";
import { seatNames } from "./names.js";
import { LEAD_BACKGROUND, guestBackground, joinedBackground, rulesFor } from "./prompts.js";
import { converse, retrySeat, textBlock, type Floor, type Seat } from "./room.js";
import { Turn } from "./turn.js";
import { usualSeats } from "./usual.js";
import {
  MAX_SEATS, MIN_SEATS, PROVIDER_ID, ROOM_CHANNEL, blockSchema, executionSchema, retryCueSchema,
  type Block, type Doing, type Execution, type PermissionMode, type RetryCue, type RoomChange, type RoomView, type SeatsState,
} from "./wire.js";

const TRANSCRIPT_CHARS = 40_000;
const RETRY_PREFIX = "__bb_council_retry__:";

/** Seeded on the council's chat when it is opened; the room is set up from it on the first message. A council without one starts fresh. */
const invitationSchema = z.object({
  sourceThreadId: z.string(),
  guests: z.array(executionSchema).min(1).max(MAX_SEATS - 1),
});

const failureSchema = z.object({
  error: z.string(),
  cue: retryCueSchema,
});

const storedMemberSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  model: z.string(),
  execution: executionSchema,
  threadId: z.string().nullable(),
  worksHere: z.boolean().default(false),
  /** What they have to know the whole time. */
  rules: z.string(),
  /** Where their log stood when they were last known to have the rules. Null before the first time. */
  rulesAt: z.number().nullable(),
  unheard: z.array(blockSchema),
  failed: failureSchema.nullable().default(null),
});
type StoredMember = z.infer<typeof storedMemberSchema>;
type Member = Omit<StoredMember, "id"> & { id: string } & Seat;

const storedRoomSchema = z.object({
  members: z.array(storedMemberSchema).min(MIN_SEATS),
  leadId: z.string().optional(),
  revision: z.number().int().nonnegative().default(0),
  pendingRetry: z.object({ token: z.string(), memberId: z.string(), cue: retryCueSchema }).nullable().default(null),
});
type PendingRetry = NonNullable<z.infer<typeof storedRoomSchema>["pendingRetry"]>;
type Room = { members: Member[]; leadId: string; revision: number; pendingRetry: PendingRetry | null };

const directive = (name: string, attributes: Record<string, string | number | undefined>) =>
  `::${name}{${Object.entries(attributes)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}="${String(value).replace(/["\\{}\n]/gu, " ")}"`)
    .join(" ")}}`;

const sameModel = (a: Execution, b: Execution) => a.providerId === b.providerId && a.model === b.model;

/** Turn stored council directives into readable speaker lines for catch-up transcripts. */
function cleanCouncilText(text: string): string {
  const withoutSteps = text.replace(/\n*::council-steps\{[^}]*\}/gu, "");
  const header = /^::council\{([^}]*)\}\s*/u.exec(withoutSteps);
  if (header === null) return withoutSteps.trim();
  const attrs = header[1]!;
  if (/\bagrees="/u.test(attrs)) return "";
  const from = /\bfrom="([^"]+)"/u.exec(attrs)?.[1];
  const body = withoutSteps.slice(header[0].length).trim();
  if (body === "") return "";
  return from ? `${from}: ${body}` : body;
}

function normalizeRoom(raw: z.infer<typeof storedRoomSchema>): Room {
  const members: Member[] = raw.members.map((member, index) => ({
    ...member,
    id: member.id ?? `seat-${index}`,
  }));
  const leadId = raw.leadId !== undefined && members.some((member) => member.id === raw.leadId)
    ? raw.leadId
    : members[0]!.id;
  return { members, leadId, revision: raw.revision, pendingRetry: raw.pendingRetry };
}

function refreshRules(room: Room, { invalidateExisting }: { invalidateExisting: boolean }) {
  const names = seatNames(room.members.map((member) => member.model));
  for (const [index, member] of room.members.entries()) member.name = names[index]!;
  const lead = room.members.find((member) => member.id === room.leadId) ?? room.members[0]!;
  for (const member of room.members) {
    member.rules = rulesFor(
      member,
      room.members.filter((other) => other !== member),
      lead,
      { worksHere: member.worksHere },
    );
    if (invalidateExisting) member.rulesAt = null;
  }
}

export function councils(bb: BbPluginApi) {
  const db = bb.storage.database();
  bb.storage.migrate(db, [`CREATE TABLE rooms (thread_id TEXT PRIMARY KEY, room TEXT NOT NULL)`]);
  const sdk = bb.sdk;
  const threads = memberThreads(sdk);
  const usual = usualSeats(bb);
  const running = new Map<string, Turn>();
  const busy = new Set<string>();
  const turnSeq = new Map<string, number>();
  const activeDoing = new Map<string, Map<string, Doing>>();
  let disposed = false;

  const load = (council: string): Room | null => {
    if (disposed) return null;
    const row = db.prepare("SELECT room FROM rooms WHERE thread_id = ?").get(council) as { room: string } | undefined;
    return row === undefined ? null : normalizeRoom(storedRoomSchema.parse(JSON.parse(row.room)));
  };
  const save = (council: string, room: Room) => {
    if (disposed) return;
    db.prepare("INSERT INTO rooms VALUES (?, ?) ON CONFLICT(thread_id) DO UPDATE SET room = excluded.room")
      .run(council, JSON.stringify(room));
  };

  const viewOf = (council: string, room: Room): RoomView => {
    const doing = activeDoing.get(council);
    return {
      revision: room.revision,
      leadId: room.leadId,
      busy: busy.has(council),
      seats: room.members.map(({ id, name, model, execution, threadId, failed }) => ({
        id,
        name,
        model,
        execution,
        threadId,
        doing: doing?.get(name) ?? null,
        error: failed?.error ?? null,
      })),
    };
  };

  const publish = (council: string, room: Room) => {
    if (disposed) return;
    bb.realtime.publish(ROOM_CHANNEL, { threadId: council, view: viewOf(council, room) });
  };

  async function displayName({ providerId, model }: Execution) {
    const { models, selectedOnlyModels } = await sdk.providers.models({ providerId });
    return [...models, ...(selectedOnlyModels ?? [])].find((entry) => entry.model === model || entry.id === model)?.displayName ?? model;
  }

  async function transcriptOf(threadId: string) {
    let text = "";
    let older: { beforeAnchorSeq: number; beforeAnchorId: string } | undefined;
    // bb hands out a chat a page at a time, the newest first.
    do {
      const { rows, timelinePage } = await sdk.threads.timeline({ threadId, ...older });
      const page = rows.flatMap((row) => {
        if (row.kind !== "conversation" || row.text.trim() === "") return [];
        if (row.role === "assistant") {
          const cleaned = cleanCouncilText(row.text);
          if (cleaned === "") return [];
          return [row.text.trimStart().startsWith("::council{") ? cleaned : `Agent: ${cleaned}`];
        }
        return [`${row.initiator === "user" ? "User" : "System"}: ${row.text.trim()}`];
      });
      text = [...page, ...(text === "" ? [] : [text])].join("\n\n");
      const cursor = timelinePage.olderCursor;
      older = cursor === null ? undefined : { beforeAnchorSeq: cursor.anchorSeq, beforeAnchorId: cursor.anchorId };
    } while (older !== undefined && text.length < TRANSCRIPT_CHARS);
    return older === undefined && text.length <= TRANSCRIPT_CHARS ? text : `…${text.slice(-TRANSCRIPT_CHARS)}`;
  }

  async function executionOf(threadId: string): Promise<Execution> {
    const [{ providerId }, options] = await Promise.all([
      sdk.threads.get({ threadId }), sdk.threads.defaultExecutionOptions({ threadId }),
    ]);
    if (options === null) throw new Error("This chat hasn't started yet. Send it a message first.");
    const { model, reasoningLevel, serviceTier } = options;
    return { providerId, model, reasoningLevel, serviceTier };
  }

  async function identify(executions: readonly Execution[]) {
    const models = await Promise.all(executions.map(displayName));
    return seatNames(models).map((name, seat) => ({ name, model: models[seat]! }));
  }

  async function freshRoom(): Promise<Room> {
    const executions = await usual.seats();
    const identities = await identify(executions);
    const members: Member[] = identities.map((me, seat) => ({
      ...me,
      id: crypto.randomUUID(),
      execution: executions[seat]!,
      threadId: null,
      worksHere: false,
      rulesAt: null,
      rules: "",
      unheard: [],
      failed: null,
    }));
    const room: Room = { members, leadId: members[0]!.id, revision: 0, pendingRetry: null };
    refreshRules(room, { invalidateExisting: false });
    return room;
  }

  async function roomBeside(council: string, { sourceThreadId, guests }: z.infer<typeof invitationSchema>): Promise<Room> {
    const executions = [await executionOf(sourceThreadId), ...guests];
    const identities = await identify(executions);
    const [copy, transcript] = await Promise.all([
      threads.copyOf(sourceThreadId, council, `Council · ${identities[0]!.name}`).catch((error: unknown) => {
        bb.log.warn(`could not copy ${sourceThreadId}, its agent starts from the transcript: ${String(error)}`);
        return null;
      }),
      transcriptOf(sourceThreadId),
    ]);
    const members: Member[] = identities.map((me, seat) => {
      const isCopy = seat === 0 && copy !== null;
      return {
        ...me,
        id: crypto.randomUUID(),
        execution: executions[seat]!,
        threadId: isCopy ? copy : null,
        worksHere: isCopy,
        rulesAt: null,
        rules: "",
        unheard: [textBlock(isCopy ? LEAD_BACKGROUND : guestBackground({ threadId: sourceThreadId, transcript }))],
        failed: null,
      };
    });
    const room: Room = { members, leadId: members[0]!.id, revision: 0, pendingRetry: null };
    refreshRules(room, { invalidateExisting: false });
    return room;
  }

  async function setUp(council: string): Promise<Room> {
    const invitation = invitationSchema.safeParse(await sdk.threads.getPluginMetadata({ threadId: council }));
    const room = invitation.success ? await roomBeside(council, invitation.data) : await freshRoom();
    save(council, room);
    publish(council, room);
    return room;
  }

  function isRetryTrigger(message: readonly Block[]): string | null {
    if (message.length !== 1) return null;
    const only = message[0]!;
    if (only.type !== "text" || only.visibility !== "agent-only" || typeof only.text !== "string") return null;
    return only.text.startsWith(RETRY_PREFIX) ? only.text.slice(RETRY_PREFIX.length) : null;
  }

  async function run(council: string, turn: Turn, permissionMode: PermissionMode) {
    const room = load(council) ?? (await setUp(council));
    const { projectId, environmentId } = await sdk.threads.get({ threadId: council });
    if (environmentId === null) throw new Error("The council has no folder to work in.");
    const memberOf = (name: string) => room.members.find((member) => member.name === name)!;
    const doing = new Map<string, Doing>();
    const runAbort = new AbortController();
    const runSignal = AbortSignal.any([turn.signal, runAbort.signal]);
    const inFlight = new Set<Promise<unknown>>();
    const inFlightThreads = new Set<string>();
    activeDoing.set(council, doing);
    const showSeats = () => {
      const state: SeatsState = {
        seats: room.members.map(({ name, model, threadId }) => ({ name, model, threadId, doing: doing.get(name) ?? null })),
      };
      turn.push({ type: "seats", state });
      publish(council, room);
    };
    const setDoing = (name: string, what: Doing | null) => {
      if (what === null) doing.delete(name);
      else doing.set(name, what);
      showSeats();
    };
    const speaker = (name: string, how: { manner?: string } = {}) =>
      directive("council", { from: name, seat: room.members.indexOf(memberOf(name)) + 1, ...how });
    let messages = 0;
    const post = (text: string) => {
      const id = `m${++messages}`;
      turn.push({ type: "text", id, text });
      return id;
    };

    const floor: Floor = {
      ask(name, blocks, onText) {
        const work = (async () => {
          runSignal.throwIfAborted();
          const member = memberOf(name);
          const { rules, rulesAt } = member;
          let since = 0;
          if (member.threadId === null) {
            member.threadId = await threads.begin({
              council, projectId, environmentId, blocks, permissionMode, rules,
              execution: member.execution, title: `Council · ${name}`,
            });
          } else {
            since = await threads.send({
              threadId: member.threadId,
              execution: member.execution,
              blocks,
              permissionMode,
              rules,
              rulesAt,
            });
          }
          const threadId = member.threadId;
          inFlightThreads.add(threadId);
          member.rulesAt = since;
          if (!runSignal.aborted) save(council, room);
          const asked = doing.get(name) ?? "thinking";
          const stop = () => void threads.stop(threadId);
          runSignal.addEventListener("abort", stop, { once: true });
          if (runSignal.aborted) stop();
          try {
            return await threads.follow(threadId, since, {
              signal: runSignal, permissionMode, onText,
              onDoing: (what) => setDoing(name, what === "resumed" ? asked : what),
            });
          } finally {
            runSignal.removeEventListener("abort", stop);
            inFlightThreads.delete(threadId);
          }
        })();
        inFlight.add(work);
        work.then(
          () => inFlight.delete(work),
          () => inFlight.delete(work),
        );
        return work;
      },
      speak(name, manner) {
        const id = post(`${speaker(name, { manner })}\n\n`);
        return {
          write: (text) => turn.push({ type: "text", id, text }),
          end(steps) {
            if (steps > 0) {
              turn.push({ type: "text", id, text: `\n\n${directive("council-steps", { count: steps, thread: memberOf(name).threadId ?? undefined })}` });
            }
            turn.push({ type: "textEnd", id });
          },
        };
      },
      trouble(name, error, cue) {
        if (turn.signal.aborted) return;
        const reason = error instanceof Error ? error.message : String(error);
        bb.log.warn(`${name} in ${council}: ${reason}`);
        const member = memberOf(name);
        member.failed = { error: reason, cue };
        save(council, room);
        showSeats();
        turn.push({ type: "textEnd", id: post(`${speaker(name)}\n\nI couldn't answer: ${reason}`) });
      },
      doing: setDoing,
      get movedOn() {
        return turn.movedOn;
      },
      record: (name) => `\`bb thread log ${memberOf(name).threadId}\``,
    };

    showSeats();
    try {
      for (let message = turn.next(); message !== undefined; message = turn.next()) {
        const retryToken = isRetryTrigger(message);
        if (retryToken !== null) {
          const pending = room.pendingRetry;
          if (pending !== null && pending.token === retryToken) {
            room.pendingRetry = null;
            const target = room.members.find((member) => member.id === pending.memberId);
            if (target !== undefined) target.failed = null;
            save(council, room);
            showSeats();
            if (target !== undefined) {
              await retrySeat(room.members, room.leadId, pending.memberId, pending.cue, floor);
            }
          }
          continue;
        }
        room.pendingRetry = null;
        for (const member of room.members) member.failed = null;
        save(council, room);
        showSeats();
        await converse(room.members, room.leadId, message, floor);
      }
    } finally {
      if (inFlight.size > 0) {
        runAbort.abort();
        for (const threadId of inFlightThreads) void threads.stop(threadId);
        await Promise.allSettled(inFlight);
      }
      if (activeDoing.get(council) === doing) activeDoing.delete(council);
      save(council, room);
    }
  }

  async function remember(seats: readonly Execution[]) {
    if (seats.some((seat) => seat.providerId === PROVIDER_ID)) throw new Error("A council can't be a member of a council.");
    await usual.save(seats);
  }

  async function edit(args: { threadId: string; revision: number; change: RoomChange }): Promise<RoomView> {
    const { threadId: council, revision, change } = args;
    if (busy.has(council)) throw new Error("Wait for this turn to finish before changing members.");
    const startedSeq = turnSeq.get(council) ?? 0;
    const initial = load(council);
    if (initial === null) throw new Error("Wait for the council to finish starting.");
    if (initial.revision !== revision) throw new Error("Members changed. Refresh and try again.");

    if (change.kind === "add" || change.kind === "change") {
      if (change.execution.providerId === PROVIDER_ID) throw new Error("A council can't be a member of a council.");
    }

    let addedModel: string | undefined;
    let catchUpTranscript: string | undefined;
    if (change.kind === "add") {
      if (initial.members.length >= MAX_SEATS) throw new Error(`Council supports up to ${MAX_SEATS} models.`);
      [addedModel, catchUpTranscript] = await Promise.all([displayName(change.execution), transcriptOf(council)]);
    } else if (change.kind === "change") {
      const target = initial.members.find((member) => member.id === change.memberId);
      if (target === undefined) throw new Error("That member is no longer in this council.");
      if (!sameModel(target.execution, change.execution)) {
        [addedModel, catchUpTranscript] = await Promise.all([displayName(change.execution), transcriptOf(council)]);
      }
    }

    // Re-check state after async lookups so concurrent edits or turns cannot race.
    if (busy.has(council) || (turnSeq.get(council) ?? 0) !== startedSeq) {
      throw new Error("Wait for this turn to finish before changing members.");
    }
    const room = load(council);
    if (room === null) throw new Error("Wait for the council to finish starting.");
    if (room.revision !== revision) throw new Error("Members changed. Refresh and try again.");

    const toStop: string[] = [];
    let rosterChanged = false;

    switch (change.kind) {
      case "add": {
        if (room.members.length >= MAX_SEATS) throw new Error(`Council supports up to ${MAX_SEATS} models.`);
        const transcript = catchUpTranscript ?? "";
        room.members.push({
          id: crypto.randomUUID(),
          name: "",
          model: addedModel ?? change.execution.model,
          execution: change.execution,
          threadId: null,
          worksHere: false,
          rules: "",
          rulesAt: null,
          unheard: transcript === "" ? [] : [textBlock(joinedBackground({ threadId: council, transcript }))],
          failed: null,
        });
        rosterChanged = true;
        break;
      }
      case "remove": {
        if (room.members.length <= MIN_SEATS) throw new Error(`A council needs at least ${MIN_SEATS} models.`);
        const index = room.members.findIndex((member) => member.id === change.memberId);
        if (index < 0) throw new Error("That member is no longer in this council.");
        const [removed] = room.members.splice(index, 1);
        if (removed!.threadId !== null) toStop.push(removed!.threadId);
        if (room.leadId === removed!.id) room.leadId = room.members[0]!.id;
        rosterChanged = true;
        break;
      }
      case "change": {
        const member = room.members.find((candidate) => candidate.id === change.memberId);
        if (member === undefined) throw new Error("That member is no longer in this council.");
        const swapped = !sameModel(member.execution, change.execution);
        member.execution = change.execution;
        member.failed = null;
        if (swapped) {
          if (member.threadId !== null) toStop.push(member.threadId);
          member.threadId = null;
          member.worksHere = false;
          member.rulesAt = null;
          member.model = addedModel ?? change.execution.model;
          const transcript = catchUpTranscript ?? "";
          member.unheard = transcript === "" ? [] : [textBlock(joinedBackground({ threadId: council, transcript }))];
          rosterChanged = true;
        }
        break;
      }
      case "lead": {
        const member = room.members.find((candidate) => candidate.id === change.memberId);
        if (member === undefined) throw new Error("That member is no longer in this council.");
        if (room.leadId !== member.id) {
          room.leadId = member.id;
          rosterChanged = true;
        }
        break;
      }
    }

    if (rosterChanged) refreshRules(room, { invalidateExisting: true });
    room.revision += 1;
    save(council, room);
    publish(council, room);

    // Stop any replaced/removed hidden thread without deleting it so earlier
    // "steps behind this" links stay readable until the council itself goes.
    for (const threadId of toStop) {
      await threads.stop(threadId);
    }

    return viewOf(council, room);
  }

  async function retry(args: { threadId: string; memberId: string }): Promise<RoomView> {
    const { threadId: council, memberId } = args;
    if (busy.has(council)) throw new Error("Wait for this turn to finish before retrying.");
    const room = load(council);
    if (room === null) throw new Error("Council room not found.");
    if (room.pendingRetry !== null) throw new Error("A retry is already starting.");
    const member = room.members.find((candidate) => candidate.id === memberId);
    if (member === undefined) throw new Error("That member is no longer in this council.");
    const failure = member.failed;
    if (failure === null) throw new Error(`${member.name} has nothing to retry.`);

    const token = crypto.randomUUID();
    room.pendingRetry = { token, memberId, cue: failure.cue };
    member.failed = null;
    save(council, room);
    publish(council, room);
    try {
      await sdk.threads.send({
        threadId: council,
        mode: "start",
        input: [{ type: "text", text: `${RETRY_PREFIX}${token}`, mentions: [], visibility: "agent-only" }],
      });
    } catch (error) {
      const current = load(council);
      const restore = current?.members.find((candidate) => candidate.id === memberId);
      if (current !== null) {
        if (current.pendingRetry?.token === token) current.pendingRetry = null;
        if (restore !== undefined && restore.failed === null) restore.failed = failure;
        save(council, current);
        publish(council, current);
      }
      throw error;
    }
    return viewOf(council, load(council) ?? room);
  }

  return {
    /** The seats to suggest: a whole council, or the guests for a chat that has an agent already. */
    suggest: async (besides: string | null) =>
      besides === null ? usual.seats() : usual.guestsOf(await executionOf(besides)),
    another: async (besides: string | null, seats: readonly Execution[]) =>
      usual.another(besides === null ? seats : [await executionOf(besides), ...seats]),
    remember,
    room(threadId: string): RoomView | null {
      const room = load(threadId);
      return room === null ? null : viewOf(threadId, room);
    },
    edit,
    retry,
    /** Open a council beside a chat, with that chat's agent in the first seat. */
    async open(args: { sourceThreadId: string; guests: Execution[]; message: string }) {
      const source = await sdk.threads.get({ threadId: args.sourceThreadId });
      if (source.providerId === PROVIDER_ID) throw new Error("This is already a council.");
      if (source.environmentId === null) throw new Error("This chat has no folder yet. Send it a message first.");
      await remember([await executionOf(source.id), ...args.guests]);
      const { id } = await sdk.threads.spawn({
        projectId: source.projectId,
        environment: { type: "reuse", environmentId: source.environmentId },
        providerId: PROVIDER_ID,
        // A child of the chat it is about: filed with it, archived with it, and never mistaken for it.
        parentThreadId: source.id,
        parentNotifications: "off",
        visibility: "visible",
        prompt: args.message,
        pluginMetadata: { sourceThreadId: source.id, guests: args.guests.map((guest) => ({ ...guest })) },
      });
      return id;
    },
    start(council: string, message: Block[], permissionMode: PermissionMode) {
      running.get(council)?.stop();
      const turn = new Turn(message);
      running.set(council, turn);
      busy.add(council);
      turnSeq.set(council, (turnSeq.get(council) ?? 0) + 1);
      const current = load(council);
      if (current !== null) publish(council, current);
      run(council, turn, permissionMode).then(
        () => turn.push({ type: "done", status: "completed" }),
        (error: unknown) => turn.push({ type: "done", status: "failed", error: error instanceof Error ? error.message : String(error) }),
      ).finally(() => {
        if (running.get(council) === turn) busy.delete(council);
        const latest = load(council);
        if (latest !== null) publish(council, latest);
      });
      return turn.id;
    },
    add(council: string, turnId: string, message: Block[], cutsIn: boolean) {
      const turn = running.get(council);
      return turn?.id === turnId && turn.add(message, cutsIn);
    },
    news(council: string, turnId: string, cursor: number, signal: AbortSignal) {
      const turn = running.get(council);
      if (turn?.id !== turnId) throw new Error("The council plugin restarted in the middle of this. Send your message again.");
      return turn.after(cursor, signal);
    },
    /** The council's chat came to rest, perhaps because the user stopped it: nobody keeps working. */
    settled(council: string, at: number) {
      const turn = running.get(council);
      // The news can arrive after the next message has started a turn of its own.
      if (turn !== undefined && turn.startedAt <= at) turn.stop();
    },
    forget(council: string) {
      running.get(council)?.stop();
      db.prepare("DELETE FROM rooms WHERE thread_id = ?").run(council);
      running.delete(council);
      busy.delete(council);
      turnSeq.delete(council);
      activeDoing.delete(council);
    },
    dispose() {
      disposed = true;
      for (const turn of running.values()) turn.stop();
      running.clear();
      busy.clear();
      turnSeq.clear();
      activeDoing.clear();
    },
  };
}
