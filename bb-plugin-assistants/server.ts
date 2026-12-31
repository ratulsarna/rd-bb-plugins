// Assistants: identity keys, subtitles, the fleet order and who hides in it,
// conversation moves
// and memory. The inbox board under Bots (settles, snoozes, pins, projects)
// comes from inbox-core and shares this plugin's database below.
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { INBOX_MIGRATIONS, registerInbox } from "inbox-core/server";
// Relative on purpose: a path install loads server.ts directly, where the
// bundler's "@/" alias does not exist.
import { ASSISTANTS_PROJECT_NAME, createIdentityResolver, isPipelineCardThread } from "./lib/assistant-identity";
import { registerCodexReports } from "./lib/codex-reports";
import { ROLE_THREADS, registerRoleThreads } from "./lib/role-threads";
import { choice, choicesFor, modelSettings, roles, type Role } from "./lib/role-models";
import { createRoleStore, REMOVE_CODER, ROLE_MIGRATION } from "./lib/role-store";
import {
  assistantConversationContext,
  assistantDestinationSchema,
  assistantMachineSchema,
  repointAutomations,
  targetingAutomationsOf,
} from "./lib/assistant-conversation";
import { isTimeZone } from "./memory/history";
import { CODEX_MEMORY } from "./memory/prompt";
import { MEMORY_CHANNEL, MemoryService } from "./memory/service";
import { createMemorySwitch, type ReplacementOptions } from "./memory/switch";
import { SUMMARY_RUNNERS } from "./memory/summarize";

const threadIdInput = z.object({ threadId: z.string().trim().min(1) });

export const assistantRpcContract = defineRpcContract({
  assistantModels: {
    input: z.null(),
    output: z.object({ settings: modelSettings, machines: z.array(z.object({ id: z.string(), name: z.string() })) }),
  },
  saveAssistantModels: { input: modelSettings, output: modelSettings },
  assistantSeeds: {
    input: threadIdInput,
    output: z.object({
      title: z.string().nullable(),
      projectId: z.string(),
      environmentId: z.string(),
      /** Stable across machines; null when the home cannot be derived. */
      identity: z.string().nullable(),
      sourceHostId: z.string(),
      machines: z.array(assistantMachineSchema),
      /** The mapped journal vault on the source host. */
      vaultPath: z.string().nullable(),
      providerId: z.string(),
      model: z.string().optional(),
      reasoningLevel: z.string().optional(),
      permissionMode: z.string().optional(),
      serviceTier: z.string().optional(),
      homePath: z.string().nullable(),
      homes: z.array(z.object({ name: z.string(), path: z.string() })),
      /** The replacement must keep this assistant’s memory. */
      memory: z.boolean(),
    }),
  },
  assistantDestination: {
    input: z.object({ threadId: z.string().trim().min(1), hostId: z.string().trim().min(1) }),
    output: assistantDestinationSchema,
  },
  listAssistantAvatars: {
    input: z.object({
      environmentIds: z.array(z.string().trim().min(1)).max(100),
    }),
    output: z.object({
      rows: z.array(
        z.object({ environmentId: z.string(), svg: z.string() }),
      ),
    }),
  },
  assistantIdentities: {
    input: z.object({
      environmentIds: z.array(z.string().trim().min(1)).max(100),
    }),
    output: z.object({
      rows: z.array(
        z.object({ environmentId: z.string(), identity: z.string() }),
      ),
    }),
  },
  listAssistantSubtitles: {
    input: z.object({}),
    output: z.object({
      rows: z.array(
        z.object({ identity: z.string(), subtitle: z.string() }),
      ),
    }),
  },
  assistantOrder: {
    input: z.object({}),
    output: z.object({ ids: z.array(z.string()) }),
  },
  setAssistantOrder: {
    input: z.object({
      identities: z.array(z.string().trim().min(1)).max(200),
    }),
    output: z.object({ ids: z.array(z.string()) }),
  },
  hiddenAssistants: {
    input: z.object({}),
    output: z.object({ ids: z.array(z.string()) }),
  },
  setAssistantHidden: {
    input: z.object({
      threadId: z.string().trim().min(1),
      hidden: z.boolean(),
    }),
    output: z.object({ ok: z.boolean() }),
  },
  setAssistantSubtitle: {
    input: z.object({
      threadId: z.string().trim().min(1),
      subtitle: z.string().trim().max(200),
    }),
    output: z.object({ ok: z.boolean() }),
  },
  createReplacementThread: {
    input: z.object({
      keepMemory: z.boolean().default(false),
      replaceThreadId: z.string().trim().min(1),
      title: z.string().nullable(),
      request: z.object({
        projectId: z.string().min(1),
        providerId: z.string().min(1),
        model: z.string(),
        reasoningLevel: z.string(),
        permissionMode: z.string(),
        serviceTier: z.string().optional(),
        executionInputSources: z.unknown(),
        environment: z.unknown(),
        input: z.array(z.unknown()).min(1),
        sendAt: z.number().optional(),
      }),
      destinationHostId: z.string().trim().min(1),
      homePath: z.string().min(1),
    }),
    output: z.object({ newThreadId: z.string(), warning: z.string().optional() }),
  },
  assistantMemory: {
    input: z.object({}),
    output: z.object({
      rows: z.array(z.object({
        identity: z.string(),
        warning: z.string().nullable(),
        /** The main chat while memory is on. */
        main: z.string().nullable(),
      })),
    }),
  },
  refreshAssistant: {
    input: threadIdInput,
    output: z.object({ ok: z.boolean() }),
  },
  pastAssistantThreads: {
    input: threadIdInput,
    output: z.object({
      rows: z.array(z.object({ id: z.string(), createdAt: z.number(), archivedAt: z.number() })),
    }),
  },
});

