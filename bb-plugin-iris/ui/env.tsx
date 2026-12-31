// Modified for Ratul's Iris fork. See NOTICE.
// What every Iris component can reach: the card's runtime, the theme palette,
// and a way to run actions (put text in the composer, send it, open a file).

import { createContext, useCallback, useContext, useMemo, useRef } from "react";
import { experimental_copyToClipboard, useBbNavigate, useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import { insertInThread } from "./composers";
import { toast } from "sonner";
import type { ActionValue } from "../core/evaluate";
import { IrisError } from "../core/evaluate";
import { LruMap } from "../core/lru";
import type { CardRuntime } from "../core/program";
import type { RpcContract } from "../shared/rpc";
import type { DrawnImage, ViewerImage } from "./image-viewer";
import type { Palette } from "./palette";

export type IrisMode = "fence" | "picker" | "gallery" | "panel";

export interface IrisEnv {
  runtime: CardRuntime;
  palette: Palette;
  mode: IrisMode;
  threadId: string | null;
  /** The whole block's source, for "view source" and error context. */
  source: string;
  streaming: boolean;
  /** The card's markup was read from a file, not written in the reply. */
  fromFile?: boolean;
  /** Runs a handler value (function, action, or list) from a click. */
  run(handler: unknown, args?: unknown[]): void;
  /** Runs actions that are already built. */
  perform(actions: ActionValue[]): void;
  /** Only in a waiting picker: answers the agent. */
  submit?: (value: unknown) => void;
  /**
   * Opens an image full screen, among every image of its card (and, from there, of the thread).
   * `own` is the component's own list, for images the card's source doesn't spell out.
   */
  viewImage(image: ViewerImage, own?: readonly ViewerImage[]): void;
  /** Tells the card an image is drawn, so the others open beside it; returns the way to take it back. */
  drawnImage(entry: DrawnImage): () => void;
  /** Reports an error to the person, with a way to hand it to the agent. */
  report(error: unknown, where?: string): void;
}

export const EnvContext = createContext<IrisEnv | null>(null);

export function useEnv(): IrisEnv {
  const env = useContext(EnvContext);
  if (!env) throw new Error("Iris component outside a card");
  return env;
}

export interface ThreadFiles {
  environmentId: string | null;
  hostId: string | null;
  workspacePath: string | null;
  storagePath: string | null;
}

const threadInfoCache = new LruMap<string, Promise<ThreadFiles>>(200);

/** Builds the action runner for one card. */
export function useActions(opts: {
  runtime: CardRuntime;
  threadId: string | null;
  submit?: (value: unknown) => void;
}): Pick<IrisEnv, "run" | "perform" | "report"> {
  const sdk = useSdk();
  const threadId = opts.threadId;
  const navigate = useBbNavigate();
  const rpc = useRpc<RpcContract>();
  const ref = useRef({ navigate, rpc, ...opts });
  ref.current = { navigate, rpc, ...opts };

  const threadFiles = useCallback((): Promise<ThreadFiles> | null => {
    const { threadId, rpc } = ref.current;
    if (!threadId) return null;
    let p = threadInfoCache.get(threadId);
    if (!p) {
      p = rpc.call("thread_info", { threadId });
      threadInfoCache.set(threadId, p);
      p.catch(() => threadInfoCache.delete(threadId));
    }
    return p;
  }, []);

  const openFile = useCallback(
    async (path: string, line: number | null) => {
      const { threadId, navigate } = ref.current;
      if (path.startsWith("https://")) {
        navigate.openUrl(path);
        return;
      }
      const files = await threadFiles();
      if (!files || !threadId) throw new IrisError("Files open only inside a thread");
      const location = line ? ({ kind: "line", line, column: null } as const) : null;
      if (path.startsWith("$BB_THREAD_STORAGE/") || (files.storagePath && path.startsWith(`${files.storagePath}/`))) {
        const rel = path.startsWith("$BB_THREAD_STORAGE/") ? path.slice("$BB_THREAD_STORAGE/".length) : path.slice(files.storagePath!.length + 1);
        navigate.experimental_openFilePreview({ target: { kind: "thread-storage", threadId, path: rel }, location });
        return;
      }
      if (files.environmentId) {
        const rel = files.workspacePath && path.startsWith(`${files.workspacePath}/`) ? path.slice(files.workspacePath.length + 1) : path;
        navigate.experimental_openFilePreview({ target: { kind: "workspace", environmentId: files.environmentId, path: rel }, location });
        return;
      }
      if (files.hostId && path.startsWith("/")) {
        navigate.experimental_openFilePreview({ target: { kind: "host", hostId: files.hostId, path }, location });
        return;
      }
      throw new IrisError(`Can't open ${path} here`);
    },
    [threadFiles],
  );

  const report = useCallback(
    (error: unknown, where?: string) => {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(where ? `${where}: ${message}` : message, {
        action: {
          label: "Ask to fix",
          onClick: () => insertInThread(threadId, `The Iris card failed${where ? ` (${where})` : ""}: ${message}. Please fix the block.`),
        },
      });
    },
    [threadId],
  );

  const perform = useCallback(
    (actions: ActionValue[]) => {
      const { runtime } = ref.current;
      for (const a of actions) {
        const run = async () => {
          switch (a.kind) {
            case "insert":
              return insertInThread(threadId, String(a.args[0] ?? ""));
            case "explain":
              return insertInThread(threadId, `Explain ${String(a.args[0] ?? "this")} in more detail.`);
            case "send": {
              const text = String(a.args[0] ?? "");
              if (!threadId) {
                toast.message(text);
                return;
              }
              await sdk.threads.send({ threadId, mode: "queue-if-active", input: [{ type: "text", text, mentions: [] }] });
              return;
            }
            case "copy": {
              const ok = await experimental_copyToClipboard({ text: String(a.args[0] ?? "") });
              if (ok) toast.success("Copied");
              return;
            }
            case "openUrl": {
              const url = String(a.args[0] ?? "");
              if (!url.startsWith("https://")) throw new IrisError(`Only https links open: ${url}`);
              ref.current.navigate.openUrl(url);
              return;
            }
            case "openFile":
              await openFile(String(a.args[0] ?? ""), (a.args[1] as number | null) ?? null);
              return;
            case "set":
              runtime.setState(String(a.args[0]), a.args[1]);
              return;
            case "toggle":
              runtime.setState(String(a.args[0]), !runtime.getState(String(a.args[0])));
              return;
            case "submit": {
              const submit = ref.current.submit;
              if (!submit) throw new IrisError("submit() works only inside an iris_ask picker");
              submit(a.args.length ? a.args[0] : runtime.answers());
              return;
            }
          }
        };
        run().catch((e) => report(e, a.kind));
      }
    },
    [openFile, report, sdk, threadId],
  );

  const run = useCallback(
    (handler: unknown, args: unknown[] = []) => {
      try {
        ref.current.runtime.interp.steps = 0;
        perform(ref.current.runtime.interp.runHandler(handler, args));
      } catch (e) {
        report(e);
      }
    },
    [perform, report],
  );

  return useMemo(() => ({ run, perform, report }), [run, perform, report]);
}
