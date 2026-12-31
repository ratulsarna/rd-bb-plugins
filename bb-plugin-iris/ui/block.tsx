// One Iris block: compiles the source as it streams, keeps a runtime for its
// state, saves that state per card, refreshes live cards, and draws the frame
// with its toolbar (open in panel, source, copy, reset).

import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isPluginSource, loadPluginData } from "../core/plugin-data";
import type { Parsed } from "../core/data";
import { isBbSource } from "../core/bb-data";
import { experimental_copyToClipboard, experimental_saveFile, experimental_useAppPanel, useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { ElementNode } from "../core/ast";
import { findComponent } from "../core/catalog/runtime";
import { IrisError, toText } from "../core/evaluate";
import { CardRuntime, compile, type LoadAnswer, type Program } from "../core/program";
import { MAX_LINK_SOURCE, PLAYGROUND_URL, playLink } from "../shared/playground";
import type { RpcContract } from "../shared/rpc";
import { EnvContext, type IrisEnv, type IrisMode, useActions } from "./env";
import { useSavedInputs } from "./use-card-state";
import { usePalette, raisedSurface } from "./palette";
import { alpha } from "./surface";
import { pinFromCard, unpin, usePins } from "./pin-store";
import { loadChunk } from "./chunks";
import { useMenuSpot } from "./menu-spot";
import { WrapLinesButton, useLongLines } from "./line-wrap";
import { CardMenu, type MenuItem } from "./card-menu";
import type { PinsContract } from "../shared/pins-rpc";
import { collectCardImages } from "../core/card-images";
import { useImageViewer, useWritten } from "./image-viewer";
import { InlineError, renderNodes } from "./render";
import { Glyph, cn } from "./views/kit";
import { BlockContext } from "./views/layout";

export interface BlockProps {
  source: string;
  streaming: boolean;
  threadId: string | null;
  mode: IrisMode;
  /** Where this card's state is saved; null keeps it in memory only. */
  stateKey: string | null;
  submit?: (value: unknown) => void;
  /** Hide the toolbar (gallery thumbnails, the panel itself). */
  bare?: boolean;
  /** The markup was read from a file, not written in the reply. */
  fromFile?: boolean;
  /** The file this card follows, so pinning it pins the file. */
  file?: string;
  /** Shown in the toolbar's source view. */
  language?: string;
}

const LIVE_INTERVAL_MS = 2000;

/**
 * One plugin read at a time per source, shared by every card on the page that asks within a
 * moment of it: a pinned card and the same card in the chat cost bb one request, not two.
 */
const pluginReads = new Map<string, { at: number; result: Promise<Parsed> }>();
const SHARED_READ_MS = 1_500;
function sharedPluginRead(path: string, threadId: string | null, raw: boolean): Promise<Parsed> {
  const key = `${threadId ?? ""}|${raw ? "raw" : ""}|${path}`;
  const hit = pluginReads.get(key);
  if (hit && performance.now() - hit.at < SHARED_READ_MS) return hit.result;
  const result = loadPluginData(path, threadId, raw);
  pluginReads.set(key, { at: performance.now(), result });
  if (pluginReads.size > 200) pluginReads.delete(pluginReads.keys().next().value as string);
  return result;
}

/** While a block streams, its source compiles and draws at most this often; the last chunk always draws. */
export const STREAM_FRAME_MS = 60;

/**
 * When the next streamed source may draw: at once if the last draw is a frame old, else when that
 * frame ends. Tokens arriving meanwhile don't push the draw back, so a fast stream still draws
 * every frame instead of waiting for a pause.
 */
export function nextDrawIn(lastDrawAt: number, now: number, frameMs = STREAM_FRAME_MS): number {
  return Math.max(0, lastDrawAt + frameMs - now);
}

/** The source to draw: the latest while it streams, at most once a frame; the final one at once. */
function useStreamedSource(source: string, streaming: boolean): string {
  const [shown, setShown] = useState(source);
  const drawnAt = useRef(-Infinity);
  useEffect(() => {
    if (shown === source) return;
    // Done streaming: the final source already draws; this only keeps the next stream's start current.
    if (!streaming) {
      setShown(source);
      return;
    }
    const t = setTimeout(() => {
      drawnAt.current = performance.now();
      setShown(source);
    }, nextDrawIn(drawnAt.current, performance.now()));
    return () => clearTimeout(t);
  }, [source, streaming, shown]);
  return streaming ? shown : source;
}

/**
 * A streaming message re-renders its block on every token. The card compiles and draws only when
 * the throttled source changes; the tokens between cost one cheap render of this wrapper.
 */
export function IrisBlock(props: BlockProps) {
  const source = useStreamedSource(props.source, props.streaming);
  // The runtime and its file reader belong to one thread: another thread starts a fresh card, so it
  // never reads the previous thread's files.
  return <BlockBody key={JSON.stringify([props.threadId, props.stateKey])} {...props} source={source} />;
}

const BlockBody = memo(function BlockBody(props: BlockProps) {
  const { source, streaming, threadId, mode, stateKey } = props;
  const rpc = useRpc<RpcContract>();
  const palette = usePalette();
  const lastGood = useRef<Program | null>(null);
  const program = useMemo(() => {
    const p = compile(source);
    // While streaming, a hiccup keeps the last tree that parsed.
    if (p.error && streaming && lastGood.current) return lastGood.current;
    if (!p.error) lastGood.current = p;
    return p;
  }, [source, streaming]);

  const loader = useCallback(
    async (path: string, raw: boolean, tail?: boolean, since?: string): Promise<LoadAnswer> => {
      // bb's own live data, read by Iris's server for this card's thread.
      if (isBbSource(path)) {
        const r = await rpc.call("bb_data", { threadId, spec: path });
        if (!r.ok || !tail) return r;
        return { ok: true, value: { text: JSON.stringify(r.value, null, 2), size: 0, truncated: false } };
      }
      // A plugin's own Iris data (the public plugin data contract) reads from bb's page, in or out of a thread.
      if (isPluginSource(path)) {
        const r = await sharedPluginRead(path, threadId, raw || tail === true);
        if (!r.ok || !tail) return r;
        const text = String(r.value);
        return { ok: true, value: { text, size: text.length, truncated: false } };
      }
      if (!threadId) return { ok: false, error: "files load only inside a thread" };
      const ifChanged = since ? { since } : {};
      return rpc.call("load_file", tail ? { threadId, path, tail: true, ...ifChanged } : { threadId, path, raw, ...ifChanged });
    },
    [rpc, threadId],
  );

  const runtimeRef = useRef<CardRuntime | null>(null);
  if (!runtimeRef.current) runtimeRef.current = new CardRuntime(program, { load: loader });
  const runtime = runtimeRef.current;
  // A new program (a streamed chunk, a new source) reaches the runtime before this render draws,
  // so the tree below draws once with it, not once stale and again after an effect. The update is
  // idempotent (a StrictMode second render finds the program already set), and its own notice is
  // not news to this block: it is the render already under way.
  const ownUpdate = useRef(false);
  if (runtime.program !== program) {
    ownUpdate.current = true;
    try {
      runtime.update(program);
    } finally {
      ownUpdate.current = false;
    }
  }
  useSyncExternalStore(
    useCallback(
      (fn: () => void) =>
        runtime.subscribe(() => {
          if (!ownUpdate.current) fn();
        }),
      [runtime],
    ),
    () => runtime.version,
  );
  const version = runtime.version;

  useSavedInputs(runtime, threadId, streaming ? null : stateKey);

  // Live cards re-read their files while on screen.
  // A live Card re-reads every file; live components (LiveLog, LiveProgress) re-read
  // their own, wherever they render, including inside {list.map(...)}.
  const liveCard = useMemo(() => hasLiveCard(program.nodes), [program]);
  const [watching, setWatching] = useState(false);
  // Live components register as they render; a render that registers one follows a state version.
  useEffect(() => {
    if (!watching && runtime.isWatching()) setWatching(true);
  }, [watching, runtime, version]);
  const live = liveCard ? "card" : watching ? "parts" : null;
  const frame = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!live || streaming) return;
    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    if (frame.current) io.observe(frame.current);
    const t = setInterval(() => {
      if (visible && document.visibilityState === "visible") runtime.reloadFiles(live === "card" ? "all" : "watched");
    }, LIVE_INTERVAL_MS);
    return () => {
      clearInterval(t);
      io.disconnect();
    };
  }, [live, streaming, runtime]);

  const actions = useActions({ runtime, threadId, submit: props.submit });
  // A click on any image opens it full screen among all of the card's images, those of variants
  // that aren't picked and tabs that aren't open included.
  const written = useWritten(threadId, source);
  const { open: viewImage, viewer, drawn } = useImageViewer({
    threadId: mode === "gallery" ? null : threadId,
    here: mode === "picker" ? "This picker" : "This card",
    el: () => frame.current,
    images: () => written(collectCardImages(runtime)),
    isPicked: (c) => toText(runtime.getState(c.bind)) === toText(c.value),
    onPick: (c) => runtime.setState(c.bind, c.value),
  });
  const openImage = useCallback((im: Parameters<typeof viewImage>[0], own?: Parameters<typeof viewImage>[1]) => viewImage(written([im])[0], own && written(own)), [viewImage, written]);
  const drawnImage = useCallback((d: Parameters<typeof drawn>[0]) => drawn({ el: d.el, image: () => written([d.image()])[0] }), [drawn, written]);
  const env = useMemo<IrisEnv>(
    () => ({ runtime, palette, mode, threadId, source, streaming, fromFile: props.fromFile, submit: props.submit, viewImage: openImage, drawnImage, ...actions }),
    // runtime.version keeps consumers fresh after state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runtime, palette, mode, threadId, source, streaming, props.fromFile, props.submit, actions, openImage, drawnImage, version],
  );

  // Drag surfaces (dividers, maps, drawing, boards) mark themselves data-iris-drag. Their touches
  // stop here: bb's phone layout swipes between the thread and the thread list on a sideways drag,
  // and would otherwise slide the whole view away under the person's finger.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const stop = (e: Event) => {
      if ((e.target as Element | null)?.closest?.("[data-iris-drag]")) e.stopPropagation();
    };
    const kinds = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
    for (const k of kinds) el.addEventListener(k, stop, { passive: true });
    return () => {
      for (const k of kinds) el.removeEventListener(k, stop);
    };
  }, []);

  const [showSource, setShowSource] = useState(false);
  const rootCard = useMemo(() => firstCard(program.nodes), [program]);
  const tools = props.bare ? null : (
    <Toolbar
      source={source}
      language={props.language ?? "iris"}
      showSource={showSource}
      onToggleSource={() => setShowSource((v) => !v)}
      canReset={program.states.length > 0}
      onReset={() => runtime.reset()}
      threadId={threadId}
      streaming={streaming}
      fromFile={props.fromFile}
      file={props.file}
    />
  );
  const empty = useMemo(() => !program.nodes.some((n) => n.kind !== "text" || n.value.trim()), [program]);
  // A Card holds the menu in its header. While nothing has parsed there may still be one coming, so the menu waits.
  const loose = !rootCard && !empty && tools !== null;
  const [menuBox, spot] = useMenuSpot(frame, loose);
  let body: ReactNode;
  if (empty) body = <div className="iris-shimmer h-24 rounded-[14px]" aria-label="Loading card" />;
  else
    body = (
      <BlockContext.Provider value={{ toolsFor: rootCard?.start ?? null, tools }}>
        <div className="flex min-w-0 flex-col gap-3">{renderNodes(program.nodes, runtime.globals)}</div>
      </BlockContext.Provider>
    );

  return (
    <EnvContext.Provider value={env}>
      <div
        ref={frame}
        data-iris-root=""
        data-streaming={streaming ? "" : undefined}
        className="iris-root @container/iris group/iris relative my-2 min-w-0 text-foreground"
        style={{ ["--iris-accent" as string]: palette.accent, ["--iris-spectrum" as string]: palette.accent, ["--iris-raised" as string]: raisedSurface(palette) }}
      >
        {loose ? <div ref={menuBox} data-iris-snapshot-skip="" data-spot={spot} className="iris-block-menu">{tools}</div> : null}
        {showSource ? <SourceView source={source} onClose={() => setShowSource(false)} /> : body}
        {!streaming && program.error ? <InlineError error={new IrisError(program.error.message, program.error.start, program.error.end)} context="Syntax" /> : null}
        {!streaming && !program.error && program.incomplete ? <InlineError error={new IrisError("The block ended before every tag was closed")} /> : null}
      </div>
      {viewer}
    </EnvContext.Provider>
  );
});

