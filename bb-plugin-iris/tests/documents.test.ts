import { describe, expect, it } from "vitest";
import { documentAssets, previewDocument } from "../server/documents";
import { documents, MAX_DOCUMENT_BYTES, type DocumentRequest } from "../shared/documents";
import { fakeBb } from "./server-fake";

const request: DocumentRequest = { threadId: "thr_1", source: "workspace", file: "reports/team cost.HTML", embedAssets: false };
const html = '<img src="logo.png"><script src="../chart.js"></script>';
const text = (content: string) => ({ content, contentEncoding: "utf8", sizeBytes: Buffer.byteLength(content) });

function setup() {
  const fake = fakeBb();
  const environment = { id: "env_alpha", path: "C:\\work", hostId: "host_win" };
  fake.threads.set("thr_1", { id: "thr_1", projectId: "p", environment, storage: "/local/store" });
  fake.override("environments.get", () => environment);
  fake.override("files.read", ({ path }: { path: string }) => {
    if (path.endsWith(".png")) return { ...text("bG9nbw=="), contentEncoding: "base64", mimeType: "image/png" };
    if (path.endsWith(".js")) return text("draw()");
    return text(html);
  });
  const reads = () => fake.calls.filter((c) => c.method === "files.read").map((c) => c.args);
  return { ...fake, sdk: fake.bb.sdk, reads };
}

describe("document previews", () => {
  it("reads the page on the workspace host and leaves local references for BB when embedding is off", async () => {
    const { sdk, reads } = setup();
    expect(await previewDocument(sdk, request)).toMatchObject({
      kind: "html", content: html, url: "/api/v1/environments/env_alpha/files/reports/team%20cost.HTML",
      target: { kind: "workspace", environmentId: "env_alpha", path: "reports/team cost.HTML" },
    });
    expect(reads()).toEqual([expect.objectContaining({ hostId: "host_win", rootPath: "C:\\work", path: "C:\\work\\reports\\team cost.HTML" })]);
  });

  it("embeds media and scripts on the thread storage host without loading a workspace", async () => {
    const { sdk, reads, calls } = setup();
    const result = await previewDocument(sdk, { ...request, source: "thread-storage", embedAssets: true });
    if (result.kind !== "html") throw new Error(result.kind);
    expect(result.url).toBe("/api/v1/threads/thr_1/thread-storage/files/reports/team%20cost.HTML");
    expect(result.content).toContain("data:image/png;base64,bG9nbw==");
    expect(result.content).toContain("data:text/javascript;base64,ZHJhdygp");
    expect(reads()).toHaveLength(3);
    for (const read of reads()) expect(read).toMatchObject({ rootPath: "/local/store", hostId: "host_local" });
    expect(calls.some((c) => c.method === "threads.get")).toBe(false);
  });

  it("refreshes the sidebar page with assets from the selected environment", async () => {
    const { sdk, reads } = setup();
    const target = { kind: "workspace" as const, environmentId: "env_alpha", path: "pages/demo.html" };
    const { content } = await documentAssets(sdk, target, '<img src="logo.png">');
    expect(content).toContain("data:image/png");
    expect(reads()).toEqual([expect.objectContaining({ hostId: "host_win", path: "C:\\work\\pages\\logo.png" })]);
  });

  it("gives BB's Markdown renderer the original document root and source", async () => {
    const { sdk, override } = setup();
    override("files.read", () => text("![Team](logo.png)"));
    expect(await previewDocument(sdk, { ...request, file: "repo\\guide.markdown", source: "thread-storage" })).toEqual({
      kind: "markdown", target: { kind: "thread-storage", threadId: "thr_1", path: "repo/guide.markdown" },
      content: "![Team](logo.png)", rootPath: "/local/store",
    });
  });

  it("rejects unsupported file sources and extra fields at the RPC boundary", () => {
    for (const change of [{ source: "host" }, { threadId: "" }, { rootPath: "/foo" }, { embedAssets: "false" }]) {
      expect(documents.document_preview.input.safeParse({ ...request, ...change }).success).toBe(false);
    }
  });

  it.each(["", "/a.md", "C:\\foo.html", "\\\\server\\folder\\file.html", "test.txt", "../notes.md", "nested/../notes.md", "x\\..\\file.md"])("rejects %j before reading", async (file) => {
    const { sdk, calls } = setup();
    await expect(previewDocument(sdk, { ...request, file })).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("distinguishes missing files from an unavailable host, rejects non-text and large pages", async () => {
    const { sdk, override } = setup();
    override("files.read", () => { throw Object.assign(new Error("missing"), { status: 404 }); });
    expect(await previewDocument(sdk, request)).toEqual({ kind: "not-found" });
    override("files.read", () => { throw new Error("offline"); });
    await expect(previewDocument(sdk, request)).rejects.toThrow("offline");
    override("files.read", () => ({ ...text("abcd"), contentEncoding: "base64" }));
    await expect(previewDocument(sdk, request)).rejects.toThrow(/UTF-8/);
    override("files.read", () => ({ ...text("large"), sizeBytes: MAX_DOCUMENT_BYTES + 1 }));
    await expect(previewDocument(sdk, request)).rejects.toThrow(/5 MiB/);
  });
});
