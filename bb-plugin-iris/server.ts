// Iris backend, the plugin's entry point: settings, then the parts in server/ wired together.
// files.ts reads what load(), Snippet and the players ask for; state.ts keeps cards' saved state;
// checks.ts checks a card as the person will meet it; pins.ts and cards.ts are the thread's pinned
// and posted cards; tools.ts the agent tools and instructions; cli.ts `bb iris`; chunks.ts serves
// the frontend's on-demand chunks.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { CATALOG } from "./core/catalog";
import type { Stance } from "./core/prompt";
import { cardsContract, pinsContract } from "./shared/pins-rpc";
import { createProjectSource } from "./project-source";
import { createBbSource } from "./bb-source";
import { WEB_MIGRATIONS, createWebSource } from "./web-source";
import { createFiles } from "./server/files";
import { createState } from "./server/state";
import { createChecks } from "./server/checks";
import { createPins } from "./server/pins";
import { createCards } from "./server/cards";
import { serveChunks } from "./server/chunks";
import { createPreview } from "./server/preview";
import { registerRpc } from "./server/rpc";
import { registerTools, type Rollout } from "./server/tools";
import { workersOf } from "./server/reach";
import { cliSpec } from "./server/cli";
import { createStrip } from "./server/strip";
import { keepBbPreviewDefault } from "./server/openers";

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    stance: {
      type: "select",
      label: "How often agents draw",
      description: "Eager: agents show anything that can be shown. Balanced: UI only where it reads better than prose. Applies after a plugin reload.",
      options: ["eager", "balanced"],
      experimental_optionLabels: { eager: "Eager", balanced: "Balanced" },
      default: "eager",
    },
    rollout: {
      type: "select",
      label: "Where agents learn Iris",
      description: "Everywhere: every top-level thread, whoever started it (a person, a side chat or a plugin). Trial: only threads started with `bb iris try`, for testing next to another UI plugin.",
      options: ["everywhere", "trial"],
      experimental_optionLabels: { everywhere: "Everywhere", trial: "Trial threads only" },
      default: "everywhere",
    },
    workers: {
      type: "select",
      label: "What threads that agents spawn learn",
      description: "For child threads you can see (hidden threads learn nothing unless their Iris metadata asks for it). Reports: a short set, about 700 tokens, for showing checks, screenshots, tests and numbers as cards. Full: all of Iris, about 3,100 tokens. Off: nothing.",
      options: ["reports", "full", "off"],
      experimental_optionLabels: { reports: "Reports", full: "Full", off: "Off" },
      default: "reports",
    },
    skipPlugins: {
      type: "string",
      label: "Plugins whose threads skip Iris",
      description: "Plugin ids, comma-separated, whose threads don't learn Iris (helper threads no person reads). Empty: every plugin's threads may learn it.",
      default: "",
    },
    statusRow: {
      type: "boolean",
      label: "Status line under the thread header",
      description: "On: a thread whose agent set a status card (iris_status) shows it in one line under the thread's header: state, current step, ETA, what waits on you and the age. Off: the card shows only with the pinned cards.",
      default: false,
    },
    webLookups: {
      type: "boolean",
      label: "Web lookups",
      description: "Maps, place search and photos, fetched by Iris's server from OpenStreetMap, Photon and Wikimedia Commons and cached here. Off: Iris makes no web requests, maps show only their list of places and photos stay hidden.",
      default: true,
    },
    mediaStrip: {
      type: "boolean",
      label: "Show linked screenshots",
      description: "A row of thumbnails above an agent's reply for the images and videos it links. A click opens them full size; before and after pairs open side by side. Off: links stay plain links.",
      default: false,
    },
  });
  const initial = await settings.get();
  const stance = (initial.stance === "balanced" ? "balanced" : "eager") as Stance;
  // Who learns Iris is read at every thread start, so a change applies to the next thread without a reload.
  const rolloutOf = (v: { workers?: unknown; rollout?: unknown; skipPlugins?: unknown }): Rollout => ({
    workers: workersOf(v.workers),
    trialOnly: v.rollout === "trial",
    skipPlugins: new Set(String(v.skipPlugins ?? "").split(",").map((s) => s.trim()).filter(Boolean)),
  });
  let rollout = rolloutOf(initial);
  let webLookups = initial.webLookups !== false;
  let mediaStrip = initial.mediaStrip === true;
  settings.onChange((next) => {
    webLookups = next.webLookups !== false;
    mediaStrip = next.mediaStrip === true;
    rollout = rolloutOf(next);
  });

  const files = createFiles(bb);
  const state = createState(bb.storage.kv);
  serveChunks(bb);

  const project = createProjectSource(bb);
  const bbData = createBbSource(bb, project);
  const db = bb.storage.database();
  bb.storage.migrate(db, WEB_MIGRATIONS);
  const web = createWebSource({ db, enabled: () => webLookups });

  const strip = createStrip({ bb, files, enabled: () => mediaStrip });
  registerRpc(bb, { files, state, project, bbData, web, webLookups: () => webLookups, strip, preview: createPreview({ bb, files }) });
  // Iris's file viewers are offered under "Open with"; bb's own preview stays each file's default.
  void keepBbPreviewDefault(bb).catch((cause) => bb.log.warn(`Iris couldn't check the file opener picks: ${cause instanceof Error ? cause.message : String(cause)}`));

  const checks = createChecks({ bb, files, bbData });
  const pins = createPins({ bb, files, checks });
  const cards = createCards({ bb, checks });
  pins.startAlerts();

  bb.rpc.register(
    cardsContract,
    {
      "cards.list": async ({ threadId }) => ({ cards: await cards.threadCards(threadId) }),
      "cards.set": ({ threadId, card, values }) => cards.setCardInputs(threadId, card, values),
    },
    { experimental_discoverable: true, experimental_description: "Iris: the thread's cards, what the person set in them, and setting their inputs." },
  );

  bb.rpc.register(
    pinsContract,
    {
      "pins.list": async ({ threadId }) => ({ pins: await pins.readPins(threadId) }),
      "pins.set": ({ threadId, id, title, source, file, by, alert }) => pins.pinCard(threadId, { id, title, source, file, by: by ?? "agent", alert }),
      "pins.ack": ({ threadId, id }) => pins.ackAlerts(threadId, id),
      "pins.all": async () => ({ threads: await pins.allPins() }),
      "pins.remove": ({ threadId, id, all }) => pins.unpinCards(threadId, id, all === true),
    },
    { experimental_discoverable: true, experimental_description: "Iris: the live cards pinned beside a thread's conversation." },
  );

  // A dev copy installed under another id (bb-plugin-iris-dev-*) gets its own gallery and fence
  // language but never registers agent tools or instructions, so it can't collide with the live Iris.
  bb.cli.register(cliSpec(bb, { files, checks, pins, cards }));
  if (bb.pluginId !== "iris") {
    bb.log.info(`Iris dev instance ${bb.pluginId}: no agent tools or instructions`);
    return;
  }

  registerTools(bb, { stance, rollout: () => rollout, checks, pins, cards });
  bb.log.info(`Iris loaded: ${CATALOG.length} components, stance ${stance}`);
}
