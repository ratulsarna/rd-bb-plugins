// A card that lives in a file: the agent writes Iris markup to a workspace or thread storage file and
// the card follows it, read again every few seconds while it shows. Pins that follow a file and the
// ::iris{file="..."} message directive both draw through here.
import { useRpc, type PluginMessageDirectiveProps } from "@get-bb/plugin-sdk/app";
import { useEffect, useRef, useState } from "react";
import { cardFromFile } from "../core/pins";
import { isReactApp } from "../core/react-kit-meta";
import type { RpcContract } from "../shared/rpc";
import { IrisBlock } from "./block";
import { usePageVisible } from "./timers";

/** How often a card that follows a file reads it again while it shows. */
export const FILE_EVERY_MS = 3_000;
/** The longest card a file may hold, as for a pinned card's source. */
const MAX_FILE_CARD = 100_000;

/** A short hash, so each file's card keeps its own inputs. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

export interface FileCardState {
  source: string | null;
  error: string | null;
  /** When the file last changed, ms since the epoch, when bb says. */
  modifiedAt?: number | null;
}

type FileRead = { ok: true; value: unknown; modifiedAt?: number } | { ok: false; error: string };
type Rpc = ReturnType<typeof useRpc<RpcContract>>;

/**
 * One read of a file at a time, shared by every card that follows it: a file pinned in the context
 * card and shown in a message, or the same file pinned in two threads' views, costs bb one request.
 * A finished read answers anyone asking within SHARED_FILE_MS of it.
 */
const fileReads = new Map<string, { at: number; read: Promise<FileRead> }>();
export const SHARED_FILE_MS = 1_000;
export function sharedFileRead(rpc: Pick<Rpc, "call">, threadId: string, file: string): Promise<FileRead> {
  const key = `${threadId}|${file}`;
  const hit = fileReads.get(key);
  // at stays Infinity while the read runs, so a slow read is shared however long it takes.
  if (hit && performance.now() - hit.at < SHARED_FILE_MS) return hit.read;
  const entry: { at: number; read: Promise<FileRead> } = { at: Infinity, read: Promise.resolve({ ok: false, error: "" }) };
  entry.read = rpc
    .call("load_file", { threadId, path: file, raw: true })
    .then(
      (r): FileRead => (r.ok ? ("value" in r ? { ok: true, value: r.value, ...(typeof r.modifiedAt === "number" ? { modifiedAt: r.modifiedAt } : {}) } : { ok: false, error: "no content" }) : { ok: false, error: r.error }),
      (e: unknown): FileRead => ({ ok: false, error: e instanceof Error ? e.message : String(e) }),
    )
    .finally(() => {
      entry.at = performance.now();
    });
  fileReads.set(key, entry);
  if (fileReads.size > 100) fileReads.delete(fileReads.keys().next().value as string);
  return entry.read;
}

/**
 * A file's card, read now and every FILE_EVERY_MS while `active` and the window shows. A hidden
 * window or a card scrolled away doesn't read at all; it reads at once when it shows again. A
 * failed read keeps the last good card and says why it's old.
 */
export function useFileCard(threadId: string, file: string | null, active = true): FileCardState {
  const rpc = useRpc<RpcContract>();
  const [state, setState] = useState<FileCardState>({ source: null, error: null });
  const running = usePageVisible() && active;
  const runningRef = useRef(running);
  runningRef.current = running;
  const kick = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!file) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    let busy = false;
    const tick = async () => {
      clearTimeout(timer);
      timer = undefined;
      // The first read always lands, so a card mounted off screen has its full height and text;
      // after it, a hidden card rests until it shows again (kick below).
      if (busy || (!first && !runningRef.current)) return;
      first = false;
      busy = true;
      const r = await sharedFileRead(rpc, threadId, file);
      busy = false;
      if (!live) return;
      setState((prev) => {
        if (!r.ok) return { source: prev.source, error: r.error, modifiedAt: prev.modifiedAt };
        if (typeof r.value !== "string") return { source: prev.source, error: "not a text file", modifiedAt: prev.modifiedAt };
        const next = cardFromFile(r.value);
        if (next.length > MAX_FILE_CARD) return { source: prev.source, error: `the card is longer than ${MAX_FILE_CARD.toLocaleString("en-US")} characters` };
        if (isReactApp(next)) return { source: null, error: "it holds an iris-react app; a file card takes Iris markup" };
        const modifiedAt = r.modifiedAt ?? null;
        return prev.source === next && !prev.error && prev.modifiedAt === modifiedAt ? prev : { source: next, error: null, modifiedAt };
      });
      if (runningRef.current) timer = setTimeout(() => void tick(), FILE_EVERY_MS);
    };
    kick.current = () => {
      if (timer === undefined) void tick();
    };
    void tick();
    return () => {
      live = false;
      clearTimeout(timer);
      kick.current = () => undefined;
    };
  }, [rpc, threadId, file]);
  // Shown again (the window, or the card scrolled back): read at once, then every FILE_EVERY_MS.
  useEffect(() => {
    if (running) kick.current();
  }, [running]);
  return state;
}

/** The ::iris{file="..."} directive: the file's card inline in the message, following the file. */
export function FileCardDirective({ attributes, message }: PluginMessageDirectiveProps) {
  const file = typeof attributes.file === "string" && attributes.file.trim() && attributes.file.length <= 2000 ? attributes.file.trim() : null;
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const { source, error } = useFileCard(message.threadId, file, visible);
  const name = file ? file.split("/").pop() : "";
  return (
    <div ref={box} className="iris-file-card my-2 min-w-0" data-iris-file={file ?? ""}>
      {!file ? (
        <div className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">An Iris file card needs a file, like ::iris{"{"}file="$BB_THREAD_STORAGE/status.iris"{"}"}</div>
      ) : source ? (
        <IrisBlock source={source} streaming={false} threadId={message.threadId} mode="fence" fromFile file={file} stateKey={`${message.id}#iris-file#${shortHash(file)}`} />
      ) : (
        <div className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{error ? `Couldn't read ${name}: ${error}` : `Loading ${name}`}</div>
      )}
      {file && source && error ? <div className="mt-1 px-0.5 text-[11px] text-muted-foreground">Showing the last version: {name} can't be read right now ({error}).</div> : null}
    </div>
  );
}
