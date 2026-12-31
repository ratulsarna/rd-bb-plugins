// Modified for Ratul's Iris fork. See NOTICE.
// Pinned cards. A thread keeps up to MAX_PINS live cards beside its conversation. The person pins
// from a card's toolbar; the thread's agent pins with iris_pin or `bb iris pin`; any client can use
// the discoverable pins.* RPCs. Every change is checked first, written once, and announced so open
// views refresh.
//
// Pin alerts: a pin can carry a condition over its card's own names. Every ALERT_EVERY_MS the server
// reads each alerting pin's card and loads, as the card would, and decides the condition. On the
// turn to true the pin asks for attention: a mark on the pin and the pinned-count chip, a toast in
// every open bb window, a desktop notification where bb may show them, and the thread marked
// unread. It never messages the thread or wakes the agent. The person dismisses it.
import { KeyedQueue } from "../shared/keyed-queue";
import path from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { formatReport, loadRequests } from "../core/check";
import { ALERT_STEP_BUDGET, alertSyntaxError, checkAlert } from "../core/pin-alerts";
import { MAX_ALERT_WHEN, MAX_PINS, MAX_PIN_SOURCE, type Pin, type PinBy, type PinnedThread, alertText, cardFromFile, cardTitle, needsAttention, newestPinnedFirst, normalizePins, pinId, removePin, stepAlert, upsertPin, validPinId } from "../core/pins";
import { STATUS_PIN_ID, STATUS_PIN_TITLE, mergeStatus, statusReply, statusSource, type StatusInput, type StatusPart } from "../core/thread-status";
import { PinAlertIndex, runPinAlertTick, syncArchivedThread, syncUnarchivedThread } from "../pin-alert-index";
import { MAX_KV_BYTES, eachLimited, jsonBytes } from "./cache";
import type { Checks } from "./checks";
import type { Files } from "./files";

/** Pin rows read at once when listing many threads. */
const PIN_READS_AT_ONCE = 8;

export const ALERT_EVERY_MS = 30_000;
/** How many threads' alerts are decided at once. */
const ALERT_CONCURRENCY = 4;

export const pinsKey = (threadId: string) => `state:pins:${threadId}`;
export const legacyPinKey = (threadId: string) => `state:pin:${threadId}`;

export type PinInput = { id?: string; title?: string; source?: string; file?: string; by: PinBy; alert?: { when: string; message?: string }; status?: StatusPart };
export type PinResult = { ok: true; pin: Pin; replaced: boolean; report: string } | { ok: false; error: string };

class PinsTooLarge extends Error {}

