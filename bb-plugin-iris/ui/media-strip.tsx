// Modified for Ratul's Iris fork. See NOTICE.
// The media strip: thumbnails above an agent reply for the screenshots and clips it links, so a
// reply that only links its proof still shows it. bb's message metadata slot gives the message's
// ids; Iris's server reads the text once (server/strip.ts) and answers with stream URLs. A click
// opens the full-screen viewer, with arrows between the files; a before and after pair opens side
// by side in Compare. Nothing is read for a reply that isn't on screen.
import * as sdk from "@get-bb/plugin-sdk/app";
import { useRpc, useSettings, type ExperimentalMessageMetadataProps } from "@get-bb/plugin-sdk/app";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { baseName, compareSource, mediaTiles, stripLayout, type MediaTile } from "../core/media-links";
import { usePortalScopeProps } from "../lib/portal-scope";
import type { MessageMediaResult, RpcContract, StripItem } from "../shared/rpc";
import { IrisBlock } from "./block";
import { type ViewerImage, useImageViewer } from "./image-viewer";
import { Glyph, cn } from "./views/kit";

type Rpc = Pick<ReturnType<typeof useRpc<RpcContract>>, "call">;

/** Thumbnail height in px; widths follow each file's own shape within ASPECT_MIN..ASPECT_MAX. */
const TILE_H = 64;
const ASPECT_MIN = 0.5;
const ASPECT_MAX = 1.9;
/** While a reply may still be streaming, how often the strip asks again. */
export const UNSETTLED_RETRY_MS = 4_000;
/** While a reply's text holds still but its turn runs on (tools after it), how often it is read. */
export const UNSETTLED_IDLE_MS = 30_000;
/** How long a reply's seq must hold still before the strip reads it. */
export const SEQ_SETTLE_MS = 1_500;
/** A lease URL this close to expiry is asked for again before it is drawn. */
const LEASE_MARGIN_MS = 60_000;

// ---------- one read per reply ----------

type Entry = { seq: number; at: number; result: MessageMediaResult; read: Promise<MessageMediaResult> | null };
/** Answers by thread and message, shared by every pane that shows the reply. */
const answers = new Map<string, Entry>();
const MAX_ANSWERS = 400;

/** Whether a kept answer still serves: same reply version, settled, and its URLs still valid. */
export function answerFresh(e: Pick<Entry, "seq" | "result">, seq: number, now: number): boolean {
  if (e.seq !== seq || !e.result.ok || !e.result.settled) return false;
  return e.result.expiresAtMs === null || e.result.expiresAtMs - LEASE_MARGIN_MS > now;
}

export function readMessageMedia(rpc: Rpc, threadId: string, messageId: string, seq: number): Promise<MessageMediaResult> {
  const key = `${threadId}\0${messageId}`;
  const hit = answers.get(key);
  if (hit && answerFresh(hit, seq, Date.now())) return Promise.resolve(hit.result);
  if (hit?.read && hit.seq === seq) return hit.read;
  const entry: Entry = { seq, at: Date.now(), result: { ok: false, error: "" }, read: null };
  entry.read = rpc.call("message_media", { threadId, messageId, seq }).then(
    (r) => ((entry.result = r), (entry.read = null), r),
    (e: unknown) => {
      const r: MessageMediaResult = { ok: false, error: e instanceof Error ? e.message : String(e) };
      entry.result = r;
      entry.read = null;
      return r;
    },
  );
  answers.delete(key);
  answers.set(key, entry);
  if (answers.size > MAX_ANSWERS) answers.delete(answers.keys().next().value as string);
  return entry.read;
}

// A bb without it: every reply counts as on screen.
const useViewport: () => { visibleMessageIds: readonly string[] } | null = typeof sdk.experimental_useTimelineViewport === "function" ? sdk.experimental_useTimelineViewport : () => null;

/** The slot: the reply's strip, or nothing. */
export function MessageMediaStrip({ message }: ExperimentalMessageMetadataProps) {
  const settings = useSettings();
  if (message.role !== "assistant" || settings.values?.mediaStrip !== true) return null;
  return <LinkedMedia key={message.id} message={message} />;
}

