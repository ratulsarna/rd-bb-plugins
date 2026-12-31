// `bb iris`: check, pin, cards and docs from an agent's shell. A dev instance registers it too,
// under its own id.
import path from "node:path";
import { PluginCliError, cliCommand, defineCli, type BbPluginApi } from "@get-bb/plugin-sdk";
import { CATALOG } from "../core/catalog";
import { checkFeed } from "../core/plugin-data";
import { cardFromFile } from "../core/pins";
import { docsFor } from "../core/prompt";
import type { Cards } from "./cards";
import { cardList, parseAssignments, setText } from "./cards";
import type { Checks } from "./checks";
import type { Files } from "./files";
import type { Pins } from "./pins";
import { pinList, pinnedText } from "./pins";

/**
 * A path from a shell command, as the caller meant it: relative to the shell's own folder
 * (ctx.cwd), not to bb's. Absolute and $BB_THREAD_STORAGE paths pass through as they are.
 */
export function callerPath(file: string, cwd: string | undefined): string {
  if (path.isAbsolute(file) || file.startsWith("$BB_THREAD_STORAGE") || !cwd) return file;
  return path.resolve(cwd, file);
}

/** A block's body: without its ``` lines, if it has them. */
export const blockBody = (source: string) => source.replace(/^\s*```[\w-]*[^\n]*\n/, "").replace(/```\s*$/, "");

const needsThread = (what: string) => new PluginCliError(`${what} the thread it runs in`, { code: "thread_required", hint: "Run it from an agent's shell in bb, where BB_THREAD_ID is set" });