function firstCard(nodes: Program["nodes"]): ElementNode | null {
  const visible = nodes.filter((n) => (n.kind === "element" ? n.name !== "state" && n.name !== "let" : n.kind === "expr" || n.value.trim() !== ""));
  const first = visible[0];
  if (visible.length === 1 && first?.kind === "element" && findComponent(first.name)?.name === "Card") return first;
  if (first?.kind === "element" && findComponent(first.name)?.name === "Card") return first;
  return null;
}

function hasLiveCard(nodes: Program["nodes"]): boolean {
  for (const n of nodes) {
    if (n.kind !== "element") continue;
    const state = n.attrs.find((a) => a.name === "state");
    if (findComponent(n.name)?.name === "Card" && state?.value?.t === "lit" && state.value.v === "live") return true;
    if (hasLiveCard(n.children)) return true;
  }
  return false;
}

/** The site itself draws this toolbar too; there the button would only reopen the page. */
const ON_PLAYGROUND = typeof location !== "undefined" && PLAYGROUND_URL.startsWith(`${location.origin}/`);

/** A pin keeps a thread storage path as $BB_THREAD_STORAGE/..., also when the card names it in full. */
const sameFile = (pinned: string | undefined, file: string) => !!pinned && (pinned === file || (file.startsWith("/") && pinned.startsWith("$BB_THREAD_STORAGE/") && file.endsWith(pinned.slice("$BB_THREAD_STORAGE".length))));

