import { expect, it, vi } from "vitest";
import { world } from "../memory/world";
import plugin from "../server";

it("keeps only live Codex bots enrolled across a mid-write switch and preserves manual opt-ins on rollback", async () => {
  const w = world();
  const { sdk, behavior } = w.harness;
  const old = w.thread("old", { providerId: "codex" });
  const codex = { providerId: "codex" };
  w.thread("card", { ...codex, originPluginId: "pipeline" });
  w.thread("side", { ...codex, originPluginId: "side-chat" });
  w.thread("helper", { ...codex, parentThreadId: "old" });
  w.thread("different", { ...codex, projectId: "elsewhere" });
  const next = w.thread("next", { ...codex, visibility: "hidden" });
  let value = "external";
  const writes: string[] = [];
  sdk.stub("projects.list", async () => [{ id: "fleet", name: "Assistants" }]);
  sdk.stub("plugins.getSettings", async () => ({ values: { childReportThreads: value } }));
  sdk.stub("plugins.updateSettings", async ({ pluginId, values }: { pluginId: string; values: Record<string, unknown> }) => {
    expect(pluginId).toBe("provider-codex");
    expect(Object.keys(values)).toEqual(["childReportThreads"]);
    if (!writes.length) {
      next.visibility = "visible";
      old.archivedAt = Date.now();
      await behavior.emitThreadEvent("thread.archived", { thread: old });
    }
    value = String(values.childReportThreads);
    writes.push(value);
    return { values };
  });
  try {
    plugin(w.bb);
    await behavior.setSettings({ temporaryCodexReports: true });
    const service = behavior.runService("codex-reports");
    await vi.waitFor(() => expect(writes).toEqual(["external,old", "external,next"]));
    const switched = w.thread("thr_main", codex);
    await behavior.emitThreadEvent("thread.active", { thread: switched });
    await vi.waitFor(() => expect(new Set(value.split(","))).toEqual(new Set(["external", "next", "thr_main"])));
    await behavior.setSettings({ temporaryCodexReports: false });
    await vi.waitFor(() => expect(value).toBe("external"));
    service.controller.abort();
    await service.done;
  } finally {
    await w.dispose();
  }
});
