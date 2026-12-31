import { isDeepStrictEqual } from "node:util";
import type { BbPluginApi, PluginThreadEventPayloads } from "@get-bb/plugin-sdk";
import { isBotThread, selectedAssistantsProjectId } from "./assistant-identity";

const pluginId = "provider-codex";
const key = "managed-codex-reports";
type Thread = PluginThreadEventPayloads["thread.created"]["thread"];

type Candidate = Pick<Thread,
  "projectId" | "parentThreadId" | "originPluginId" | "archivedAt" | "providerId" | "visibility"
>;

function eligible(thread: Candidate, projectId: string) {
  return thread.providerId === "codex" && thread.visibility === "visible" &&
    thread.originPluginId !== "side-chat" && isBotThread(thread, projectId);
}

async function fleet(bb: BbPluginApi, projectId: string) {
  const ids = new Set<string>();
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const rows = await bb.sdk.threads.list({ projectId, hasParent: false, archived: false, limit, offset });
    for (const thread of rows) if (eligible(thread, projectId)) ids.add(thread.id);
    if (rows.length < limit) return ids;
  }
}

// Keep manual opt-ins outside the fleet. On a failed write, retain the last
// successful membership so a retry can still remove retired chats.
async function apply(bb: BbPluginApi, ids: Set<string>) {
  const previous = new Set(await bb.storage.kv.get<string[]>(key));
  if (!ids.size && !previous.size) return;
  const { values } = await bb.sdk.plugins.getSettings({ pluginId });
  if (typeof values.childReportThreads !== "string") throw new Error("Codex child reports unavailable");
  const current = new Set(values.childReportThreads.split(/[,\s]+/).filter(Boolean));
  const next = new Set(current);
  for (const id of previous) next.delete(id);
  for (const id of ids) next.add(id);
  if (!isDeepStrictEqual(current, next)) {
    await bb.sdk.plugins.updateSettings({
      pluginId, values: { childReportThreads: [...next].join(",") },
    });
  }
  if (!isDeepStrictEqual(previous, ids)) await bb.storage.kv.set(key, [...ids]);
}

export function registerCodexReports(bb: BbPluginApi, enabled: () => Promise<boolean>) {
  let projectId: string | null = null;
  let managed = new Set<string>();
  let wake = () => {};
  const refresh = () => wake();
  const check = ({ thread }: { thread: Thread }) => {
    if (managed.has(thread.id) || (!thread.parentThreadId && (!projectId || projectId === thread.projectId)))
      refresh();
  };
  bb.events.on("thread.created", check);
  bb.events.on("thread.unarchived", check);
  bb.events.on("thread.archived", check);
  bb.events.on("thread.deleted", check);
  bb.events.on("thread.active", ({ thread }) => {
    if (projectId && eligible(thread, projectId) !== managed.has(thread.id)) refresh();
  });
  bb.background.service("codex-reports", {
    async start(signal) {
      signal.addEventListener("abort", refresh, { once: true });
      while (!signal.aborted) {
        // A switch can create, reveal and archive chats during one settings write.
        const next = new Promise<void>((resolve) => { wake = resolve; });
        projectId = await enabled() ? selectedAssistantsProjectId(await bb.sdk.projects.list()) : null;
        managed = projectId ? await fleet(bb, projectId) : new Set();
        if (signal.aborted) return;
        await apply(bb, managed);
        await next;
      }
    },
  });
  return refresh;
}