/** Realtime channel the assistant list re-reads subtitles on. */
export const SUBTITLE_CHANNEL = "assistant-subtitles";

/** Realtime channel the Bots section re-reads its row order on. */
export const ASSISTANT_ORDER_CHANNEL = "assistant-order";

/** Realtime channel the Bots section re-reads which bots hide on. */
export const HIDDEN_CHANNEL = "assistant-hidden";

export { MEMORY_CHANNEL };

export default function plugin(bb: BbPluginApi) {
  const db = bb.storage.database();
  bb.storage.migrate(db, [
    INBOX_MIGRATIONS.createThreadOverrides,
    `CREATE TABLE assistant_subtitles (
       identity TEXT PRIMARY KEY,
       subtitle TEXT NOT NULL
     )`,
    `CREATE TABLE assistant_order (
       identity TEXT PRIMARY KEY,
       rank     INTEGER NOT NULL
     )`,
    `CREATE TABLE assistant_hidden (
       identity TEXT PRIMARY KEY
     )`,
    ROLE_MIGRATION,
    REMOVE_CODER,
    ROLE_THREADS,
  ]);
  registerInbox(bb, db);
  const models = createRoleStore(db);
  try { models.get(); }
  catch (error) { bb.log.warn(`Could not initialize assistant models: ${String(error)}`); }

  const identityOfEnvironment = createIdentityResolver(bb);

  // Displays may fall back; writes and drag readiness require an answer so
  // a transient lookup or missing source cannot strand metadata under an id.
  const storageKeyOfEnvironment = async (
    environmentId: string,
    requireResolved = false,
  ): Promise<string> => {
    const resolved = await identityOfEnvironment(environmentId);
    if (requireResolved && (!resolved.ok || resolved.awaitingSource)) {
      throw new Error(`assistant identity for ${environmentId} unresolved; retry when its environment and project source are available`);
    }
    return resolved.identity ?? environmentId;
  };

  const readAssistantOrder = (): string[] =>
    (
      db
        .prepare(
          `SELECT identity FROM assistant_order ORDER BY rank`,
        )
        .all() as Array<{ identity: string }>
    ).map((row) => row.identity);

  const storageKeyOfThread = async (threadId: string): Promise<string> => {
    const thread = await bb.sdk.threads.get({ threadId });
    if (!thread.environmentId) {
      throw new Error(
        `thread ${threadId} has no environment — not an assistant home`,
      );
    }
    return storageKeyOfEnvironment(thread.environmentId, true);
  };

  // Shared by the rpc (sidebar editor) and the CLI (agents); empty subtitle clears.
  const writeSubtitle = async (
    threadId: string,
    subtitle: string,
  ): Promise<string> => {
    const identity = await storageKeyOfThread(threadId);
    if (subtitle === "") {
      db.prepare(
        `DELETE FROM assistant_subtitles WHERE identity = ?`,
      ).run(identity);
    } else {
      db.prepare(
        `INSERT INTO assistant_subtitles (identity, subtitle) VALUES (?, ?)
         ON CONFLICT(identity) DO UPDATE SET subtitle = excluded.subtitle`,
      ).run(identity, subtitle);
    }
    bb.realtime.publish(SUBTITLE_CHANNEL, { identity });
    return identity;
  };

  // Memory state lives beside each assistant's tree, outside data.db: see memory/state.ts.
  const memory = new MemoryService(bb, path.join(path.dirname(db.name), "memory"));
  bb.onDispose(() => memory.dispose());
  const switches = createMemorySwitch(bb, memory);
  const roleThreads = registerRoleThreads(bb);
  bb.experimental_hooks.on("message.dispatch", async (context) => {
    if (switches.isHeld(context.thread.id)) return { action: "wait", reason: "Moving the assistant to its new chat" };
    await roleThreads.prepare(context);
    return { action: "proceed" };
  });
  bb.agents.configure(({ provider, project, thread, origin }) => {
    const main = provider.id === "codex" && project.name.toLowerCase() === ASSISTANTS_PROJECT_NAME &&
      !thread.parentThreadId && origin.pluginId !== "side-chat" &&
      (switches.previews.has(thread.id) || memory.rows().some((row) => row.main === thread.id));
    return { tools: [], skills: [], instructions: main ? CODEX_MEMORY : undefined };
  });
  const settings = bb.settings.define({
    temporaryCodexReports: {
      type: "boolean",
      label: "Temporary Codex child reports",
      description: "For Codex chats in Bots, let compaction drop completed child reports from context. Originals stay in bb.",
      default: false,
    },
    summaryRunner: {
      type: "select",
      label: "Memory: summary runner",
      description: "The CLI on the bb server that writes memory summaries: `claude` on its Claude login (never an API key), or `pi` with any model pi knows.",
      options: SUMMARY_RUNNERS,
      default: "claude",
    },
    summaryModel: {
      type: "string",
      label: "Memory: summary model",
      description: "The model the runner writes summaries with: for claude, e.g. `haiku`; for pi, `provider/model`, e.g. `zai/glm-5.3-flash`.",
      default: "haiku",
      experimental_schema: z.string().trim().min(1),
    },
    summaryPool: {
      type: "number",
      label: "Memory: summaries at once",
      description: "Summary calls in flight across all assistants.",
      default: 8,
      experimental_schema: z.number().int().positive(),
    },
    summaryTarget: {
      type: "number",
      label: "Memory: summary length (bytes)",
      description: "The line length a summary asks for; 512 bytes stays the limit.",
      default: 512,
      experimental_schema: z.number().int().positive(),
    },
    timeZone: {
      type: "string",
      label: "Memory: your time zone",
      description: "The IANA zone, like `Asia/Kolkata`, that summaries date messages in. Defaults to the bb server's.",
      default: Intl.DateTimeFormat().resolvedOptions().timeZone,
      experimental_schema: z.string().trim().refine(isTimeZone, "not an IANA time zone, like Asia/Kolkata"),
    },
    summariesPaused: {
      type: "boolean",
      label: "Memory: pause summaries",
      description: "Let running summaries finish and pause new ones. Logging and recall continue. If the recap grows too large, sessions get older summaries and recent messages with gaps marked.",
      default: false,
    },
  });
  const refreshReports = registerCodexReports(bb, async () => (await settings.get()).temporaryCodexReports);
  const configure = ({ temporaryCodexReports, ...values }: Awaited<ReturnType<typeof settings.get>>) => {
    // Reconfiguring the summarizer also retries failed requests.
    if (!isDeepStrictEqual(values, memory.settings)) memory.configure(values);
  };
  settings.onChange((values) => { configure(values); refreshReports(); });
  void settings
    .get()
    .then((values) => {
      configure(values);
      return memory.start();
    })
    .catch((error) => bb.log.warn(`memory start: ${error instanceof Error ? error.message : String(error)}`));
  bb.events.on("experimental_thread.events", ({ thread }) => memory.onEvents(thread.id));
  bb.events.on("thread.idle", ({ thread }) => memory.onIdle(thread.id));
  bb.events.on("thread.archived", ({ thread }) => memory.onGone(thread.id, "archived"));
  bb.events.on("thread.deleted", ({ thread }) => memory.onGone(thread.id, "deleted"));

  const requireAssistantIdentity = async (target: string | { id: string; environmentId: string | null }): Promise<string> => {
    const thread = typeof target === "string" ? await bb.sdk.threads.get({ threadId: target }) : target;
    const identity = thread.environmentId ? await storageKeyOfEnvironment(thread.environmentId, true) : "";
    if (!identity.includes(":")) throw new Error(`thread ${thread.id} is not in an assistant home`);
    return identity;
  };

  /**
   * The main chat or its pending replacement can read a snapshot in its own home. Empty
   * for anyone else, helpers in its home included. A `claude` the main chat starts elsewhere inherits
   * its thread id but not its home. Throws only when it cannot tell.
   */
  const viewCommand = async (threadId: string | undefined, home: string | undefined, flag?: "--full" | "--compact"): Promise<string> => {
    if (threadId === undefined || home === undefined) return "";
    const { environmentId, providerId } = await bb.sdk.threads.get({ threadId });
    if (!environmentId) return "";
    const resolved = await identityOfEnvironment(environmentId);
    if (!resolved.ok || resolved.awaitingSource) throw new Error(`could not tell which assistant ${threadId} belongs to; try again`);
    if (resolved.identity === null) return "";
    const s = memory.state(resolved.identity);
    const preview = switches.previews.get(threadId);
    if (!s.on || (s.main !== threadId && preview?.identity !== resolved.identity)) return "";
    const { path: envPath } = await bb.sdk.environments.get({ environmentId });
    if (envPath === null || path.resolve(envPath) !== path.resolve(home)) return "";
    if (preview) return preview.view;
    const purpose = providerId === "codex" && !flag ? "detect"
      : providerId === "claude-code" && flag === "--compact" ? "compact"
      : "session";
    return memory.snapshot(resolved.identity, threadId, purpose);
  };

  const USAGE = {
    models: [
      "usage: bb assistants models [--assistant <thread-id>] [--json]",
      "       bb assistants models set <role> <provider> <model> <reasoning> [serviceTier] (--shared | --assistant <thread-id>)",
      "       bb assistants models use-default <role> --assistant <thread-id>",
    ].join("\n"),
    subtitle: "usage: bb assistants subtitle <thread-id> [text… | --clear]",
    memory: "usage: bb assistants memory on|off|status <thread-id> [--clear] | rebuild <thread-id> <from-message-id> | view --home <dir> [--full] | search <terms> [--from user|unii|work|tool|echo|note] [--before <id>] [--assistant <thread-id>]",
    recall: "usage: bb assistants recall <id> [n] [--assistant <thread-id>]",
    date: "usage: bb assistants date <id> [--assistant <thread-id>]",
    import: "usage: bb assistants import <thread-id> <thread-id|/path/to/file.jsonl>...",
    refresh: "usage: bb assistants refresh <thread-id> | --all",
  };
  const usageOf = (command: string) => USAGE[command as keyof typeof USAGE] ?? Object.values(USAGE).join("\n");

  const subtitleCommand = async (threadId: string, rest: string[]) => {
    if (rest.length === 0) {
      const thread = await bb.sdk.threads.get({ threadId });
      const row = thread.environmentId
        ? (db
            .prepare(
              `SELECT subtitle FROM assistant_subtitles WHERE identity = ?`,
            )
            .get(
              await storageKeyOfEnvironment(thread.environmentId),
            ) as { subtitle: string } | undefined)
        : undefined;
      return { exitCode: 0, stdout: `${row?.subtitle || "(none)"}\n` };
    }
    const subtitle =
      rest[0] === "--clear" ? "" : rest.join(" ").trim();
    if (subtitle.length > 200) {
      return {
        exitCode: 1,
        stderr: "subtitle is longer than 200 characters\n",
      };
    }
    await writeSubtitle(threadId, subtitle);
    return {
      exitCode: 0,
      stdout: subtitle
        ? `Subtitle set: ${subtitle}\n`
        : "Subtitle cleared\n",
    };
  };

  /** A memory write changes its whole home's state, so neither the thread it names nor its caller may be a Pipeline card thread. */
  const refuseCardThreads = async (...threadIds: Array<string | undefined>) => {
    for (const threadId of threadIds) {
      if (threadId !== undefined && isPipelineCardThread(await bb.sdk.threads.get({ threadId })))
        throw new Error(`${threadId} coordinates a Pipeline card; it cannot change its assistant's memory`);
    }
  };

  const memoryCommand = async (action: string, threadId: string, flag: string | undefined, caller: string | undefined) => {
    if (action !== "status" || flag === "--clear") await refuseCardThreads(threadId, caller);
    if (action === "on") return `Memory on for ${await memory.on(threadId)}, main chat ${threadId}`;
    const identity = await requireAssistantIdentity(threadId);
    if (action === "off") {
      await memory.off(identity, threadId);
      return `Memory off for ${identity}; its log, recall and date stay`;
    }
    if (action === "status") {
      if (flag === "--clear") memory.clearWarnings(identity);
      return memory.status(identity);
    }
    if (action === "rebuild" && flag !== undefined) return memory.rebuild(identity, Number(flag));
    throw new Error(USAGE.memory);
  };

  /** Read the calling thread's assistant, or `--assistant <thread-id>`. */
  const assistantTarget = (args: string[], callerThreadId: string | undefined) => {
    const k = args.indexOf("--assistant");
    const threadId = k >= 0 ? args[k + 1] : callerThreadId;
    if (!threadId) throw new Error("run this inside an assistant's thread, or pass --assistant <thread-id>");
    return { threadId, rest: k >= 0 ? [...args.slice(0, k), ...args.slice(k + 2)] : args };
  };

  const parseModelWriteArgs = (args: string[]) => {
    const positional: string[] = [];
    let assistant: string | undefined;
    let shared = false;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--assistant") {
        if (assistant !== undefined) throw new Error("Pass --assistant once");
        const value = args[++i];
        if (!value || value.startsWith("--")) throw new Error("--assistant needs a thread id");
        assistant = value;
      } else if (arg === "--shared") {
        if (shared) throw new Error("Pass --shared once");
        shared = true;
      } else if (arg.startsWith("--")) {
        throw new Error(`Unknown option: ${arg}`);
      } else {
        positional.push(arg);
      }
    }
    return { positional, assistant, shared };
  };
  const formatChoice = (value: { providerId: string; model: string; reasoningLevel: string; serviceTier?: string }) =>
    [value.providerId, value.model, value.reasoningLevel, value.serviceTier].filter(Boolean).join(" ");

  const assistantArgs = async (args: string[], callerThreadId: string | undefined) => {
    const { threadId, rest } = assistantTarget(args, callerThreadId);
    return { identity: await requireAssistantIdentity(threadId), rest };
  };

  bb.cli.register({
    name: "assistants",
    summary: "Assistant sidebar helpers",
    commands: [
      { name: "models", summary: "Show the assistant's current helper and review models as JSON", usage: USAGE.models },
      { name: "subtitle", summary: "Show, set, or clear an assistant's sidebar subtitle", usage: USAGE.subtitle },
      { name: "memory", summary: "Turn an assistant's endless conversation on or off, or show its state", usage: USAGE.memory },
      { name: "recall", summary: "Open a line of this assistant's memory view; n = 1 gives the message whole", usage: USAGE.recall },
      { name: "date", summary: "The date and time of a message in this assistant's memory", usage: USAGE.date },
      { name: "import", summary: "Seed an assistant's memory with past threads or a JSONL file, before memory is on", usage: USAGE.import },
      { name: "refresh", summary: "Put a memory-on assistant, or all of them, on the current instructions: stop, then compact", usage: USAGE.refresh },
    ],
    run: async (argv, ctx) => {
      const [command, ...args] = argv;
      try {
        switch (command) {
          case "models": {
            if (args[0] === "set") {
              const { positional, assistant, shared } = parseModelWriteArgs(args.slice(1));
              if ((assistant !== undefined) === shared) break;
              const [roleName, providerId, model, reasoningLevel, serviceTier, ...extra] = positional;
              if (!roleName || !providerId || !model || !reasoningLevel || extra.length > 0) break;
              if (!roles.includes(roleName as Role)) throw new Error(`Unknown role "${roleName}". Use one of: ${roles.join(", ")}`);
              const parsed = choice.safeParse({ providerId, model, reasoningLevel, ...(serviceTier ? { serviceTier } : {}) });
              if (!parsed.success) throw new Error(`Invalid model choice: ${parsed.error.issues.map(issue => `${issue.path.join(".") || "choice"}: ${issue.message}`).join("; ")}`);
              const identity = assistant === undefined ? null : await requireAssistantIdentity(await roleThreads.homeThread(assistant));
              const saved = models.setChoice(identity, roleName as Role, parsed.data);
              const effective = identity === null ? saved.defaults[roleName as Role] : choicesFor(saved, identity)[roleName as Role];
              return { exitCode: 0, stdout: `${identity === null ? "Shared default" : `Override for ${identity}`} ${roleName}: ${formatChoice(effective)}\n` };
            }
            if (args[0] === "use-default") {
              const { positional, assistant, shared } = parseModelWriteArgs(args.slice(1));
              if (shared || assistant === undefined || positional.length !== 1) break;
              const [roleName] = positional;
              if (!roles.includes(roleName as Role)) throw new Error(`Unknown role "${roleName}". Use one of: ${roles.join(", ")}`);
              const identity = await requireAssistantIdentity(await roleThreads.homeThread(assistant));
              const hadOverride = models.get().overrides[identity]?.[roleName as Role] !== undefined;
              const saved = models.clearOverride(identity, roleName as Role);
              const effective = choicesFor(saved, identity)[roleName as Role];
              return { exitCode: 0, stdout: `${hadOverride ? "Cleared" : "No"} ${roleName} override for ${identity}; using ${formatChoice(effective)}\n` };
            }
            const { threadId, rest } = assistantTarget(args, ctx?.threadId);
            if (rest.length && (rest.length !== 1 || rest[0] !== "--json")) break;
            const identity = await requireAssistantIdentity(await roleThreads.homeThread(threadId));
            return { exitCode: 0, stdout: JSON.stringify(choicesFor(models.get(), identity), null, 2) + "\n" };
          }
          case "subtitle":
            if (!args[0]) break;
            return await subtitleCommand(args[0], args.slice(1));
          case "memory":
            if (args[0] === "view") {
              const [, option, home, flag] = args;
              if (option !== "--home" || !home || args.length > 4) break;
              if (flag !== undefined && flag !== "--full" && flag !== "--compact") break;
              return { exitCode: 0, stdout: await viewCommand(ctx?.threadId, home, flag) };
            }
            if (args[0] === "search") {
              const { identity, rest } = await assistantArgs(args.slice(1), ctx?.threadId);
              return { exitCode: 0, stdout: await memory.search(identity, rest) + "\n" };
            }
            if (!args[0] || !args[1]) break;
            return { exitCode: 0, stdout: `${await memoryCommand(args[0], args[1], args[2], ctx?.threadId)}\n` };
          case "recall": {
            const { identity, rest } = await assistantArgs(args, ctx?.threadId);
            const [id, n = 1] = rest.map(Number);
            if (id === undefined) break;
            return { exitCode: 0, stdout: `${memory.recall(identity, id, n)}\n` };
          }
          case "date": {
            const { identity, rest } = await assistantArgs(args, ctx?.threadId);
            const [id] = rest.map(Number);
            if (id === undefined) break;
            return { exitCode: 0, stdout: `${memory.date(identity, id)}\n` };
          }
          case "refresh": {
            if (args.length !== 1) break;
            if (args[0] !== "--all") {
              await memory.refresh(args[0]);
              return { exitCode: 0, stdout: `Refreshing ${args[0]}: compaction started on the current instructions\n` };
            }
            const mains = memory.rows().flatMap(({ main }) => (main ? [main] : []));
            const results = await Promise.allSettled(mains.map((main) => memory.refresh(main)));
            const lines = results.map((r, i) => `${mains[i]}: ${r.status === "fulfilled" ? "compaction started" : r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
            return { exitCode: results.some((r) => r.status === "rejected") ? 1 : 0, stdout: `${lines.join("\n") || "No memory-on assistant has a main chat"}\n` };
          }
          case "import": {
            if (args.length < 2) break;
            await refuseCardThreads(args[0], ctx?.threadId);
            memory.startImport(await requireAssistantIdentity(args[0]), args.slice(1));
            return { exitCode: 0, stdout: `Import started; see bb assistants memory status ${args[0]}\n` };
          }
        }
        return { exitCode: 1, stderr: `${usageOf(command)}\n` };
      } catch (cause) {
        const message =
          cause instanceof Error ? cause.message : String(cause);
        return { exitCode: 1, stderr: `${message}\n` };
      }
    },
  });

  bb.rpc.register(assistantRpcContract, {
    async assistantModels() {
      const machines = (await bb.sdk.hosts.list()).filter(host => host.status === "connected")
        .map(({ id, name }) => ({ id, name }));
      return { settings: models.get(), machines };
    },
    async saveAssistantModels(input) {
      return models.save(input);
    },
    async assistantSeeds({ threadId }) {
      const context = await assistantConversationContext(bb, threadId);
      if (memory.isOn(context.identity)) memory.requireMain(context.identity, threadId);
      // A source conversation can outlive its provider; use normal composer defaults then.
      const options = await bb.sdk.threads.defaultExecutionOptions({ threadId }).catch((error: unknown) => {
        bb.log.warn(`Could not seed execution options for ${threadId}: ${String(error)}`);
        return null;
      });
      return {
        title: context.thread.title,
        projectId: context.thread.projectId,
        environmentId: context.env.id,
        sourceHostId: context.env.hostId,
        machines: context.machines,
        identity: context.identity,
        vaultPath: context.machines.find((host) => host.hostId === context.env.hostId)?.vaultPath ?? null,
        providerId: context.thread.providerId,
        ...(options ? {
          model: options.model,
          reasoningLevel: options.reasoningLevel,
          permissionMode: options.permissionMode,
          serviceTier: options.serviceTier,
        } : {}),
        homePath: context.env.path,
        homes: [{ name: context.segment, path: context.env.path! }],
        memory: memory.isOn(context.identity),
      };
    },
    async assistantDestination({ threadId, hostId }) {
      return (await assistantConversationContext(bb, threadId)).destination(hostId);
    },
    // An assistant's picture is a file it owns: <home>/avatar.svg. No store,
    // no upload — the assistant (or the user) writes the file and the sidebar
    // picks it up. Rendered via an <img> data URL, so embedded scripts are
    // inert. Missing or bogus files just mean initials.
    async listAssistantAvatars({ environmentIds }) {
      const rows = await Promise.all(
        [...new Set(environmentIds)].map(async (environmentId) => {
          try {
            const env = await bb.sdk.environments.get({ environmentId });
            if (!env.path) return null;
            const file = await bb.sdk.files.read({
              hostId: env.hostId,
              path: `${env.path}/avatar.svg`,
            });
            if (file.sizeBytes > 100_000) return null;
            const svg =
              file.contentEncoding === "base64"
                ? Buffer.from(file.content, "base64").toString("utf8")
                : file.content;
            const head = svg.trimStart().slice(0, 5).toLowerCase();
            if (!head.startsWith("<svg") && !head.startsWith("<?xml"))
              return null;
            return { environmentId, svg };
          } catch {
            return null;
          }
        }),
      );
      return { rows: rows.filter((row) => row !== null) };
    },
    // environmentId → stable assistant identity, for rows the board has.
    // Final non-home answers keep their own id; unresolved reads reject so
    // the client cannot enable dragging with temporary fallback keys.
    async assistantIdentities({ environmentIds }) {
      const rows = await Promise.all(
        [...new Set(environmentIds)].map(async (environmentId) => ({
          environmentId,
          identity: await storageKeyOfEnvironment(environmentId, true),
        })),
      );
      return { rows };
    },
    async listAssistantSubtitles() {
      const rows = (
        db
          .prepare(`SELECT identity, subtitle FROM assistant_subtitles`)
          .all() as Array<{ identity: string; subtitle: string }>
      ).map((row) => ({
        identity: row.identity,
        subtitle: row.subtitle,
      }));
      return { rows };
    },
    async hiddenAssistants() {
      const rows = db
        .prepare(`SELECT identity FROM assistant_hidden`)
        .all() as Array<{ identity: string }>;
      return { ids: rows.map((row) => row.identity) };
    },
    async setAssistantHidden({ threadId, hidden }) {
      const identity = await storageKeyOfThread(threadId);
      db.prepare(
        hidden
          ? `INSERT OR IGNORE INTO assistant_hidden (identity) VALUES (?)`
          : `DELETE FROM assistant_hidden WHERE identity = ?`,
      ).run(identity);
      bb.realtime.publish(HIDDEN_CHANNEL, { identity });
      return { ok: true };
    },
    async setAssistantSubtitle({ threadId, subtitle }) {
      await writeSubtitle(threadId, subtitle);
      return { ok: true };
    },
    async assistantOrder() {
      return { ids: readAssistantOrder() };
    },
    // Resolve environment-id inputs before touching the saved order.
    // Ids the fleet no longer has just stop matching and the next write
    // clears them.
    async setAssistantOrder({ identities }) {
      const keys = await Promise.all(identities.map((identity) =>
        identity.includes(":")
          ? identity
          : storageKeyOfEnvironment(identity, true),
      ));
      db.prepare(`DELETE FROM assistant_order`).run();
      const insert = db.prepare(
        `INSERT INTO assistant_order (identity, rank) VALUES (?, ?)`,
      );
      [...new Set(keys)].forEach((identity, rank) => {
        insert.run(identity, rank);
      });
      bb.realtime.publish(ASSISTANT_ORDER_CHANNEL, {});
      return { ids: readAssistantOrder() };
    },
    async createReplacementThread({ replaceThreadId, request, destinationHostId, homePath, keepMemory }) {
      const context = await assistantConversationContext(bb, replaceThreadId);
      if (request.projectId !== context.thread.projectId)
        throw new Error("Keep the assistants project selected");
      if (keepMemory) {
        memory.requireMain(context.identity, replaceThreadId);
        memory.requireProvider(request.providerId);
      }
      await context.validate(destinationHostId, homePath);
      // Listed before spawning, so an unreachable automations plugin refuses
      // the restart instead of stranding jobs on an archived thread.
      const automations = await targetingAutomationsOf(bb, replaceThreadId);
      // Copy composer selections only. Filing and lifecycle always belong to this flow.
      const options = {
        projectId: request.projectId,
        providerId: request.providerId,
        model: request.model,
        reasoningLevel: request.reasoningLevel,
        permissionMode: request.permissionMode,
        serviceTier: request.serviceTier,
        executionInputSources: request.executionInputSources,
        input: request.input,
        sendAt: request.sendAt,
        title: context.thread.title ?? undefined,
        environment: { type: "host", hostId: destinationHostId, workspace: { type: "unmanaged", path: homePath } },
      } as ReplacementOptions;
      if (keepMemory) return switches.replace(context, options, { hostId: destinationHostId, home: homePath }, automations);
      if (memory.isOn(context.identity)) throw new Error("Memory settings changed. Reopen the dialog.");
      const fresh = await bb.sdk.threads.spawn(options);
      const stuck = await repointAutomations(bb, automations, fresh.id);
      // Runs against an archived thread are skipped, so the old one stays
      // live until every automation follows the new one.
      if (stuck.length > 0)
        return { newThreadId: fresh.id, warning: `Old conversation kept, these automations still target it: ${stuck.join("; ")}` };
      try {
        await bb.sdk.threads.archive({ threadId: replaceThreadId });
      } catch (error) {
        return { newThreadId: fresh.id, warning: `Old conversation could not be archived: ${error instanceof Error ? error.message : String(error)}` };
      }
      return { newThreadId: fresh.id };
    },
    async assistantMemory() {
      return { rows: memory.rows() };
    },
    async refreshAssistant({ threadId }) {
      await memory.refresh(threadId);
      return { ok: true };
    },
    async pastAssistantThreads({ threadId }) {
      const thread = await bb.sdk.threads.get({ threadId });
      if (!thread.environmentId) return { rows: [] };
      const identity = await storageKeyOfEnvironment(thread.environmentId, true);
      const archived = (await bb.sdk.threads.list({ archived: true, projectId: thread.projectId, hasParent: false }))
        .filter((past) => past.environmentId && past.archivedAt != null && !isPipelineCardThread(past));
      // One lookup per home, not per thread: a busy assistant has dozens.
      const environmentIds = [...new Set(archived.map((past) => past.environmentId!))];
      const keys = new Map(await Promise.all(
        environmentIds.map(async (id) => [id, await storageKeyOfEnvironment(id)] as const),
      ));
      return {
        rows: archived
          .filter((past) => keys.get(past.environmentId!) === identity)
          .sort((a, b) => b.archivedAt! - a.archivedAt!)
          .map((past) => ({ id: past.id, createdAt: past.createdAt, archivedAt: past.archivedAt! })),
      };
    },
  });
}