export function createPins(deps: { bb: BbPluginApi; files: Files; checks: Checks; now?: () => number }) {
  const { bb, files, checks } = deps;
  const now = deps.now ?? Date.now;
  const kv = bb.storage.kv;
  const locks = new KeyedQueue();
  /** Threads whose pins carry an alert, kept current across pins and thread lifecycle events. */
  const alertIndex = new PinAlertIndex();
  let seedInflight: Promise<PinnedThread[]> | null = null;

  /** One change at a time per thread, so two quick pins never overwrite each other. */
  const withPins = <T>(threadId: string, fn: () => Promise<T>): Promise<T> => locks.run(threadId, fn);

  async function readPins(threadId: string): Promise<Pin[]> {
    const stored = await kv.get<unknown>(pinsKey(threadId));
    // Before 1.10 a thread had one pin under its own key: it reads as the person's pin.
    return normalizePins(stored ?? (await kv.get<unknown>(legacyPinKey(threadId))));
  }

  /**
   * Writes a thread's pins as one row. No pins leaves no row; the pre-1.10 key is removed, not
   * overwritten. A list over MAX_KV_BYTES (bb refuses rows over 256 KB) is refused before it is written.
   */
  async function writePins(threadId: string, pins: Pin[]): Promise<void> {
    const row = { pins };
    if (jsonBytes(row) > MAX_KV_BYTES) throw new PinsTooLarge(`this thread's pins would take ${Math.round(jsonBytes(row) / 1024)} KB, over the ${MAX_KV_BYTES / 1024} KB a thread can store: pin a file the card is in instead of its source, or unpin one`);
    if (pins.length) await kv.set(pinsKey(threadId), row);
    else await kv.delete(pinsKey(threadId));
    await kv.delete(legacyPinKey(threadId));
    alertIndex.sync(threadId, pins);
    bb.realtime.publish("iris-pins", { threadId });
  }

  const removeAlertThread = (threadId: string) => syncArchivedThread({ index: alertIndex, threadId, withLock: withPins });
  bb.events?.on("thread.archived", ({ thread }) => removeAlertThread(thread.id));
  bb.events?.on("thread.deleted", ({ thread }) => removeAlertThread(thread.id));
  bb.events?.on("thread.unarchived", async ({ thread }) => {
    await syncUnarchivedThread({
      index: alertIndex,
      threadId: thread.id,
      title: thread.title?.trim() || thread.titleFallback?.trim() || undefined,
      withLock: withPins,
      readPins,
      onError: (id, e) => bb.log.warn(`pin alerts unarchive for ${id}: ${e instanceof Error ? e.message : String(e)}`),
    });
  });

  async function pinCard(threadId: string, input: PinInput): Promise<PinResult> {
    if (Boolean(input.source) === Boolean(input.file)) return { ok: false, error: "give the card's source or a file holding it, not both" };
    if (input.id !== undefined && !validPinId(input.id)) return { ok: false, error: `"${input.id}" can't be a pin id: use lowercase letters, digits and dashes` };
    if (input.id === STATUS_PIN_ID && !input.status) return { ok: false, error: `"${STATUS_PIN_ID}" is the status card's id: update it with iris_status` };
    if (input.alert) {
      const bad = input.alert.when.length > MAX_ALERT_WHEN ? `longer than ${MAX_ALERT_WHEN} characters` : alertSyntaxError(input.alert.when);
      if (bad) return { ok: false, error: `the alert condition "${input.alert.when}" doesn't parse: ${bad}` };
    }
    let body = input.source ?? "";
    // A path the shell expanded inside this thread's storage reads back as $BB_THREAD_STORAGE/..., for
    // the person and in iris_pins.
    if (input.file) input = { ...input, file: await files.storageRelative(threadId, input.file) };
    if (input.file) {
      const read = await files.loadFile(threadId, input.file, true);
      if (!read.ok) return { ok: false, error: `couldn't read ${input.file}: ${read.error}` };
      if (typeof read.value !== "string") return { ok: false, error: `${input.file} isn't a text file` };
      body = cardFromFile(read.value);
    }
    if (checks.isReactApp(body)) return { ok: false, error: "only ```iris cards can be pinned, not iris-react apps" };
    if (body.length > MAX_PIN_SOURCE) return { ok: false, error: `the card is longer than ${MAX_PIN_SOURCE.toLocaleString("en-US")} characters; pin a file it loads its data from instead` };
    // Only the card itself can block a pin. A file it loads may not exist yet or a feed may be slow
    // right now: the pinned card shows that live, so the check reports it but doesn't refuse.
    const own = checks.gate(body);
    if (!own.report.ok) return { ok: false, error: `The card has errors, so it wasn't pinned. Fix them and pin again.\n${formatReport(own.report)}` };
    const report = (await checks.checkSource(body, threadId, undefined, own.asked)).text;
    const title = input.title ?? cardTitle(body, input.file ? path.basename(input.file).replace(/\.[^.]+$/, "") : "Iris card");
    const alert = input.alert ? { when: input.alert.when.trim(), ...(input.alert.message?.trim() ? { message: input.alert.message.trim().slice(0, 200) } : {}) } : undefined;
    const pin: Pin = { id: input.id ?? pinId(title, input.file ?? body), title, ...(input.file ? { file: input.file } : { source: body }), by: input.by, at: now(), ...(alert ? { alert } : {}), ...(input.status && !input.file ? { status: input.status } : {}) };
    const result = await withPins(threadId, async (): Promise<PinResult> => {
      const pins = await readPins(threadId);
      // Re-pinning updates the card, not the alert's history: the same condition keeps whether it
      // holds and was dismissed, so it never asks twice for one firing. With no condition given, the
      // pin keeps the alert it had; unpin to drop it.
      const before = pins.find((p) => p.id === pin.id)?.alert;
      if (before && (!pin.alert || pin.alert.when === before.when)) pin.alert = { ...before, ...(pin.alert?.message ? { message: pin.alert.message } : {}) };
      const change = upsertPin(pins, pin);
      if (!change.ok) return { ok: false, error: change.error };
      try {
        await writePins(threadId, change.pins);
      } catch (e) {
        if (e instanceof PinsTooLarge) return { ok: false, error: e.message };
        throw e;
      }
      return { ok: true, pin, replaced: change.replaced, report };
    });
    // A condition that already holds asks for attention now, not at the next round.
    if (result.ok && result.pin.alert) void checkThreadAlerts(threadId).catch(() => undefined);
    return result;
  }

  async function decideAlert(threadId: string, pin: Pin): Promise<boolean | null> {
    if (!pin.alert) return null;
    let source = pin.source ?? null;
    if (pin.file) {
      const read = await files.loadFile(threadId, pin.file, true);
      source = read.ok && typeof read.value === "string" ? cardFromFile(read.value) : null;
    }
    if (!source) return null;
    const { preloaded } = await checks.readLoads(loadRequests(source, { budget: ALERT_STEP_BUDGET }), threadId);
    const r = checkAlert(source, pin.alert.when, preloaded, ALERT_STEP_BUDGET);
    if (!r.ok) {
      bb.log.warn(`pin alert ${threadId}/${pin.id}: ${r.error}`);
      return null;
    }
    return r.held;
  }

  async function checkThreadAlerts(threadId: string, threadTitle?: string, signal?: AbortSignal): Promise<void> {
    const pins = await readPins(threadId);
    const withAlerts = pins.filter((p) => p.alert);
    if (!withAlerts.length) {
      alertIndex.remove(threadId);
      return;
    }
    // A thread's pins are decided together, so one slow source costs one wait, not one per pin.
    const decided = await Promise.all(withAlerts.map(async (pin) => [pin.id, { when: pin.alert?.when ?? "", held: await decideAlert(threadId, pin).catch(() => null) }] as const));
    if (signal?.aborted) return;
    const held = new Map(decided);
    const fired: Pin[] = [];
    await withPins(threadId, async () => {
      // Read again under the lock: the person may have dismissed or unpinned meanwhile.
      const current = await readPins(threadId);
      let changed = false;
      const next = current.map((pin) => {
        const h = held.get(pin.id);
        if (!pin.alert || !h || h.when !== pin.alert.when) return pin;
        const step = stepAlert(pin.alert, h.held, now());
        if (!step.changed) return pin;
        changed = true;
        const updated = { ...pin, alert: step.alert };
        if (step.fired) fired.push(updated);
        return updated;
      });
      if (changed) await writePins(threadId, next).catch((e: unknown) => bb.log.warn(`pin alerts for ${threadId}: ${e instanceof Error ? e.message : String(e)}`));
    });
    if (!fired.length) return;
    const title = threadTitle ?? (await bb.sdk.threads.get({ threadId }).then((t) => t.title || "a thread", () => "a thread"));
    for (const pin of fired) bb.realtime.publish("iris-alert", { threadId, threadTitle: title, pinId: pin.id, title: pin.title, message: alertText(pin) });
    // bb's own unread mark: the thread shows as needing a look in the sidebar on every device.
    await bb.sdk.threads.markUnread({ threadId }).catch(() => undefined);
  }

  /** Every thread id with a pins row (or a pre-1.10 pin). */
  async function pinnedThreadIds(): Promise<string[]> {
    const keys = [...(await kv.list("state:pins:")), ...(await kv.list("state:pin:"))];
    return [...new Set(keys.map((k) => k.replace(/^state:pins?:/, "")).filter(Boolean))];
  }

  /** The pins of each thread, a few reads at a time; strict lets a failed read throw. */
  async function readEach(ids: string[], strict: boolean): Promise<{ threadId: string; pins: Pin[] }[]> {
    const out: { threadId: string; pins: Pin[] }[] = [];
    await eachLimited(ids, PIN_READS_AT_ONCE, async (threadId) => {
      out.push({ threadId, pins: strict ? await readPins(threadId) : await readPins(threadId).catch(() => [] as Pin[]) });
    });
    // In the order asked, whatever order the reads finished in.
    const at = new Map(ids.map((id, k) => [id, k]));
    return out.sort((a, b) => (at.get(a.threadId) ?? 0) - (at.get(b.threadId) ?? 0));
  }

  /** Titles of open threads among ids; archived and deleted ones are left out. */
  async function openThreads(ids: string[], strict = false): Promise<Map<string, { title: string; projectId: string | null }>> {
    const out = new Map<string, { title: string; projectId: string | null }>();
    for (let i = 0; i < ids.length; i += 200) {
      const batch = ids.slice(i, i + 200);
      const call = bb.sdk.threads.list({ threadIds: batch, includeHidden: true, limit: batch.length });
      const rows = strict ? await call : await call.catch(() => []);
      for (const row of rows) {
        if (row.archivedAt !== null || row.deletedAt !== null) continue;
        out.set(row.id, { title: row.title?.trim() || row.titleFallback?.trim() || "Untitled thread", projectId: row.projectId ?? null });
      }
    }
    return out;
  }

  /** Strict one-time boot scan of open threads with alerting pins; never swallows KV or SDK errors. */
  function seedAlertingPins(): Promise<PinnedThread[]> {
    seedInflight ??= (async () => {
      // Once at boot, and most setups have no alerts: rows first, so no alert means no thread lookup.
      const withAlerts = (await readEach(await pinnedThreadIds(), true)).filter((t) => t.pins.some((p) => Boolean(p.alert)));
      if (!withAlerts.length) return [];
      const open = await openThreads(
        withAlerts.map((t) => t.threadId),
        true,
      );
      const out: PinnedThread[] = [];
      for (const t of withAlerts) {
        const row = open.get(t.threadId);
        if (row) out.push({ threadId: t.threadId, title: row.title, projectId: row.projectId, pins: t.pins });
      }
      return out;
    })().finally(() => {
      seedInflight = null;
    });
    return seedInflight;
  }

  /** One round: the alerting threads (none: nothing is read), at most ALERT_CONCURRENCY at once. */
  async function alertRound(signal?: AbortSignal): Promise<number> {
    return runPinAlertTick(
      {
        index: alertIndex,
        seedAllPins: seedAlertingPins,
        listThreads: (threadIds) => bb.sdk.threads.list({ threadIds, includeHidden: true, limit: Math.max(1, threadIds.length) }),
        checkThread: checkThreadAlerts,
        concurrency: ALERT_CONCURRENCY,
        onError: (threadId, e) => bb.log.warn(`pin alerts for ${threadId}: ${e instanceof Error ? e.message : String(e)}`),
        onSeedError: (e) => bb.log.warn(`pin alerts seed: ${e instanceof Error ? e.message : String(e)}`),
      },
      signal,
    );
  }

  function startAlerts() {
    bb.background.service("pin-alerts", {
      async start(signal) {
        while (!signal.aborted) {
          await alertRound(signal).catch((e: unknown) => bb.log.warn(`pin alerts: ${e instanceof Error ? e.message : String(e)}`));
          await new Promise<void>((resolve) => {
            if (signal.aborted) return resolve();
            const timer = setTimeout(resolve, ALERT_EVERY_MS);
            signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
          });
        }
      },
    });
  }

  /** The person dismisses a pin's alert (or every alert in the thread); it asks again only after it clears and holds again. */
  function ackAlerts(threadId: string, id: string | undefined): Promise<{ ok: boolean; acked: string[] }> {
    return withPins(threadId, async () => {
      const pins = await readPins(threadId);
      const acked: string[] = [];
      const next = pins.map((p) => {
        if (!needsAttention(p) || (id && p.id !== id) || !p.alert) return p;
        acked.push(p.id);
        return { ...p, alert: { ...p.alert, seen: true } };
      });
      if (acked.length) await writePins(threadId, next);
      return { ok: acked.length > 0, acked };
    });
  }

  function unpinCards(threadId: string, id: string | undefined, all: boolean): Promise<{ ok: boolean; removed: string[] }> {
    return withPins(threadId, async () => {
      const pins = await readPins(threadId);
      if (all) {
        if (pins.length) await writePins(threadId, []);
        return { ok: pins.length > 0, removed: pins.map((p) => p.id) };
      }
      const change = removePin(pins, id ?? "");
      if (change.ok) await writePins(threadId, change.pins);
      return { ok: change.ok, removed: change.ok ? [id ?? ""] : [] };
    });
  }

  /** Every open thread that has pins, for bb's home page: archived and deleted threads are left out. */
  async function allPins(): Promise<PinnedThread[]> {
    // Open threads first, then only their pins: an archived thread's row is never read.
    const open = await openThreads(await pinnedThreadIds());
    const withPinsList = (await readEach([...open.keys()], false)).filter((t) => t.pins.length > 0);
    const out: PinnedThread[] = [];
    for (const t of withPinsList) {
      const row = open.get(t.threadId);
      if (row) out.push({ threadId: t.threadId, title: row.title, projectId: row.projectId, pins: t.pins });
    }
    return newestPinnedFirst(out);
  }

  /**
   * iris_status: the thread's status card, pinned if it isn't, with the agent's part merged into what
   * was set before. Its source is written from that part; bb's own part loads live in the card.
   */
  /**
   * Reads, merges and writes the status pin under the thread's pin lock, so two updates at once
   * never lose one another's fields. The card is generated, so only its syntax is checked.
   */
  function setStatus(threadId: string, input: StatusInput): Promise<PinResult & { part?: StatusPart }> {
    return withPins(threadId, async () => {
      const pins = await readPins(threadId);
      const before = pins.find((p) => p.id === STATUS_PIN_ID);
      if (before && !before.status) return { ok: false, error: `a card pinned as "${STATUS_PIN_ID}" isn't a status card; unpin it first` };
      const merged = mergeStatus(before?.status, input, now());
      if (!merged.ok) return merged;
      const source = statusSource(merged.part);
      const own = checks.gate(source);
      if (!own.report.ok) return { ok: false, error: formatReport(own.report) };
      const pin: Pin = { id: STATUS_PIN_ID, title: STATUS_PIN_TITLE, source, by: "agent", at: now(), status: merged.part };
      const change = upsertPin(pins, pin);
      if (!change.ok) return { ok: false, error: change.error };
      try {
        await writePins(threadId, change.pins);
      } catch (e) {
        if (e instanceof PinsTooLarge) return { ok: false, error: e.message };
        throw e;
      }
      return { ok: true, pin, replaced: change.replaced, report: "", part: merged.part };
    });
  }

  /** Unpins the status card, and only a status card. */
  function clearStatus(threadId: string): Promise<boolean> {
    return withPins(threadId, async () => {
      const pins = await readPins(threadId);
      if (!pins.some((p) => p.id === STATUS_PIN_ID && p.status)) return false;
      await writePins(threadId, pins.filter((p) => p.id !== STATUS_PIN_ID));
      return true;
    });
  }

  return { readPins, writePins, pinCard, setStatus, clearStatus, ackAlerts, unpinCards, allPins, checkThreadAlerts, alertRound, startAlerts, alertingThreads: () => alertIndex.threadIds() };
}