function LinkedMedia({ message }: Pick<ExperimentalMessageMetadataProps, "message">) {
  const viewport = useViewport();
  const onScreen = !viewport || viewport.visibleMessageIds.includes(message.id);
  const rpc = useRpc<RpcContract>();
  const [result, setResult] = useState<MessageMediaResult | null>(null);
  const { threadId, id, messageSeq } = message;
  // A streaming reply's seq moves with every update: read once it holds still, and while it keeps
  // moving, at most every UNSETTLED_RETRY_MS with the latest seq.
  const seqRef = useRef(messageSeq);
  seqRef.current = messageSeq;
  const [stableSeq, setStableSeq] = useState(messageSeq);
  useEffect(() => {
    if (!onScreen || messageSeq === stableSeq) return;
    const t = setTimeout(() => setStableSeq(messageSeq), SEQ_SETTLE_MS);
    return () => clearTimeout(t);
  }, [onScreen, messageSeq, stableSeq]);
  useEffect(() => {
    if (!onScreen) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asked = { seq: -1, at: 0 };
    const ask = () => {
      asked = { seq: seqRef.current, at: Date.now() };
      void readMessageMedia(rpc, threadId, id, asked.seq).then((r) => {
        if (!live) return;
        setResult((prev) => (prev && JSON.stringify(prev) === JSON.stringify(r) ? prev : r));
        // A reply still streaming links more as it goes: ask again while it shows, but only when
        // its seq moved (new text) or, while tools run after it, every UNSETTLED_IDLE_MS.
        if (r.ok && !r.settled) timer = setTimeout(retry, UNSETTLED_RETRY_MS);
        // Stream URLs are leases: ask for fresh ones before these run out.
        else if (r.ok && r.items.length && r.expiresAtMs !== null) timer = setTimeout(ask, Math.max(10_000, r.expiresAtMs - LEASE_MARGIN_MS - Date.now()));
      });
    };
    const retry = () => {
      if (seqRef.current !== asked.seq || Date.now() - asked.at >= UNSETTLED_IDLE_MS) ask();
      else timer = setTimeout(retry, UNSETTLED_RETRY_MS);
    };
    ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [onScreen, rpc, threadId, id, stableSeq]);
  if (!result?.ok || !result.items.length) return null;
  return <MediaStrip items={result.items} threadId={threadId} />;
}

// ---------- the strip ----------

/** A tile's media: the server's URL, or one asked for when bb couldn't lease the folder. */
function useItemUrl(item: StripItem, threadId: string | null, onFail?: (path: string) => void): string | null {
  const rpc = useRpc<RpcContract>();
  const [own, setOwn] = useState<string | null>(null);
  const failRef = useRef(onFail);
  failRef.current = onFail;
  useEffect(() => {
    if (item.url || !threadId) return;
    let live = true;
    // A file that can't be read leaves no tile, as an image that fails to load doesn't.
    rpc.call("file_url", { threadId, path: item.path }).then(
      (r) => live && (r.ok ? setOwn(r.url) : failRef.current?.(item.path)),
      () => live && failRef.current?.(item.path),
    );
    return () => {
      live = false;
    };
  }, [item.url, item.path, threadId, rpc]);
  const url = item.url ?? own;
  return url ? absolute(url) : url;
}

/** bb's stream paths are relative to its page, not to this module's. */
const absolute = (url: string) => (/^(data:|blob:|https?:)/.test(url) ? url : new URL(url, import.meta.url).href);

/** A linked file as the full-screen viewer takes it. */
function viewerItem(item: StripItem, threadId: string | null, rpc: Rpc): ViewerImage {
  const name = baseName(item.path);
  return {
    src: item.path,
    alt: name,
    caption: name,
    kind: item.kind,
    threadId,
    ...(item.url
      ? { url: absolute(item.url) }
      : {
          load: async () => {
            if (!threadId) return { status: "error", error: "files load only inside a thread" };
            const r = await rpc.call("file_url", { threadId, path: item.path });
            return r.ok ? { status: "ok", url: absolute(r.url) } : { status: "error", error: r.error };
          },
        }),
  };
}

export function MediaStrip({ items, threadId }: { items: readonly StripItem[]; threadId: string | null }) {
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const live = useMemo(() => items.filter((i) => !failed.has(i.path)), [items, failed]);
  const tiles = useMemo(() => mediaTiles(live), [live]);
  const { shown, more } = stripLayout(tiles);
  // The viewer walks every file in tile order, pairs' sides included, so arrows reach them all.
  const order = useMemo(() => tiles.flatMap((t) => (t.kind === "pair" ? [t.before, t.after] : [t.item])), [tiles]);
  const rpc = useRpc<RpcContract>();
  const box = useRef<HTMLDivElement>(null);
  const files = useMemo(() => order.map((i) => viewerItem(i, threadId, rpc)), [order, threadId, rpc]);
  const { open, viewer } = useImageViewer({ threadId, here: "This reply", el: () => box.current, images: () => files });
  const openAt = (k: number) => files[k] && open(files[k]);
  const [pair, setPair] = useState<Extract<MediaTile<StripItem>, { kind: "pair" }> | null>(null);
  const fail = useCallback((path: string) => setFailed((s) => (s.has(path) ? s : new Set(s).add(path))), []);
  if (!shown.length) return null;
  const firstHidden = shown.length < tiles.length ? order.indexOf(tileFirst(tiles[shown.length])) : -1;
  return (
    <div ref={box} data-iris-root="" className="iris-media-strip w-full min-w-0">
      <div role="list" aria-label="Linked screenshots" className="flex min-w-0 gap-1.5 overflow-x-auto pb-1">
        {shown.map((t) =>
          t.kind === "pair" ? (
            <PairTile key={`${t.before.path}\0${t.after.path}`} tile={t} threadId={threadId} onOpen={() => setPair(t)} onFail={fail} />
          ) : (
            <MediaTileButton key={t.item.path} item={t.item} threadId={threadId} onOpen={() => openAt(order.indexOf(t.item))} onFail={fail} />
          ),
        )}
        {more > 0 ? (
          <div role="listitem" className="shrink-0">
            <button
              type="button"
              onClick={() => openAt(Math.max(0, firstHidden))}
              aria-label={`${more} more linked ${more === 1 ? "file" : "files"}`}
              className="grid h-16 min-w-11 place-items-center rounded-md bg-muted/60 px-3 text-xs tabular-nums text-muted-foreground shadow-[0_0_0_1px_var(--border)] hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
            >
              +{more}
            </button>
          </div>
        ) : null}
      </div>
      {viewer}
      {pair ? <CompareDialog tile={pair} threadId={threadId} onClose={() => setPair(null)} /> : null}
    </div>
  );
}

const tileFirst = (t: MediaTile<StripItem>) => (t.kind === "pair" ? t.before : t.item);

const clampAspect = (w: number, h: number) => (w > 0 && h > 0 ? Math.min(ASPECT_MAX, Math.max(ASPECT_MIN, w / h)) : 4 / 3);

const TILE =
  "relative block h-16 shrink-0 overflow-hidden rounded-md bg-muted/60 shadow-[0_0_0_1px_var(--border)] transition-shadow hover:shadow-[0_0_0_2px_var(--card),0_0_0_3px_var(--border)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50";

/** One file's thumbnail: an image, or a video's first frame with a play mark. */
function Thumb({ item, threadId, onAspect, onFail, className }: { item: StripItem; threadId: string | null; onAspect: (a: number) => void; onFail: (path: string) => void; className?: string }) {
  const url = useItemUrl(item, threadId, onFail);
  const [ready, setReady] = useState(false);
  const cls = cn("size-full object-cover object-top transition-opacity duration-150", ready ? "opacity-100" : "opacity-0", className);
  return (
    <>
      {!ready ? <span aria-hidden className="iris-shimmer absolute inset-0" /> : null}
      {!url ? null : item.kind === "video" ? (
        <video
          src={`${url}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          aria-hidden
          tabIndex={-1}
          className={cls}
          onLoadedData={(e) => (onAspect(clampAspect(e.currentTarget.videoWidth, e.currentTarget.videoHeight)), setReady(true))}
          onError={() => onFail(item.path)}
        />
      ) : (
        <img src={url} alt="" loading="lazy" decoding="async" draggable={false} className={cls} onLoad={(e) => (onAspect(clampAspect(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)), setReady(true))} onError={() => onFail(item.path)} />
      )}
    </>
  );
}

function MediaTileButton({ item, threadId, onOpen, onFail }: { item: StripItem; threadId: string | null; onOpen: () => void; onFail: (path: string) => void }) {
  const [aspect, setAspect] = useState(4 / 3);
  const name = baseName(item.path);
  return (
    <div role="listitem" className="shrink-0">
      <button type="button" onClick={onOpen} title={item.path} aria-label={`Open ${name}`} className={TILE} style={{ width: Math.round(TILE_H * aspect) }}>
        <Thumb item={item} threadId={threadId} onAspect={setAspect} onFail={onFail} />
        {item.kind === "video" ? (
          <span aria-hidden className="absolute inset-0 grid place-items-center">
            <span className="grid size-6 place-items-center rounded-full bg-card/90 text-foreground shadow-[0_0_0_1px_var(--border)]">
              <Glyph name="play" size={12} />
            </span>
          </span>
        ) : null}
      </button>
    </div>
  );
}

/** A before and after pair: both halves in one tile, opening side by side. */
function PairTile({ tile, threadId, onOpen, onFail }: { tile: Extract<MediaTile<StripItem>, { kind: "pair" }>; threadId: string | null; onOpen: () => void; onFail: (path: string) => void }) {
  const [aspect, setAspect] = useState(1);
  const half = Math.round(TILE_H * Math.min(1, aspect));
  return (
    <div role="listitem" className="shrink-0">
      <button type="button" onClick={onOpen} title={`${tile.before.path}\n${tile.after.path}`} aria-label={`Compare ${tile.label}, before and after`} className={cn(TILE, "flex gap-px bg-border")} style={{ width: half * 2 + 1 }}>
        {[tile.before, tile.after].map((it, k) => (
          <span key={it.path} className="relative block h-full shrink-0 overflow-hidden bg-muted/60" style={{ width: half }}>
            <Thumb item={it} threadId={threadId} onAspect={k === 0 ? setAspect : () => undefined} onFail={onFail} />
          </span>
        ))}
        <span aria-hidden className="absolute inset-x-0 bottom-0 flex justify-between p-1 text-[10px] leading-none font-medium">
          <span className="rounded bg-card/90 px-1 py-0.5 text-muted-foreground">Before</span>
          <span className="rounded bg-card/90 px-1 py-0.5 text-foreground">After</span>
        </span>
      </button>
    </div>
  );
}

// ---------- full size ----------

/** A pair side by side in Compare, in a dialog over the page. */
function CompareDialog({ tile, threadId, onClose }: { tile: Extract<MediaTile<StripItem>, { kind: "pair" }>; threadId: string | null; onClose: () => void }) {
  const scope = usePortalScopeProps();
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const source = useMemo(() => compareSource(tile.before.path, tile.after.path), [tile]);
  useEffect(() => {
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    }
  };
  return createPortal(
    <div {...scope} data-iris-root="" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKey} onClick={onClose} className="fixed inset-0 z-[1000] flex flex-col bg-background/95 text-foreground outline-none backdrop-blur-sm">
      <div className="flex shrink-0 items-center gap-3 px-4 py-3" onClick={(e) => e.stopPropagation()}>
        <div id={titleId} className="min-w-0 flex-1 truncate text-[13.5px]">
          {tile.label}, before and after
        </div>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50">
          <Glyph name="x" size={17} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto w-full max-w-[920px]">
          <IrisBlock source={source} streaming={false} threadId={threadId} mode="panel" stateKey={null} bare />
        </div>
      </div>
    </div>,
    document.body,
  );
}