function Toolbar(p: { source: string; language: string; showSource: boolean; onToggleSource: () => void; canReset: boolean; onReset: () => void; threadId: string | null; streaming: boolean; fromFile?: boolean; file?: string }) {
  const panel = experimental_useAppPanel();
  const navigate = useBbNavigate();
  const pinsRpc = useRpc<PinsContract>();
  const pins = usePins(p.threadId);
  const pinnable = p.threadId !== null && !p.streaming && !/-(app|react)$/.test(p.language);
  // This card is pinned when a pin holds its exact source, or follows its file (whoever pinned it).
  const pinnedAs = pinnable ? pins?.find((x) => (p.file ? sameFile(x.file, p.file) : x.source === p.source))?.id : undefined;
  const pinned = pinnedAs !== undefined;
  const togglePin = () => {
    if (!p.threadId) return;
    void (pinnedAs ? unpin(pinsRpc, p.threadId, pinnedAs) : pinFromCard(pinsRpc, p.threadId, p.source, p.file));
  };
  const open = () => {
    const ok = panel.openTab({ tab: { id: "iris-card", context: { kind: "thread" }, availability: "action" }, // Markup read from a file stays that in the panel: its commands can be copied, not run.
      params: { source: p.source, language: p.language, ...(p.fromFile ? { fromFile: true } : {}) }, title: titleOf(p.source) });
    if (!ok) toast.error("The side panel isn't available here");
  };
  const copy = async () => {
    if (await experimental_copyToClipboard({ text: `\`\`\`${p.language}\n${p.source.trim()}\n\`\`\`` })) toast.success("Copied the card's source");
  };
  // Pages and apps draw in a sandboxed frame the page can't read, so only cards copy as images.
  const imageable = !p.streaming && !p.showSource && !/-(app|react)$/.test(p.language);
  const [drawing, setDrawing] = useState(false);
  const here = useRef<HTMLDivElement | null>(null);
  const copyImage = () => {
    const root = here.current?.closest<HTMLElement>("[data-iris-root]");
    if (!root || drawing) return;
    setDrawing(true);
    void copyCardImage(root, titleOf(p.source)).finally(() => setDrawing(false));
  };
  // The playground runs ```iris cards only; pages and apps need bb's sandbox bridge.
  const shareable = !ON_PLAYGROUND && !p.streaming && p.language === "iris" && p.source.trim().length > 0 && p.source.length <= MAX_LINK_SOURCE;
  const openInPlayground = () => {
    if (!navigate.openUrl(PLAYGROUND_URL + playLink(p.source.trim()))) {
      toast.error("bb couldn't open the playground link here");
      return;
    }
    // A card's files and bb data stay on this machine; the playground draws it without them.
    if (/\bload\(/.test(p.source)) toast("Opened in the playground. Files and bb data this card loads stay here, so it shows them as pending.");
  };
  // Every action sits behind one quiet ⋯, keep it and look at it first, then take it elsewhere.
  const items: MenuItem[] = [
    ...(p.canReset ? [{ id: "reset", icon: "rotate-ccw", label: "Reset inputs", run: p.onReset }, "separator" as const] : []),
    ...(pinnable ? [{ id: "pin", icon: pinned ? "pin-off" : "pin", label: pinned ? "Unpin" : "Pin beside the conversation", run: togglePin }] : []),
    ...(p.threadId && !p.streaming ? [{ id: "panel", icon: "panel-right-open", label: "Open in the side panel", run: open }] : []),
    "separator",
    ...(imageable ? [{ id: "image", icon: drawing ? "loader-circle" : "image", label: "Copy as image", run: copyImage, disabled: drawing }] : []),
    { id: "copy", icon: "copy", label: "Copy source", run: () => void copy() },
    { id: "source", icon: "code", label: p.showSource ? "Hide source" : "Show source", run: p.onToggleSource },
    "separator",
    ...(shareable ? [{ id: "playground", icon: "external-link", label: "Open in the playground", run: openInPlayground }] : []),
  ];
  return (
    <div ref={here} className="iris-tools flex shrink-0 items-center">
      <CardMenu
        items={items}
        busy={drawing}
        badge={
          pinned ? (
            <button type="button" data-pinned="" onClick={togglePin} title="Pinned beside the conversation. Click to unpin." aria-label="Pinned. Unpin this card" className="iris-hit inline-flex h-6 items-center gap-1 rounded-full bg-state-hover px-2 text-[11.5px] text-muted-foreground hover:text-foreground">
              <Glyph name="pin" size={11} />
              Pinned
            </button>
          ) : null
        }
      />
    </div>
  );
}

/** The first opaque color behind el, for the image's background (a translucent tint would show as black). */
function solidBehind(el: HTMLElement): string {
  for (let up: HTMLElement | null = el; up; up = up.parentElement) {
    const bg = getComputedStyle(up).backgroundColor;
    if (bg && bg !== "transparent" && alpha(bg) >= 1) return bg;
  }
  return getComputedStyle(document.body).backgroundColor || "#ffffff";
}

/** A file name from the card's title: "Build status" draws to build-status.png. */
export function imageFileName(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "iris-card"}.png`;
}

/**
 * Draws the card to a PNG and puts it on the clipboard. Where the page can't write images to the
 * clipboard (some browsers, the phone app), the PNG is saved instead: a download, or the phone's
 * share sheet. The clipboard write starts inside the click, which Safari requires.
 */
export async function copyCardImage(root: HTMLElement, title: string): Promise<void> {
  const png = loadChunk<{ cardPng: (el: HTMLElement, bg: string) => Promise<Blob> }>("snapshot").then(async (m) => {
    // The toolbar and hover readouts leave the card while it draws, so the image closes up around them.
    root.setAttribute("data-iris-snapshot", "");
    try {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return await m.cardPng(root, solidBehind(root));
    } finally {
      root.removeAttribute("data-iris-snapshot");
    }
  });
  png.catch(() => undefined);
  try {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("no image clipboard");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    toast.success("Copied the card as an image");
    return;
  } catch {
    // Falls through to saving the image.
  }
  let blob: Blob;
  try {
    blob = await png;
  } catch (e) {
    toast.error(`Couldn't draw the card: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  try {
    if ((await experimental_saveFile({ fileName: imageFileName(title), blob })) === "started") toast.success("Saved the card as an image");
  } catch (e) {
    toast.error(`Couldn't save the image: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export function titleOf(source: string): string {
  const m = /<Card\b[^>]*?\btitle="([^"]+)"/.exec(source);
  return m ? m[1] : "Iris card";
}

function SourceView({ source, onClose }: { source: string; onClose: () => void }) {
  const long = useLongLines();
  return (
    <div className="relative min-w-0 overflow-hidden rounded-[14px] bg-card shadow-[0_0_0_1px_var(--border)]">
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
        <Glyph name="code" size={13} />
        <span className="flex-1">Source</span>
        <WrapLinesButton long={long} />
        <button type="button" onClick={onClose} className="rounded px-1.5 py-0.5 hover:bg-state-hover hover:text-foreground">
          Back to card
        </button>
      </div>
      <pre ref={long.box} className={cn("max-h-[480px] overflow-auto p-3 font-mono text-[12px] leading-relaxed", long.wrap && "whitespace-pre-wrap break-words")}>{source.trim()}</pre>
    </div>
  );
}