export type Pins = ReturnType<typeof createPins>;

/** What the agent is told after a pin: where it shows and what the person can do with it. */
export function pinnedText(r: Extract<PinResult, { ok: true }>, count: number): string {
  const follows = r.pin.file ? ` It re-reads ${r.pin.file} every 3 seconds while it shows, so rewrite that file to update it.` : "";
  const alerts = r.pin.alert ? ` Iris checks "${r.pin.alert.when}" every 30 seconds; when it turns true the person sees an alert on the pin, a toast in bb and the thread marked unread (no phone push), until they dismiss it.` : "";
  return `${r.replaced ? "Replaced" : "Pinned"} "${r.pin.title}" (id ${r.pin.id}) beside this thread's conversation, ${count} of ${MAX_PINS} pins. The person sees it in the thread's right panel (Info tab, under Pinned cards), marked as pinned by the agent, with Unpin.${follows}${alerts}\n\n${r.report}`;
}

export const pinList = (pins: Pin[]) =>
  pins.length ? pins.map((p) => `- ${p.id}: "${p.title}", ${p.status ? "the status card (iris_status)" : p.file ? `follows ${p.file}` : "card source"}, pinned by ${p.by === "agent" ? "the agent" : "the person"}${p.alert ? `, alerts when ${p.alert.when}${needsAttention(p) ? " (alerting now)" : p.alert.firing ? " (holds, dismissed)" : ""}` : ""}`).join("\n") : "No pinned cards in this thread.";

/** What the agent is told after iris_status: what the card shows and when to call again. */
export function statusText(r: Extract<PinResult, { ok: true }>, part: StatusPart, count: number): string {
  return statusReply(r.replaced, part, count, MAX_PINS);
}
