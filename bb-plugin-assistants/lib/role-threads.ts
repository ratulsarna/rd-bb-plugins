import type { BbPluginApi, MessageDispatchHookContext } from "@get-bb/plugin-sdk";
import { ASSISTANTS_PROJECT_NAME } from "./assistant-identity";

export const ROLE_THREADS = "CREATE TABLE assistant_role_threads (thread_id TEXT PRIMARY KEY)";

const instructions = [
  "## Subagent models",
  "Before spawning a helper or reviewer, run `bb assistants models` for the latest choices. Use those choices unless the user specifies otherwise. If the lookup fails, resolve it before spawning.",
  "Use oracle for very hard problems, complex for high-stakes work, workhorse for everyday tasks and qa for testing or computer use. Use first and second for reviewers 1 and 2, shape and comment only when requested by the workflow.",
].join("\n\n");

export function registerRoleThreads(bb: BbPluginApi) {
  const db = bb.storage.database();
  const has = db.prepare("SELECT 1 FROM assistant_role_threads WHERE thread_id = ?");
  const add = db.prepare("INSERT OR IGNORE INTO assistant_role_threads VALUES (?)");
  const remove = db.prepare("DELETE FROM assistant_role_threads WHERE thread_id = ?");

  async function assistantRoot(thread: MessageDispatchHookContext["thread"], project?: MessageDispatchHookContext["project"]) {
    const signal = AbortSignal.timeout(5000);
    const seen = new Set<string>();
    for (;;) {
      if (thread.originPluginId === "pipeline") return null;
      if (!thread.parentThreadId) break;
      if (seen.has(thread.id)) throw new Error("Cyclic thread ancestry");
      seen.add(thread.id);
      const parent = { threadId: thread.parentThreadId, experimental_includeDeleted: true, signal };
      thread = await bb.sdk.threads.get(parent);
    }
    const home = project?.id === thread.projectId ? project : await bb.sdk.projects.get({ projectId: thread.projectId, signal });
    return home.name.toLowerCase() === ASSISTANTS_PROJECT_NAME ? thread : null;
  }

  bb.agents.contributeInstructions(({ threadId }) => has.get(threadId) ? instructions : null);
  bb.events.on("thread.deleted", ({ thread }) => { remove.run(thread.id); });
  return {
    async prepare({ thread, project }: MessageDispatchHookContext) {
      try {
        const owned = await assistantRoot(thread, project);
        if (owned) add.run(thread.id);
        else if (has.get(thread.id)) remove.run(thread.id);
      } catch (error) {
        bb.log.warn(`Could not resolve assistant for ${thread.id}: ${String(error)}`);
      }
    },
    async homeThread(threadId: string) {
      const root = await assistantRoot(await bb.sdk.threads.get({ threadId }));
      if (!root) throw new Error("Run in an assistant chat or pass --assistant <thread-id>");
      return root;
    },
  };
}
