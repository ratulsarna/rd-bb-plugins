// Modified for Ratul's Iris fork. See NOTICE.
// The agent tools and which threads get them. Each tool's parameters go to bb as small plain JSON
// Schema (what models read, so every byte counts in every session) and the tool validates its input
// with zod itself: bounds live in the zod schema, not repeated in the JSON one. bb never converts a
// zod schema from this plugin inside its own long-running process, where zod's shared global
// registry can outlive a broken plugin generation and fail reloads.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { ASK_DESCRIPTION, ASK_PARAMETERS, askLabels } from "../core/ask";
import { docsFor, docsSearch, exampleFamilies, examplesForGroups, fullInstructions, reportInstructions, type Stance } from "../core/prompt";
import { check, formatReport } from "../core/check";
import type { Cards } from "./cards";
import { cardList, setText } from "./cards";
import type { Checks } from "./checks";
import { pendingLoad } from "./checks";
import type { Pins } from "./pins";
import { pinList, pinnedText, statusText } from "./pins";
import { MAX_BASIS, MAX_ETA, MAX_NOTE, MAX_STEPS, MAX_STEP_LABEL, STATUS_PIN_ID } from "../core/thread-status";
import { reachFor, watchVisibility, type Rollout } from "./reach";

export type { Rollout } from "./reach";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
type ToolContext = { threadId?: string | null; signal?: AbortSignal };

const text = (t: string, isError = false): ToolResult => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });

/** A tool's input parsed by its zod schema, or the tool's own error naming each bad field. */
function validated<S extends z.ZodType>(schema: S, run: (input: z.infer<S>, ctx: ToolContext) => Promise<ToolResult>) {
  return async (input: unknown, ctx: ToolContext): Promise<ToolResult> => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return text(`Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`, true);
    return run(parsed.data, ctx);
  };
}

/** A JSON Schema object of the given properties, nothing else allowed. */
const object = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });
const str = (description: string) => ({ type: "string", description });

export const TOOL_NAMES = ["iris_check", "iris_ask", "iris_docs", "iris_examples", "iris_pin", "iris_status", "iris_unpin", "iris_pins", "iris_cards", "iris_card_set"];
/** What a visible worker thread gets: checking a card and reading a component's docs. */
export const REPORT_TOOL_NAMES = ["iris_check", "iris_docs"];

const CHECK_PARAMS = z.object({ source: z.string().min(1).max(200_000) });
const DOCS_PARAMS = z
  .object({ components: z.array(z.string().min(1).max(40)).min(1).max(10).optional(), query: z.string().trim().min(1).max(200).optional() })
  .refine((v) => v.components || v.query, { message: "Pass components (names) or query (keywords)" });
const EXAMPLES_PARAMS = z.object({ families: z.array(z.string().min(1).max(40)).min(1).max(6) });
export const ASK_PARAMS = z
  .object({
    title: z.string().min(1).max(120),
    source: z.string().max(100_000).optional(),
    html: z.string().max(400_000).optional(),
    react: z.string().max(200_000).optional(),
    timeoutMinutes: z.number().int().min(1).max(10_080).optional(),
  })
  .refine((v) => [v.source, v.html, v.react].filter(Boolean).length === 1, { message: "Pass exactly one of source, react or html" });
const PIN_PARAMS = z
  .object({
    source: z.string().min(1).max(100_000).optional(),
    file: z.string().min(1).max(2000).optional(),
    title: z.string().min(1).max(120).optional(),
    id: z.string().min(1).max(40).optional(),
    alert_when: z.string().min(1).max(500).optional(),
    alert_message: z.string().min(1).max(200).optional(),
  })
  .strict();
const STEP = z.union([z.string().min(1).max(MAX_STEP_LABEL * 2), z.object({ label: z.string().min(1).max(MAX_STEP_LABEL * 2), state: z.string().max(20).optional() }).strict()]);
export const STATUS_PARAMS = z
  .object({
    steps: z.array(STEP).max(MAX_STEPS).optional(),
    current: z.union([z.number().int().min(1).max(MAX_STEPS), z.string().min(1).max(MAX_STEP_LABEL * 2)]).optional(),
    done: z.boolean().optional(),
    eta: z.string().max(MAX_ETA * 2).optional(),
    basis: z.string().max(MAX_BASIS * 2).optional(),
    note: z.string().max(MAX_NOTE * 2).optional(),
    clear: z.boolean().optional(),
  })
  .strict();
const UNPIN_PARAMS = z.object({ id: z.string().min(1).max(40).optional(), all: z.boolean().optional() }).strict();
const SET_PARAMS = z.object({ card: z.union([z.number().int().min(1), z.string().min(1).max(200)]), values: z.record(z.string(), z.unknown()) }).strict();

function summarize(value: unknown): string {
  try {
    const t = JSON.stringify(value);
    return t.length > 400 ? `${t.slice(0, 397)}...` : t;
  } catch {
    return "";
  }
}

