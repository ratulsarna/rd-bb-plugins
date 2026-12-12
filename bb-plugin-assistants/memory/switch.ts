import { randomUUID } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { assistantConversationContext, repointAutomations, targetingAutomationsOf, type TargetingAutomation } from "../lib/assistant-conversation";
import { requireIdle } from "../lib/idle-thread";
import { setHook } from "./hook";
import type { MemoryService } from "./service";

export type ReplacementOptions = Extract<Parameters<BbPluginApi["sdk"]["threads"]["spawn"]>[0], { input: unknown }>;
type Home = { hostId: string; home: string };
type Source = Awaited<ReturnType<typeof assistantConversationContext>>;
type Preview = { identity: string; view: string; controller: AbortController };
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

/** A replacement has read-only access to one snapshot until it proves it loaded the end. */
export function createMemorySwitch(bb: BbPluginApi, memory: MemoryService) {
  const threads = bb.sdk.threads;
  const switching = new Set<string>();
  const previews = new Map<string, Preview>();
  const held = new Set<string>();
  bb.experimental_hooks.on("message.dispatch", ({ thread }) => held.has(thread.id)
    ? { action: "wait", reason: "Moving the assistant to its new chat" }
    : { action: "proceed" });
  bb.events.on("thread.failed", ({ thread, error }) => previews.get(thread.id)?.controller.abort(error));
  bb.onDispose(() => {
    for (const preview of previews.values()) preview.controller.abort();
  });

  async function sourceReady(source: Source, moving = false) {
    const { thread, identity } = source;
    memory.requireMain(identity, thread.id);
    const roots = await threads.list({ projectId: thread.projectId, hasParent: false, archived: false });
    const row = roots.find((r) => r.id === thread.id);
    if (!row || row.environmentId !== thread.environmentId) throw new Error("The original chat changed. Reopen the dialog.");
    return requireIdle(bb, row, "Switch", moving);
  }

  async function listHelpers(parentThreadId: string) {
    const rows = [];
    for (;;) {
      const page = await threads.list({ parentThreadId, archived: false, includeHidden: true, limit: 100, offset: rows.length });
      rows.push(...page);
      if (page.length < 100) break;
    }
    return rows;
  }

  async function helpers(parentThreadId: string) {
    const rows = await listHelpers(parentThreadId);
    for (const row of rows) {
      if (row.lifecycleOwnerThreadId === parentThreadId || row.sourceThreadId === parentThreadId && row.visibility === "hidden")
        throw new Error(`${row.title ?? row.id} would be archived with the original chat.`);
      await requireIdle(bb, row, "Switch");
    }
    return rows;
  }

  async function confirmRead(target: { threadId: string }, home: Home, identity: string, snapshot: string) {
    const code = randomUUID().slice(0, 8);
    const controller = new AbortController();
    previews.set(target.threadId, { identity, view: snapshot + `\nStartup check code: ${code}\n`, controller });
    const queue = await threads.queuedMessages.list(target);
    if (queue.length !== 1) throw new Error("The startup check was not queued on its own.");
    const check = await threads.queuedMessages.send({ ...target, queuedMessageId: queue[0].id, mode: "auto" });
    if (check.delivery === "queued") throw new Error("The startup check is waiting for capacity. Please try again later.");
    await threads.wait({ ...target, status: "idle", timeoutMs: 240_000, signal: controller.signal });
    const candidate = await assistantConversationContext(bb, target.threadId);
    if (candidate.identity !== identity || candidate.env.hostId !== home.hostId || candidate.env.path !== home.home)
      throw new Error("The new chat did not open in the chosen home.");
    const { output } = await threads.output(target);
    if (!output?.includes(code)) throw new Error("The new chat could not confirm it read the full memory.");
  }

  async function replace(source: Source, options: ReplacementOptions, home: Home, jobs: TargetingAutomation[]) {
    const { identity, thread } = source;
    const old = thread.id;
    if (switching.has(identity)) throw new Error("This assistant is already switching. Wait for it to finish.");
    switching.add(identity);
    let next: string | undefined;
    let installed = false;
    let committed = false;
    const moving = new Set<string>();
    const queued: string[] = [];
    const warnings: string[] = [];
    const attempt = async (label: string, run: () => Promise<unknown>) => {
      try { await run(); } catch (error) { warnings.push(`${label}: ${reason(error)}`); }
    };
    try {
      await sourceReady(source);
      const children = await helpers(old);
      const snapshot = await memory.snapshot(identity, old, "switch");
      const count = memory.chat(identity).T;
      // Queue only the read-only check. The actual draft stays out of the new chat until memory works.
      const { input, sendAt, ...execution } = options;
      const fresh = await threads.spawn({
        ...execution, visibility: "hidden", sectionId: thread.sectionId,
        prompt: `[Switching from thread ${old}] Read-only startup check. Load your full memory using the normal startup instructions. Reply only with the check code at the end of the snapshot. If missing, report the problem. Do no other work, edits, delegation or messaging. Wait for the next request.`,
        sendAt: Date.now() + 86_400_000,
      });
      next = fresh.id;
      const target = { threadId: fresh.id };
      if (fresh.providerId !== options.providerId) throw new Error("The selected provider was unavailable.");
      if (fresh.providerId === "claude-code") {
        await setHook(bb, home, true, fresh.id);
        installed = thread.providerId !== "claude-code";
      }
      await confirmRead(target, home, identity, snapshot);

      // Reparenting sends system messages to both chats. Hold those and any new work during the move.
      held.add(old);
      held.add(fresh.id);
      const reminders = await sourceReady(source);
      await memory.catchUp(identity, old);
      if (memory.chat(identity).T !== count) throw new Error("The original chat received new work. Please try again.");
      const current = await helpers(old);
      if (current.length !== children.length || current.some((r) => !children.some((c) => c.id === r.id)))
        throw new Error("The helper list changed. Please try again.");
      for (const child of current) {
        moving.add(child.id);
        await threads.update({ threadId: child.id, parentThreadId: fresh.id });
      }
      const latestJobs = await targetingAutomationsOf(bb, old);
      if (latestJobs.length !== jobs.length || latestJobs.some((job) => !jobs.some((j) => j.id === job.id)))
        throw new Error("Automations changed. Please try again.");
      const stuck = await repointAutomations(bb, latestJobs, fresh.id);
      if (stuck.length) throw new Error(`Could not move automations: ${stuck.join("; ")}`);
      if ((await helpers(old)).length || (await targetingAutomationsOf(bb, old)).length)
        throw new Error("A new helper or automation appeared. Please try again.");
      if (thread.pinnedAt != null) await threads.pin(target);
      await threads.update({ ...target, visibility: "visible" });
      // Keep the original queue intact until all the copies and the draft are accepted.
      for (const reminder of reminders) {
        const copy = await threads.send({ ...target, mode: "queue-if-active", input: reminder.content, sendAt: reminder.sendAt });
        if (copy.delivery !== "queued") throw new Error("The reminder could not be scheduled.");
        queued.push(copy.queuedMessage.id);
      }
      const draft = await threads.send({ ...target, mode: "queue-if-active", input, sendAt });
      if (draft.delivery === "queued") queued.push(draft.queuedMessage.id);
      const latest = await sourceReady(source, true);
      if (latest.length !== reminders.length || latest.some((r, i) => r.id !== reminders[i].id || r.updatedAt !== reminders[i].updatedAt))
        throw new Error("Scheduled messages changed. Please try again.");
      memory.transfer(identity, old, fresh.id);
      committed = true;
      previews.delete(fresh.id);
      await attempt("Original chat kept", () => threads.archive({ threadId: old }));
      if (reminders.length) await attempt("Check the original reminders", async () => {
        // An unarchive must not repeat reminders.
        for (const row of await threads.queuedMessages.list({ threadId: old })) {
          if (reminders.some((r) => r.id === row.id && r.updatedAt === row.updatedAt))
            await threads.queuedMessages.delete({ threadId: old, queuedMessageId: row.id });
        }
      });
      await attempt("Could not log the startup check", () => memory.catchUp(identity, fresh.id));
      if (fresh.providerId === "codex" && thread.providerId === "claude-code")
        await attempt("Could not remove the old Claude hook", () => setHook(bb, home, false));
      return { newThreadId: fresh.id, ...(warnings.length ? { warning: warnings.join("; ") } : {}) };
    } catch (error) {
      if (next && !committed) {
        const id = next;
        previews.delete(id);
        for (const queuedMessageId of queued)
          await attempt("Check queued messages", () => threads.queuedMessages.delete({ threadId: id, queuedMessageId }));
        // A failed update may have reached bb. Check actual ownership before undoing or archiving.
        await attempt("Check helpers", async () => {
          const attached = await listHelpers(id);
          for (const child of attached) {
            if (moving.has(child.id))
              await attempt(`Could not return helper ${child.id}`, () => threads.update({ threadId: child.id, parentThreadId: old }));
            else warnings.push(`New helper ${child.id} is attached to ${id}`);
          }
        });
        await attempt("Check automations", async () => {
          const transferred = await targetingAutomationsOf(bb, id);
          const ours = transferred.filter((job) => jobs.some((j) => j.id === job.id));
          warnings.push(...await repointAutomations(bb, ours, old));
          if (ours.length !== transferred.length) warnings.push(`New automations target ${id}`);
        });
        if (!warnings.length) await attempt("Could not discard startup check", () => threads.archive({ threadId: id }));
        if (warnings.length) await attempt(`Inspect ${id}`, () => threads.update({ threadId: id, visibility: "visible" }));
        if (installed) await attempt("Could not remove Claude hook", () => setHook(bb, home, false));
      }
      throw new Error([reason(error), ...warnings].join("; "));
    } finally {
      switching.delete(identity);
      const release = held.delete(old);
      if (next) held.delete(next);
      if (release && !memory.disposed) await bb.experimental_hooks.recheck("message.dispatch").catch((error) => bb.log.warn(reason(error)));
    }
  }

  return { previews, replace };
}
