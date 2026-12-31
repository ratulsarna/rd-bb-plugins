// Modified for Ratul's Iris fork. See NOTICE.
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";

export const DOCUMENT_OPENER = "iris-document";

export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

type FileSource = Pick<PluginFileOpenerProps["source"], "kind" | "threadId" | "environmentId" | "experimental_hostId">;

export function fileCardTarget(path: string, source: FileSource, threadEnvironment: string | null) {
  const { kind, threadId, environmentId } = source;
  if (!threadId || !path.toLowerCase().endsWith(".iris") || kind === "host" || source.experimental_hostId) return null;
  if (kind === "workspace" && (!environmentId || environmentId !== threadEnvironment)) return null;
  const file = kind === "thread-storage" ? `$BB_THREAD_STORAGE/${path.replace(/^\/+/, "")}` : path;
  const scope = kind === "thread-storage" ? "storage" : environmentId;
  return { file, threadId, stateKey: `file-view:${threadId}:${scope}#${shortHash(file)}` };
}