export function cliSpec(bb: BbPluginApi, deps: { files: Files; checks: Checks; pins: Pins; cards: Cards }) {
  const { files, checks, pins, cards } = deps;

  /** A card file's text through the thread's own roots, or a CLI error that says why it can't be read. */
  async function readCardFile(threadId: string, file: string): Promise<string> {
    const read = await files.loadFile(threadId, file, true);
    if (!read.ok || typeof read.value !== "string") throw new PluginCliError(`couldn't read ${file}${read.ok ? ": not a text file" : `: ${read.error}`}`, { code: "unreadable" });
    return read.value;
  }

  return defineCli({
    name: bb.pluginId,
    summary: "Iris: live UI in bb chat",
    commands: {
      check: cliCommand({
        summary: "Check an Iris block or iris-react app from a file and print what the person will see",
        positionals: [{ name: "file", description: "A file holding the block (with or without the ``` lines)", required: true }] as const,
        async run({ positionals }, ctx) {
          const fs = await import("node:fs/promises");
          const file = callerPath(positionals.file, ctx.cwd);
          // From a thread, the file is read through bb on the thread's own host, like the card reads it;
          // its files, bb data and plugin feeds are read as iris_check reads them.
          const source = ctx.threadId ? await readCardFile(ctx.threadId, file) : await fs.readFile(file, "utf8");
          const r = await checks.checkSource(blockBody(source), ctx.threadId ?? null);
          return { exitCode: r.ok ? 0 : 1, stdout: `${r.text}\n` };
        },
      }),
      pin: cliCommand({
        summary: "Pin a card beside this thread's conversation; the pin follows the file, so rewriting it updates the card",
        description: "Checked first: a card with errors isn't pinned. With --once the card's source is stored instead of the file's path. Pinning again with the same --id replaces the pin. At most 5 pins per thread.",
        positionals: [{ name: "file", description: "A file holding the card, e.g. $BB_THREAD_STORAGE/status.iris (with or without the ``` lines)", required: true }] as const,
        options: {
          title: { type: "string", description: "Shown above the pin; default the card's title" },
          id: { type: "string", description: "Stable id (lowercase, digits, dashes); default from the title" },
          once: { type: "boolean", description: "Pin the card as it is now instead of following the file" },
          "alert-when": { type: "string", description: 'Alert the person when this expression over the card\'s names turns true, e.g. build.state == "failed"' },
          "alert-message": { type: "string", description: "What the alert says; default the card's title" },
        },
        async run(input, ctx) {
          const threadId = ctx.threadId;
          if (!threadId) throw needsThread("pin acts on");
          const file = callerPath(input.positionals.file, ctx.cwd);
          let source: string | undefined;
          if (input.options.once) source = cardFromFile(await readCardFile(threadId, file));
          const when = input.options["alert-when"];
          const r = await pins.pinCard(threadId, { id: input.options.id, title: input.options.title, ...(source ? { source } : { file }), by: "agent", ...(when ? { alert: { when, message: input.options["alert-message"] } } : {}) });
          if (!r.ok) return { exitCode: 1, stdout: "", stderr: `${r.error}\n` };
          return { exitCode: 0, stdout: `${pinnedText(r, (await pins.readPins(threadId)).length)}\n` };
        },
      }),
      unpin: cliCommand({
        summary: "Unpin a card from beside this thread's conversation",
        positionals: [{ name: "id", description: "The pin's id, from `bb iris pins`" }] as const,
        options: { all: { type: "boolean", description: "Unpin every card in this thread" } },
        async run(input, ctx) {
          const threadId = ctx.threadId;
          if (!threadId) throw needsThread("unpin acts on");
          if (!input.positionals.id && !input.options.all) throw new PluginCliError("name the pin's id, or pass --all", { code: "invalid" });
          const r = await pins.unpinCards(threadId, input.positionals.id, input.options.all === true);
          return r.ok ? { exitCode: 0, stdout: `Unpinned ${r.removed.join(", ")}.\n` } : { exitCode: 1, stdout: "", stderr: `No pin "${input.positionals.id}" here.\n${pinList(await pins.readPins(threadId))}\n` };
        },
      }),
      cards: cliCommand({
        summary: "List this thread's Iris cards with what the person set in each",
        options: { json: { type: "boolean", description: "Print the cards as JSON" } },
        async run(input, ctx) {
          const threadId = ctx.threadId;
          if (!threadId) throw needsThread("cards reads");
          const list = await cards.threadCards(threadId);
          return { exitCode: 0, stdout: `${input.options.json ? JSON.stringify(list, null, 2) : cardList(list)}\n` };
        },
      }),
      set: cliCommand({
        summary: "Set inputs in one of this thread's cards; an open card redraws with them",
        description: "Name the card by its # from `bb iris cards`, then name=value pairs (values parse as JSON when they can: 20, true, [\"a\"]; quote text that looks like a number: name='\"123\"'). Each must be a <state> the card declares and keep its type. Checked first: values that make the card error aren't set.",
        positionals: [
          { name: "card", description: "The card's id (message#index) or number, from `bb iris cards`", required: true },
          { name: "values", description: "name=value pairs, e.g. seats=20 plan=Pro", variadic: true },
        ] as const,
        options: { json: { type: "string", description: 'The values as one JSON object, e.g. {"seats": 20}' } },
        async run(input, ctx) {
          const threadId = ctx.threadId;
          if (!threadId) throw needsThread("set acts on");
          const raw = input.positionals.card.replace(/^#/, "");
          const which = /^\d+$/.test(raw) ? Number(raw) : raw;
          if (which === 0 || (typeof which === "string" && !raw.includes("#"))) throw new PluginCliError(`"${input.positionals.card}" isn't a card number or id`, { code: "invalid", hint: "`bb iris cards` lists them" });
          const values = parseAssignments(input.positionals.values ?? [], input.options.json);
          const r = await cards.setCardInputs(threadId, which, values);
          return r.ok ? { exitCode: 0, stdout: `${setText(r)}\n` } : { exitCode: 1, stdout: "", stderr: `${r.error}\n` };
        },
      }),
      pins: cliCommand({
        summary: "List the cards pinned beside this thread's conversation",
        options: { json: { type: "boolean", description: "Print the pins as JSON" } },
        async run(input, ctx) {
          const threadId = ctx.threadId;
          if (!threadId) throw needsThread("pins reads");
          const list = await pins.readPins(threadId);
          return { exitCode: 0, stdout: `${input.options.json ? JSON.stringify(list, null, 2) : pinList(list)}\n` };
        },
      }),
      "feed check": cliCommand({
        summary: "Check a plugin's Iris data feed the way a card reads it: it answers, its type, size and time, and the fields a card can use",
        description: "The feed is <plugin>/<name>, as in load(\"plugin:<plugin>/<name>\"); a ?key=value query passes through. From a thread's shell the thread is passed along as a card passes it. Exit 1 when a card couldn't read it.",
        positionals: [{ name: "feed", description: "plugin/name, e.g. iris/example", required: true }] as const,
        options: { json: { type: "boolean", description: "Print the report as JSON" } },
        async run(input, ctx) {
          let base: string | null = null;
          try {
            base = bb.server.loopbackBaseUrl;
          } catch {
            base = null;
          }
          if (!base) throw new PluginCliError("bb's own address isn't available to Iris here", { code: "unavailable" });
          const r = await checkFeed(input.positionals.feed, ctx.threadId ?? null, base);
          return { exitCode: r.ok ? 0 : 1, stdout: `${input.options.json ? JSON.stringify(r, null, 2) : r.lines.join("\n")}\n` };
        },
      }),
      try: cliCommand({
        summary: "Try a prompt in a subthread whose agent knows Iris",
        description: "The subthread belongs to this thread. Open it in bb to see the cards; `bb thread wait <id>` waits for the reply.",
        options: {
          model: { type: "string", description: "Model ID; omitted, the project's default" },
          provider: { type: "string", description: "Provider ID; omitted, the project's remembered provider" },
          title: { type: "string", description: "Subthread title" },
        },
        positionals: [{ name: "prompt", description: "The message to send", required: true }] as const,
        async run(input, ctx) {
          const parentId = ctx.threadId;
          if (!parentId) throw new PluginCliError("try runs inside a thread", { code: "thread_required", hint: "Run it from an agent's shell in bb, where BB_THREAD_ID is set" });
          const parent = await bb.sdk.threads.get({ threadId: parentId });
          const thread = await bb.sdk.threads.spawn({
            projectId: parent.projectId,
            environment: parent.environmentId === null ? { type: "project-default" } : { type: "reuse", environmentId: parent.environmentId },
            parentThreadId: parentId,
            lifecycleOwnerThreadId: parentId,
            prompt: input.positionals.prompt,
            title: input.options.title ?? `Iris: ${input.positionals.prompt.slice(0, 60)}`,
            providerId: input.options.provider,
            model: input.options.model,
            // No audience flag: other UI plugins that key on it stay out of the trial.
            pluginMetadata: { iris: "trial" },
          });
          return { exitCode: 0, stdout: `${thread.id}\n` };
        },
      }),
      components: cliCommand({
        summary: "List every Iris component with its one-line summary",
        async run() {
          return { exitCode: 0, stdout: `${CATALOG.map((c) => `${c.name.padEnd(16)} ${c.group.padEnd(10)} ${c.summary}`).join("\n")}\n` };
        },
      }),
      docs: cliCommand({
        summary: "Print every prop and an example for the named components",
        positionals: [{ name: "names", description: "Component names", required: true, variadic: true }] as const,
        async run({ positionals }) {
          return { exitCode: 0, stdout: `${docsFor(positionals.names)}\n` };
        },
      }),
    },
  });
}