export function registerTools(bb: BbPluginApi, deps: { stance: Stance; rollout: () => Rollout; checks: Checks; pins: Pins; cards: Cards }) {
  const { checks, pins, cards } = deps;
  const families = exampleFamilies();
  const inThread = (ctx: ToolContext): ctx is ToolContext & { threadId: string } => Boolean(ctx.threadId);
  const noThread = (name: string) => text(`${name} works only inside a thread`, true);

  bb.agents.registerTool({
    name: "iris_check",
    description: "Checks an ```iris block (syntax, props, load() files, input bounds) and outlines it; compiles ```iris-react.",
    parameters: object({ source: str("Block without ``` lines") }, ["source"]),
    presentation: { label: { pending: "Checking Iris card", completed: "Checked Iris card" }, suppress: true },
    execute: validated(CHECK_PARAMS, async ({ source }, ctx) => {
      const r = await checks.checkSource(source, ctx.threadId ?? null);
      return text(r.text, !r.ok);
    }),
  });

  bb.agents.registerTool({
    name: "iris_docs",
    description: 'Props and example for named Iris components ("React": iris-react kit, "bb": bb: data), or those a query finds.',
    parameters: object({ components: { type: "array", items: { type: "string" }, description: 'e.g. ["Chart", "Table"]' }, query: str('e.g. "map"') }),
    presentation: { label: { pending: "Reading Iris docs", completed: "Read Iris docs" }, suppress: true },
    execute: validated(DOCS_PARAMS, async ({ components, query }) => text([components ? docsFor(components) : "", query ? docsSearch(query) : ""].filter(Boolean).join("\n\n"))),
  });

  bb.agents.registerTool({
    name: "iris_examples",
    description: 'Examples for component families (index headings); "Recipes" for combined patterns.',
    parameters: object({ families: { type: "array", items: { type: "string" }, description: 'e.g. ["Planning", "Charts"]' } }, ["families"]),
    presentation: { label: { pending: "Reading Iris examples", completed: "Read Iris examples" }, suppress: true },
    execute: validated(EXAMPLES_PARAMS, async ({ families: asked }) => {
      // Families match without regard to case; an unknown one is named back with the list.
      const known = asked.map((f) => families.find((x) => x.toLowerCase() === f.trim().toLowerCase())).filter((f): f is string => Boolean(f));
      if (!known.length) return text(`Name one or more families: ${families.join(", ")}`, true);
      const unknown = asked.filter((f) => !families.some((x) => x.toLowerCase() === f.trim().toLowerCase()));
      return text(`${examplesForGroups([...new Set(known)])}${unknown.length ? `\n\nNot a family: ${unknown.join(", ")}. Families: ${families.join(", ")}` : ""}`);
    }),
  });

  bb.agents.registerTool({
    name: "iris_ask",
    description: ASK_DESCRIPTION,
    parameters: ASK_PARAMETERS,
    presentation: { label: { pending: "Waiting for your answer", completed: "Answered" } },
    execute: validated(ASK_PARAMS, async ({ title, source, html, react, timeoutMinutes }, ctx) => {
      if (source) {
        // A picker may load() a file or feed: those stay pending here, as in a pin's check, so only
        // the picker's own markup can refuse it.
        const report = check(source, { load: pendingLoad });
        if (!report.ok) return text(`The picker has errors; fix them and ask again.\n${formatReport(report)}`, true);
      }
      if (react) {
        const r = await checks.checkReact(react);
        if (!r.ok) return text(`The picker app has errors; fix them and ask again.\n${r.text}`, true);
      }
      if (!ctx.threadId) return noThread("iris_ask");
      const result = await bb.ui.requestInput(
        {
          threadId: ctx.threadId,
          rendererId: "iris-ask",
          title,
          payload: source ? { title, source } : react ? { title, react } : { title, html: html ?? "" },
          timeoutMs: (timeoutMinutes ?? 60) * 60_000,
          presentation: { label: askLabels(title) },
          describeSubmission: (value) => ({ title: askLabels(title).completed, detail: summarize(value) }),
        },
        { signal: ctx.signal },
      );
      return text(JSON.stringify(result));
    }),
  });

  // ---------- pin tools: the thread's own pins only ----------

  bb.agents.registerTool({
    name: "iris_pin",
    description: "Pins a live Iris card beside this thread's chat (max 5). Pass source, or file (re-read every 3 s). Checked first; same id replaces.",
    parameters: object({
      source: str("Iris markup"),
      file: str("Path, e.g. $BB_THREAD_STORAGE/status.iris"),
      title: { type: "string" },
      id: str("a-z, 0-9, dashes"),
      alert_when: str('Iris expr, e.g. build.state == "failed"'),
      alert_message: { type: "string" },
    }),
    presentation: { label: { pending: "Pinning a card", completed: "Pinned a card" } },
    execute: validated(PIN_PARAMS, async (input, ctx) => {
      if (!inThread(ctx)) return noThread("iris_pin");
      const { alert_when, alert_message, ...rest } = input;
      const r = await pins.pinCard(ctx.threadId, { ...rest, by: "agent", ...(alert_when ? { alert: { when: alert_when, message: alert_message } } : {}) });
      if (!r.ok) return text(r.error, true);
      return text(pinnedText(r, (await pins.readPins(ctx.threadId)).length));
    }),
  });

  bb.agents.registerTool({
    name: "iris_status",
    description: "Pins or updates this thread's live status card (steps, ETA, note); bb's part refreshes itself. Omitted fields keep their value.",
    parameters: object({
      steps: { type: "array", description: "Names or {label, state}" },
      current: { type: ["integer", "string"], description: "1-based or name" },
      done: { type: "boolean" },
      eta: { type: "string" },
      basis: str("What the ETA rests on"),
      note: { type: "string" },
      clear: { type: "boolean" },
    }),
    presentation: { label: { pending: "Updating the status card", completed: "Updated the status card" } },
    execute: validated(STATUS_PARAMS, async ({ clear, ...input }, ctx) => {
      if (!inThread(ctx)) return noThread("iris_status");
      if (clear) {
        return text((await pins.clearStatus(ctx.threadId)) ? "Unpinned the status card." : "No status card is pinned here.");
      }
      const r = await pins.setStatus(ctx.threadId, input);
      if (!r.ok) return text(r.error, true);
      return text(statusText(r, r.part ?? { steps: [], at: 0 }, (await pins.readPins(ctx.threadId)).length));
    }),
  });

  bb.agents.registerTool({
    name: "iris_unpin",
    description: "Unpins a card by id, or all with all: true.",
    parameters: object({ id: { type: "string" }, all: { type: "boolean" } }),
    presentation: { label: { pending: "Unpinning", completed: "Unpinned" } },
    execute: validated(UNPIN_PARAMS, async ({ id, all }, ctx) => {
      if (!inThread(ctx)) return noThread("iris_unpin");
      if (!id && !all) return text("Name the pin's id, or pass all: true", true);
      const r = await pins.unpinCards(ctx.threadId, id, all === true);
      return r.ok ? text(`Unpinned ${r.removed.join(", ")}.`) : text(`No pin "${id}" here.\n${pinList(await pins.readPins(ctx.threadId))}`, true);
    }),
  });

  bb.agents.registerTool({
    name: "iris_pins",
    description: "Lists this thread's pinned cards with ids.",
    parameters: object({}),
    presentation: { label: { pending: "Reading pins", completed: "Read pins" }, suppress: true },
    async execute(_input: unknown, ctx: ToolContext) {
      if (!inThread(ctx)) return noThread("iris_pins");
      return text(pinList(await pins.readPins(ctx.threadId)));
    },
  });

  bb.agents.registerTool({
    name: "iris_cards",
    description: "Lists this thread's Iris cards and what the person set in each.",
    parameters: object({}),
    presentation: { label: { pending: "Reading cards", completed: "Read cards" }, suppress: true },
    async execute(_input: unknown, ctx: ToolContext) {
      if (!inThread(ctx)) return noThread("iris_cards");
      return text(cardList(await cards.threadCards(ctx.threadId)));
    },
  });

  bb.agents.registerTool({
    name: "iris_card_set",
    description: "Sets <state> inputs in a card in this thread (same types). Checked first; an open card redraws.",
    parameters: object({ card: { type: ["string", "integer"], description: "Id from iris_cards" }, values: { type: "object", description: 'e.g. {"seats": 20}' } }, ["card", "values"]),
    presentation: { label: { pending: "Setting a card's inputs", completed: "Set a card's inputs" } },
    execute: validated(SET_PARAMS, async ({ card, values }, ctx) => {
      if (!inThread(ctx)) return noThread("iris_card_set");
      const r = await cards.setCardInputs(ctx.threadId, card, values);
      return r.ok ? text(setText(r)) : text(r.error, true);
    }),
  });

  // ---------- which threads learn Iris ----------
  // Threads a person reads learn Iris at a size that fits them: a top-level thread all of it, a
  // visible child (a worker whose proof the person opens) the short report set, and hidden threads
  // nothing (server/reach.ts has the whole rule). Every instruction rides on this resolution, none
  // on a tool, so a thread pays only for its own set; nothing is kept per thread.
  const visibility = watchVisibility(bb);
  const full = fullInstructions(deps.stance);
  const reports = reportInstructions();
  bb.agents.configure((context) => {
    try {
      const reach = reachFor(context, deps.rollout(), () => visibility.visibilityOf(context.thread.id, context.thread.parentThreadId));
      if (reach === "full") return { tools: TOOL_NAMES, skills: ["iris-preview"], instructions: full };
      if (reach === "reports") return { tools: REPORT_TOOL_NAMES, skills: ["iris-preview"], instructions: reports };
    } catch (e) {
      bb.log.warn(`iris configure: ${e instanceof Error ? e.message : String(e)}`);
    }
    return { tools: [], skills: [] };
  });
}
