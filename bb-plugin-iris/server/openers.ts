// Iris registers as a file viewer under "Open with", never as the default. bb hands an extension
// nobody picked to the first plugin installed, so at load Iris writes bb's own preview as the pick
// for each of its keys that has no entry, once per key (core/file-view.ts keepBuiltinPicks). The
// person can still pick Iris in Settings, Files, File openers, and Iris never writes over a pick.
// bb gives a plugin's server no view of other plugins' openers, so a key another installed plugin
// wins by Automatic gets bb's preview too; the person picks that plugin back in Settings.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { VIEWER_EXTENSIONS, VIEWER_FILENAMES, keepBuiltinPicks } from "../core/file-view";

const DONE_KEY = "openers:builtin-picks";

type PickKey = "fileOpener.byExtension" | "fileOpener.byFilename";

export async function keepBbPreviewDefault(bb: BbPluginApi): Promise<void> {
  const kv = bb.storage.kv;
  const done = new Set<string>(((await kv.get<string[]>(DONE_KEY)) ?? []).filter((k) => typeof k === "string"));
  // Every key handled on an earlier load: nothing to read or write.
  if ([...VIEWER_EXTENSIONS.map((k) => `ext:${k}`), ...VIEWER_FILENAMES.map((k) => `name:${k}`)].every((k) => done.has(k))) return;
  const prefs = (await bb.sdk.system.uiPreferences.list()).preferences as Partial<Record<PickKey, { value: Record<string, string>; revision: number }>>;
  let changed = false;
  for (const [key, claims, prefix] of [
    ["fileOpener.byExtension", VIEWER_EXTENSIONS, "ext:"],
    ["fileOpener.byFilename", VIEWER_FILENAMES, "name:"],
  ] as const) {
    const entry = prefs[key];
    // A key bb doesn't list is unavailable on this bb: nothing to keep.
    if (!entry || typeof entry.revision !== "number") continue;
    const plan = keepBuiltinPicks(entry.value, claims, new Set([...done].filter((d) => d.startsWith(prefix)).map((d) => d.slice(prefix.length))));
    if (!plan.handled.length) continue;
    try {
      if (plan.added.length) await bb.sdk.system.uiPreferences.set({ key, value: plan.next, expectedRevision: entry.revision });
      for (const k of plan.handled) done.add(prefix + k);
      changed = true;
    } catch (cause) {
      // Someone changed the picks meanwhile: the next load tries again against the new revision.
      bb.log.warn(`Iris couldn't keep bb's preview as the default for ${plan.added.join(", ")}: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }
  if (changed) await kv.set(DONE_KEY, [...done]);
}
