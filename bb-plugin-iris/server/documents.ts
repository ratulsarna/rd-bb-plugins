import { createHash } from "node:crypto";
import path from "node:path";
import {
  experimental_isHostPathWithin as isHostPathWithin,
  experimental_normalizeHostPath as normalizeHostPath,
  experimental_resolveHostPath as resolveHostPath,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { MAX_DOCUMENT_BYTES, type DocumentRequest, type DocumentResult, type DocumentTarget } from "../shared/documents";
import { inlineLocalAssets, MAX_INLINED_ASSET_BYTES } from "./document-assets";
import type { Root } from "./files";

function relativeFile(input: string) {
  const file = input.trim().replaceAll("\\", "/");
  if (!file || file.includes("\0") || normalizeHostPath(file) !== null || file.startsWith("/") || file.split("/").includes("..") || /^[a-z]:/i.test(file)) {
    throw new Error("Use a relative path within the selected folder.");
  }
  const normalized = path.posix.normalize(file);
  if (!/\.(?:html?|md|markdown)$/i.test(normalized)) throw new Error("Choose an .html, .htm, .md or .markdown file.");
  return normalized;
}

function fileUrl(target: DocumentTarget) {
  const file = target.path.split("/").map(encodeURIComponent).join("/");
  return target.kind === "thread-storage"
    ? `/api/v1/threads/${encodeURIComponent(target.threadId)}/thread-storage/files/${file}`
    : `/api/v1/environments/${encodeURIComponent(target.environmentId)}/files/${file}`;
}

type Sdk = BbPluginApi["sdk"];

async function storageRoot(sdk: Sdk, threadId: string): Promise<Root> {
  const storage = await sdk.threads.storageLocation({ threadId });
  return { path: storage.storageRootPath, hostId: storage.hostId };
}

function workspaceRoot(environment?: { path: string | null; hostId: string | null } | null): Root {
  if (!environment?.path || !environment.hostId) throw new Error("This workspace needs a live folder to preview a document.");
  return { path: environment.path, hostId: environment.hostId };
}

async function read(sdk: Sdk, root: Root, file: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const rootPath = root.path;
  const absolute = resolveHostPath({ rootPath, path: file });
  if (!absolute || !isHostPathWithin({ rootPath, candidatePath: absolute })) throw new Error("The file is outside the selected folder.");
  const result = await sdk.files.read({ hostId: root.hostId, path: absolute, rootPath, signal });
  if (!("content" in result)) throw new Error("BB could not read the preview file.");
  return result;
}

function embed(sdk: Sdk, root: Root, file: string, html: string, signal?: AbortSignal) {
  return inlineLocalAssets(html, {
    file,
    read: async (asset) => {
      const result = await read(sdk, root, asset, signal);
      if (result.sizeBytes > MAX_INLINED_ASSET_BYTES) return null;
      return { bytes: Buffer.from(result.content, result.contentEncoding), mimeType: result.mimeType ?? null };
    },
  });
}

export async function documentAssets(sdk: Sdk, target: DocumentTarget, content: string, signal?: AbortSignal) {
  const file = relativeFile(target.path);
  if (!/\.html?$/i.test(file) || Buffer.byteLength(content) > MAX_DOCUMENT_BYTES) throw new Error("Choose an HTML page up to 5 MiB.");
  const root = target.kind === "thread-storage"
    ? await storageRoot(sdk, target.threadId)
    : workspaceRoot(await sdk.environments.get({ environmentId: target.environmentId, signal }));
  return { content: await embed(sdk, root, file, content, signal) };
}

export async function previewDocument(sdk: Sdk, request: DocumentRequest, signal?: AbortSignal): Promise<DocumentResult> {
  const { threadId, source, embedAssets } = request;
  const file = relativeFile(request.file);
  let root: Root;
  let target: DocumentTarget;
  if (source === "thread-storage") {
    root = await storageRoot(sdk, threadId);
    target = { kind: source, threadId, path: file };
  } else {
    const thread = await sdk.threads.get({ threadId, include: "environment" });
    const environment = "environment" in thread ? thread.environment : null;
    if (!environment?.id) throw new Error("This thread has no workspace.");
    root = workspaceRoot(environment);
    target = { kind: source, environmentId: environment.id, path: file };
  }

  let result;
  try {
    result = await read(sdk, root, file, signal);
  } catch (error) {
    if (error && typeof error === "object" && "status" in error && error.status === 404) return { kind: "not-found" };
    throw error;
  }
  if (result.sizeBytes > MAX_DOCUMENT_BYTES) throw new Error("The preview file exceeds 5 MiB.");
  if (result.contentEncoding !== "utf8") throw new Error("Choose a UTF-8 text document.");
  if (!/\.html?$/i.test(file)) return { kind: "markdown", target, content: result.content, rootPath: root.path };
  const content = embedAssets ? await embed(sdk, root, file, result.content, signal) : result.content;
  return { kind: "html", target, content, url: fileUrl(target), hash: createHash("sha256").update(content).digest("hex") };
}
