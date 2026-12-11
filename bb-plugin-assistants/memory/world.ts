// Test helper: one assistant home on one machine, and the slice of bb the memory code talks to, as plain
// maps a test can change between steps. Temp dirs only.
import type { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createFakePluginHost, type FakeSdkOverrides, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import type { EventRow } from "./history";
import { MemoryService, TIMING, type Timing } from "./service";

// With the fields bb's thread list adds, which a refresh reads to tell whether a chat is busy.
export type FakeThread = ReturnType<typeof makeThreadResponse> & {
  activity: { activeBackgroundAgentCount: number; activeBackgroundCommandCount: number; activeGoalCount: number; activePlanModeCount: number; activeWorkflowCount: number };
  hasPendingInteraction: boolean;
  queuedWork: "none" | "waiting" | "failed";
};

export const FAST: Timing = { retryMs: 100, hookGraceMs: 250, stopWaitMs: 100 };
export const IDENTITY = "fleet:zz-test";
export const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

export function world() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memory-world-"));
  const assistantsRoot = path.join(base, "assistants");
  const vault = path.join(base, "vault");
  const home = path.join(assistantsRoot, "zz-test");
  fs.mkdirSync(path.join(home, ".pi"), { recursive: true });
  fs.writeFileSync(path.join(home, ".pi", "SYSTEM.md"), "");
  fs.mkdirSync(vault);

  const threads = new Map<string, FakeThread>();
  const events = new Map<string, EventRow[]>();
  const failures: { events?: Error; files?: Error } = {};
  /** Runs on each events read, before it answers: a test can make something happen mid-read. */
  const taps: { events?: (threadId: string) => void | Promise<void>; get?: (threadId: string) => void | Promise<void> } = {};
  let seq = 0;
  /** Stops and compacts, in the order bb got them. */
  const actions: Array<{ type: "stop" | "compact"; threadId: string }> = [];
  /** Per thread, its queued messages. */
  const queues = new Map<string, unknown[]>();
  /** The status a stop leaves: `stopping` is a stop its machine never confirmed. */
  const stops = { leave: "idle" as FakeThread["status"] };

  const thread = (id: string, over: Partial<FakeThread> = {}): FakeThread => {
    const t: FakeThread = {
      ...makeThreadResponse({ id, projectId: "fleet", providerId: "claude-code", environmentId: "env", title: "Test" }),
      activity: { activeBackgroundAgentCount: 0, activeBackgroundCommandCount: 0, activeGoalCount: 0, activePlanModeCount: 0, activeWorkflowCount: 0 },
      hasPendingInteraction: false,
      queuedWork: "none",
      ...over,
    };
    threads.set(id, t);
    return t;
  };
  thread("thr_main");

  /** Append an event to a thread's log, as a provider would. */
  const emit = (threadId: string, type: string, data: Record<string, unknown>) => {
    const row = { seq: ++seq, createdAt: Date.now(), type, data };
    events.set(threadId, [...(events.get(threadId) ?? []), row]);
    return row;
  };
  const say = (threadId: string, text: string) => emit(threadId, "client/turn/requested", { initiator: "user", senderThreadId: null, input: [{ type: "text", text }] });
  const reply = (threadId: string, text: string) => emit(threadId, "item/completed", { item: { type: "agentMessage", id: `m${seq}`, text } });
  // Like bb: an archive walks children, lifecycle dependents and hidden source threads, through archived
  // ones and never through deleted ones, and archives each live one.
  const archive = (id: string, at: number, seen = new Set<string>()) => {
    const t = threads.get(id)!;
    if (seen.has(id) || t.deletedAt !== null) return;
    seen.add(id);
    if (t.archivedAt === null) t.archivedAt = at;
    for (const o of threads.values()) {
      if (o.parentThreadId === id || o.lifecycleOwnerThreadId === id || (o.sourceThreadId === id && o.visibility === "hidden")) archive(o.id, at, seen);
    }
  };
  /** Each environment's home: `env` is the assistant's own. */
  const environments = new Map([["env", { id: "env", projectId: "fleet", hostId: "srv", path: home as string | null }]]);

  const automations = new Map<string, string>();
  const sdk: FakeSdkOverrides = {
      threads: {
        get: async ({ threadId }) => {
          await taps.get?.(threadId);
          const t = threads.get(threadId);
          if (!t || t.deletedAt !== null) throw Object.assign(new Error(`HTTP 404: thread ${threadId} not found`), { status: 404 });
          return structuredClone(t);
        },
        // Like bb: without `archived`, both archived and live threads; never deleted ones.
        list: async ({ projectId, parentThreadId, hasParent, archived, includeHidden } = {}) =>
          [...threads.values()]
            .filter((t) => t.deletedAt === null && (archived === undefined || archived === (t.archivedAt !== null)) && (includeHidden || t.visibility === "visible"))
            .filter((t) => (projectId === undefined || t.projectId === projectId) && (parentThreadId !== undefined ? t.parentThreadId === parentThreadId : hasParent !== false || t.parentThreadId === null))
            .map((t) => structuredClone(t)),
        events: {
          list: async ({ threadId, types, afterSeq, order, limit }) => {
            if (failures.events) throw failures.events;
            if (Number(limit ?? 100) > 100) throw new Error("HTTP 400: Thread event limit cannot exceed 100");
            await taps.events?.(threadId);
            const rows = (events.get(threadId) ?? []).filter((r) => (!types || (types as readonly string[]).includes(r.type)) && r.seq > Number(afterSeq ?? 0));
            if (order === "desc") rows.reverse();
            return structuredClone(rows.slice(0, Number(limit ?? 100)));
          },
        },
        archive: async ({ threadId }) => {
          archive(threadId, Date.now());
          return {};
        },
        stop: async ({ threadId }) => {
          actions.push({ type: "stop", threadId });
          threads.get(threadId)!.status = stops.leave;
          return { ok: true };
        },
        // Like bb: settles at once when the status already matches, else times out.
        wait: async ({ threadId, status }) => {
          const t = threads.get(threadId)!;
          if (t.status !== status) throw new Error(`timed out waiting for ${threadId} to be ${status}`);
          return { matched: true, target: { kind: "status", status }, thread: structuredClone(t), threadId } as never;
        },
        compact: async ({ threadId }) => {
          actions.push({ type: "compact", threadId });
          return { ok: true };
        },
        queuedMessages: { list: async ({ threadId }) => (queues.get(threadId) ?? []) as never },
      },
      environments: {
        get: async ({ environmentId }) => {
          const env = environments.get(environmentId);
          if (!env) throw new Error(`environment ${environmentId} not found`);
          return env;
        },
      },
      projects: { get: async () => ({ id: "fleet", name: "assistants", sources: [{ hostId: "srv", path: assistantsRoot }] }) },
      // Like a host: a missing file is a 404, and a write with `expectedSha256` lands only on that content (null: none).
      files: {
        read: async ({ path: file }) => {
          if (failures.files) throw failures.files;
          if (!fs.existsSync(file)) throw Object.assign(new Error(`HTTP 404: Path does not exist: ${file}`), { status: 404 });
          const content = fs.readFileSync(file, "utf8");
          return { path: file, content, contentEncoding: "utf8", sha256: sha(content), sizeBytes: content.length };
        },
        write: async ({ path: file, content, createParents, expectedSha256 }) => {
          if (expectedSha256 !== undefined) {
            const current = fs.existsSync(file) ? sha(fs.readFileSync(file, "utf8")) : null;
            if (current !== expectedSha256) return { outcome: "conflict", currentSha256: current };
          }
          if (createParents) fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, content);
          return { outcome: "written", sha256: sha(content), sizeBytes: content.length };
        },
        remove: async ({ path: file }) => {
          if (!fs.existsSync(file)) throw Object.assign(new Error(`HTTP 404: Path does not exist: ${file}`), { status: 404 });
          fs.rmSync(file);
          return {};
        },
      },
      plugins: {
        callRpc: async ({ pluginId, method, input, outputSchema }) => {
          if (pluginId === "automations") {
            if (method === "automations_overview") return outputSchema.parse({
              automations: Array.from(automations, ([id, targetThreadId]) => ({
                automation: { id, name: id, projectId: "ops", execution: { mode: "agent", targetThreadId } },
              })),
            });
            if (method === "automations_update") {
              const { automationId, agent } = input as { automationId: string; agent: { target: { threadId: string } } };
              automations.set(automationId, agent.target.threadId);
              return outputSchema.parse({});
            }
          }
          if (pluginId === "private-sync") {
            const node = (p: string) => ({ hostId: "srv", path: p, phase: "ready", ready: true, error: null });
            if (method === "status") {
              return outputSchema.parse({ enabled: false, paused: false, configError: null, folders: [{ id: "assistants", nodes: [node(assistantsRoot)] }, { id: "vault", nodes: [node(vault)] }] });
            }
            if (method === "machineDirectory") return outputSchema.parse([{ hostId: "srv", name: "Server", connected: true }]);
          }
          throw new Error(`unexpected rpc ${pluginId}.${method}`);
        },
      },
  };
  const { bb, harness } = createFakePluginHost({ pluginId: "assistants", sdk });

  const services: MemoryService[] = [];
  /** A service over this world's memory dir, as one plugin load. */
  const service = (timing: Partial<Timing> = {}, spawnProcess?: typeof spawn) => {
    const svc = new MemoryService(bb, path.join(base, "memory"), { ...TIMING, ...FAST, ...timing }, spawnProcess);
    services.push(svc);
    return svc;
  };
  const dispose = async () => {
    await Promise.all(services.splice(0).map((svc) => svc.dispose()));
    return harness.lifecycle.dispose();
  };

  return { bb, harness, automations, base, home, assistantsRoot, environments, threads, events, failures, taps, actions, queues, stops, thread, emit, say, reply, service, dispose };
}
