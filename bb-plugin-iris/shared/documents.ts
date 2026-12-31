import { z } from "zod";

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const id = z.string().trim().min(1).max(128);
const path = z.string().trim().min(1).max(2000);
const target = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("workspace"), environmentId: id, path }),
  z.strictObject({ kind: z.literal("thread-storage"), threadId: id, path }),
]);

export const documents = {
  document_preview: {
    input: z.strictObject({ threadId: id, source: z.enum(["workspace", "thread-storage"]), file: path, embedAssets: z.boolean() }),
    output: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("not-found") }),
      z.strictObject({ kind: z.literal("html"), target, content: z.string(), url: z.string(), hash: z.string() }),
      z.strictObject({ kind: z.literal("markdown"), target, content: z.string(), rootPath: z.string() }),
    ]),
  },
  document_assets: {
    input: z.strictObject({ target, content: z.string().max(MAX_DOCUMENT_BYTES) }),
    output: z.object({ content: z.string() }),
  },
};

export type DocumentTarget = z.infer<typeof target>;
export type DocumentRequest = z.infer<typeof documents.document_preview.input>;
export type DocumentResult = z.infer<typeof documents.document_preview.output>;
