// Modified for Ratul's Iris fork. See NOTICE.
// ```iris-app and ```iris-react blocks, run in a sandboxed iframe with no
// network. An iris-app block is a full HTML page; an iris-react block is a
// TSX module, compiled here by a pure string transform (sucrase, from an
// on-demand chunk) and run in the frame with its own React and Iris's kit.
// bb's theme colors are passed in, a small bridge lets the page write to the
// composer or answer a waiting picker, and localStorage is kept per card on
// the plugin's server. Nothing the agent wrote ever runs in this document.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCardState } from "./use-card-state";
import { useReachedViewport } from "./timers";
import { AppSurface, exitFullscreen, fullscreenSurface } from "./app-surface";
import { toast } from "sonner";
import { CardRuntime, compile } from "../core/program";
import type { AppProblem } from "../core/react-kit-meta";
import { EnvContext, type IrisEnv, useActions } from "./env";
import { type Palette, usePalette } from "./palette";
import { loadChunk } from "./chunks";
import { loadIconNode } from "./icons";
import { Glyph } from "./views/kit";
import { titleOf } from "./block";
import { type AppKind, buildHtmlDoc, buildReactDoc } from "./app-doc";
import { ClickGate, type Gate } from "./click-gate";
import { pageAction, pageImages, pageStorage } from "./frame-messages";
import { type ViewerImage, useImageViewer } from "./image-viewer";

export type { AppKind };

const TOKENS = [
  "--background", "--foreground", "--card", "--card-foreground", "--popover", "--muted", "--muted-foreground", "--border", "--input",
  "--ring", "--primary", "--primary-foreground", "--secondary", "--accent", "--destructive", "--destructive-foreground", "--success", "--warning", "--radius",
  "--font-sans", "--font-mono", "--surface-raised", "--surface-recessed", "--canvas", "--ink",
  ...Array.from({ length: 16 }, (_, k) => `--ansi-${k}`),
];

// Sending a message or answering a picker speaks for the person, so a page only asks: Iris draws
// a confirmation outside the frame, with the exact text, and only a click there sends it. The
// page can't reach that bar, cover it or click it.
// Insert, copy and open a link are smaller, so a page may do them only right after the person
// clicked inside the page itself, one request per click. The frame's bridge reports its trusted
// clicks over a private port; ui/click-gate.ts decides.
const activation = () => (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
const clicks = new ClickGate<HTMLIFrameElement>();
if (typeof window !== "undefined") {
  // Only input that grants an activation counts: a mouse press, a finished tap (a scroll ends in
  // pointercancel and grants none), and keys other than Tab and modifiers, which only move focus.
  addEventListener("mousedown", () => clicks.hostGesture(), true);
  addEventListener("pointerup", (e) => e.pointerType !== "mouse" && clicks.hostGesture(), true);
  addEventListener("touchend", () => clicks.hostGesture(), true);
  addEventListener("keydown", (e) => !["Tab", "Shift", "Control", "Alt", "Meta", "Escape"].includes(e.key) && clicks.hostGesture(), true);
}

function gate(frame: HTMLIFrameElement | null): Gate {
  if (!frame) return "no-click";
  const ua = activation();
  return clicks.check({ active: ua ? ua.isActive : null, focused: document.activeElement === frame, frame });
}

/** A message from a page: on the window, or over the bridge's private port. */
type PageMessage = { type: string; data: unknown };

/** What a page asked to send, waiting for the person's click on the bar Iris draws. `text` is shown whole and is exactly what goes out. */
type Pending = { kind: "send" | "submit"; text: string; run: () => void; at: number };
/** Send wakes only once the bar has sat still this long, so a page can't slide it under a click already on its way. */
const ARM_MS = 600;
/** Longest message or answer a page may ask to send; longer ones are refused rather than shown in part. */
const MAX_SEND = 20_000;
/** AppFrame's actions only insert, copy, open and send, which never touch card state, so all frames share one empty runtime. */
let emptyRuntime: CardRuntime | null = null;
const sharedRuntime = () => (emptyRuntime ??= new CardRuntime(compile("")));

/** The text a request would send: a string as is, anything else as JSON. Null when it can't be written down. */
function wireText(value: unknown): string | null {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? null;
  } catch {
    return null;
  }
}

let lastNotice = -Infinity;
/** Says why a click in a page did nothing, at most every few seconds. */
function denied(why: Gate, notify: (message: string) => void) {
  if (why === "ok" || performance.now() - lastNotice < 4000) return;
  lastNotice = performance.now();
  notify(
    why === "unsupported"
      ? "This browser can't confirm a click inside the card, so the card can't act on its own. Copy the text or answer in chat instead."
      : why === "spent"
        ? "That click was already used. Click the button again."
        : "For safety, a card acts only on a fresh click inside it. Click the button again.",
  );
}

function themeCss(el: Element, palette: Palette): string {
  const css = getComputedStyle(el);
  const vars = TOKENS.map((t) => [t, css.getPropertyValue(t).trim()] as const).filter(([, v]) => v);
  const extra = [
    ...palette.series.slice(0, 8).map((c, k) => [`--iris-${k + 1}`, c] as const),
    ...Object.entries(palette.tone).map(([k, v]) => [`--iris-${k}`, v] as const),
    ["--iris-accent", palette.accent] as const,
    ["--iris-spectrum", palette.spectrum] as const,
  ];
  const dark = css.getPropertyValue("color-scheme").includes("dark") || document.documentElement.classList.contains("dark");
  return `:root{color-scheme:${dark ? "dark" : "light"};${[...vars, ...extra].map(([k, v]) => `${k}:${v}`).join(";")}}`;
}

/** The compiler (chunk react-app) and the frame runtime (chunk react-runtime), loaded together. */
interface ReactChunk {
  runtime: string;
  css: string;
  compileApp(source: string): { ok: true; code: string } | { ok: false; problems: AppProblem[] };
}

function loadReact(): Promise<ReactChunk> {
  return Promise.all([
    loadChunk<Pick<ReactChunk, "compileApp">>("react-app"),
    loadChunk<Pick<ReactChunk, "runtime" | "css">>("react-runtime"),
  ]).then(([c, r]) => ({ compileApp: c.compileApp, runtime: r.runtime, css: r.css }));
}

type Prepared = { doc: string; nonce: string } | { problems: AppProblem[] } | null;

/** A fresh value per page, so only that page's bridge can hand over its port. */
const newNonce = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Math.random()}${performance.now()}`);

interface AppFrameProps {
  source: string;
  streaming: boolean;
  threadId: string | null;
  stateKey: string | null;
  submit?: (v: unknown) => void;
  kind?: AppKind;
}

function Placeholder({ kind, streaming, failed }: Pick<AppFrameProps, "kind" | "streaming"> & { failed?: boolean }) {
  return (
    <section className="iris-card relative overflow-hidden rounded-[14px] bg-card shadow-[0_0_0_1px_var(--border)]" data-state={streaming ? "live" : "done"}>
      <i className="iris-edge" aria-hidden />
      <div className="flex h-40 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
        <Glyph name={kind === "react" ? "code" : "app-window"} size={18} />
        {streaming ? "The app starts when the reply finishes" : failed ? "The app didn't compile" : "Loading"}
      </div>
    </section>
  );
}

export function AppFrame(props: AppFrameProps) {
  const host = useRef<HTMLDivElement | null>(null);
  const near = useReachedViewport(host, !props.submit, "240px 0px", 120);
  return (
    <div ref={host} data-iris-root="" className="iris-root my-2 min-w-0">
      {near && !props.streaming
        ? <RunningApp {...props} host={host} />
        : <Placeholder kind={props.kind} streaming={props.streaming} />}
    </div>
  );
}

function RunningApp({ source, threadId, stateKey, submit, kind = "html", host }: AppFrameProps & { host: React.RefObject<HTMLDivElement | null> }) {
  const palette = usePalette();
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [notice, setNotice] = useState("");
  const notify = useCallback((message: string) => {
    if (fullscreenSurface(frame.current)) setNotice(message);
    else toast.error(message);
  }, []);
  const store = useCardState(stateKey, notify);
  const [height, setHeight] = useState(kind === "react" ? 0 : 320);
  const [errors, setErrors] = useState<AppProblem[]>([]);
  // The page reports its height as soon as its script runs. When it never does, this client
  // can't run the page (some hosts block scripts in frames), so the person sees why instead of a blank box.
  const [alive, setAlive] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [storage, setStorage] = useState<Record<string, string> | null>(stateKey ? null : {});
  const [chunk, setChunk] = useState<ReactChunk | Error | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const quietUntil = useRef(0);
  const reported = useRef(false);
  // The page's latest height, kept while a request waits so it applies once the bar goes.
  const latestHeight = useRef<number | null>(null);
  const ask = (p: Pending | null, quiet = 0) => {
    pendingRef.current = p;
    if (quiet) quietUntil.current = performance.now() + quiet;
    if (!p && latestHeight.current !== null) setHeight(latestHeight.current);
    setPending(p);
  };
  const runtime = sharedRuntime();
  const actions = useActions({ runtime, threadId, submit });
  // A page's pictures come from the page, so they stay among themselves, out of the thread's collection.
  const { open: viewImage, viewer, drawn: drawnImage } = useImageViewer({ threadId: null, here: "This page", el: () => host.current, images: () => [] });
  const env = useMemo<IrisEnv>(() => ({ runtime, palette, mode: "fence", threadId, source, streaming: false, submit, viewImage, drawnImage, ...actions }), [runtime, palette, threadId, source, submit, viewImage, drawnImage, actions]);

  useEffect(() => {
    if (!store || readFailed) return;
    let active = true;
    void store.read((state) => {
      if (active) setStorage(pageStorage(state.storage) ?? {});
    }).then((loaded) => {
      if (!loaded && active) setReadFailed(true);
    });
    return () => {
      active = false;
      void store.flush();
    };
  }, [store, readFailed]);

  useEffect(() => {
    if (kind !== "react" || chunk) return;
    let live = true;
    loadReact().then(
      (m) => live && setChunk(m),
      (e) => live && setChunk(e instanceof Error ? e : new Error(String(e))),
    );
    return () => {
      live = false;
    };
  }, [kind, chunk]);

  const prepared = useMemo<Prepared>(() => {
    if (!storage) return null;
    const el = host.current ?? document.body;
    const theme = themeCss(el, palette);
    const nonce = newNonce();
    if (kind === "html") return { doc: buildHtmlDoc(source, theme, storage, nonce), nonce };
    if (!chunk) return null;
    if (chunk instanceof Error) return { problems: [{ message: `The React runtime didn't load: ${chunk.message}` }] };
    const compiled = chunk.compileApp(source);
    if (!compiled.ok) return { problems: compiled.problems };
    return { doc: buildReactDoc(chunk.runtime, compiled.code, theme, storage, chunk.css, nonce), nonce };
    // The theme is pushed live below; rebuilding the page would reset it.
  }, [source, storage === null, kind, chunk]);

  const doc = prepared && "doc" in prepared ? prepared.doc : null;
  const nonce = prepared && "doc" in prepared ? prepared.nonce : null;
  const shown = prepared && "problems" in prepared ? prepared.problems : errors;

  useEffect(() => setErrors([]), [doc]);
  // A new page never inherits the old page's waiting request.
  useEffect(() => {
    pendingRef.current = null;
    reported.current = false;
    setPending(null);
    setNotice("");
  }, [doc]);

  useEffect(() => {
    setAlive(false);
    setStuck(false);
  }, [doc]);

  useEffect(() => {
    if (!doc || alive) return;
    // Count only time the page is on screen, so a busy or hidden tab never reads as a broken client.
    let shown = 0;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") shown += 1;
      if (shown >= 12) {
        setStuck(true);
        clearInterval(timer);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [doc, alive]);

  useEffect(() => {
    const w = frame.current?.contentWindow;
    if (w && host.current) w.postMessage({ __irisTheme: themeCss(host.current, palette) }, "*");
  }, [palette]);

  // The bridge's first message hands over its private port: its trusted click reports, and the
  // requests iris.* makes, travel there in order. Listening starts in the same commit that puts the
  // page in the frame, before any of its script can run, and only a page's very first message may
  // carry the port, and only with this page's nonce, so neither the page nor the one it replaced
  // can slip in a port of its own.
  const handleRef = useRef<((m: PageMessage, from: Window | null) => void) | null>(null);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!doc || !el) return;
    let port: MessagePort | null = null;
    const onFirst = (e: MessageEvent) => {
      if (e.source !== el.contentWindow || !e.data || e.data.__iris !== true) return;
      removeEventListener("message", onFirst);
      if (e.data.type !== "port" || e.data.data !== nonce || !e.ports[0]) return;
      port = e.ports[0];
      clicks.reporting(el);
      port.onmessage = (ev: MessageEvent) => {
        const m = ev.data as PageMessage | null;
        if (!m || typeof m.type !== "string") return;
        if (m.type === "input") clicks.frameInput(el);
        else if (m.type === "exitFullscreen") exitFullscreen(el);
        else handleRef.current?.(m, null);
      };
    };
    addEventListener("message", onFirst);
    return () => {
      removeEventListener("message", onFirst);
      port?.close();
      clicks.forget(el);
    };
  }, [doc, nonce]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || !e.data || e.data.__iris !== true) return;
      safely(e.data as PageMessage, e.source as Window);
    };
    const safely = (m: PageMessage, from: Window | null) => {
      try {
        handle(m, from);
      } catch (error) {
        // A malformed message from a page is dropped; it never breaks the card.
        console.warn("Iris: ignored a message from a page", error);
      }
    };
    handleRef.current = safely;
    const handle = ({ type, data }: PageMessage, from: Window | null) => {
      if (type === "height") {
        setAlive(true);
        if (fullscreenSurface(frame.current)) return;
        latestHeight.current = Math.max(kind === "react" ? 24 : 80, Math.min(1600, Number(data) || 0));
        // While a request waits, the page can't resize itself to slide the bar under the pointer.
        if (!pendingRef.current) setHeight(latestHeight.current);
      } else if (type === "error") setErrors((list) => addError(list, { message: String(data) }));
      else if (type === "app-error" && kind === "react" && data && typeof data === "object") {
        const d = data as { message?: unknown; line?: unknown };
        setErrors((list) => addError(list, { message: String(d.message ?? "Unknown error").slice(0, 2000), line: typeof d.line === "number" && d.line > 0 ? Math.floor(d.line) : undefined }));
      } else if (type === "icon" && kind === "react" && typeof data === "string" && /^[A-Za-z0-9]{1,64}$/.test(data)) {
        // Read-only: the shape of one of our own icons, from our own bundle.
        const target = from;
        if (!target) return;
        loadIconNode(data).then((node) => target.postMessage({ __irisIcon: { key: data, node } }, "*"), () => undefined);
      } else if (type === "submit" || (type === "action" && (data as { kind?: unknown } | null)?.kind === "send")) {
        // Speaking for the person needs the person: a picker answer sent from a fresh click inside the
        // page goes straight back to the agent that asked; anything else waits for a click on Iris's
        // own bar. A newer request replaces a waiting one (the page's latest values win), and the bar
        // re-arms, so the text it shows is always the text that goes.
        const once = (message: string) => {
          if (reported.current) return;
          reported.current = true;
          notify(message);
        };
        if (type === "submit" && !submit) return once("iris.submit() works only inside an iris_ask picker");
        // A real click inside the page counts even right after "Don't send"; only unprompted requests wait.
        const direct = type === "submit" && Boolean(submit) && gate(frame.current) === "ok";
        if (!direct && performance.now() < quietUntil.current) return;
        const value = type === "submit" ? data : (data as { args?: unknown[] }).args?.[0];
        const text = wireText(value);
        if (text === null || !text.trim()) return;
        if (text.length > MAX_SEND) return once(`A page can send at most ${MAX_SEND.toLocaleString("en-US")} characters at once`);
        // An answer goes out as the JSON shown, parsed back, so the agent gets exactly what the person read.
        const answer = type === "submit" && typeof value !== "string" ? JSON.parse(text) : value;
        if (direct && submit) {
          ask(null);
          submit(answer);
          return;
        }
        ask({
          kind: type === "submit" ? "submit" : "send",
          text,
          run: type === "submit" ? () => submit?.(answer) : () => actions.perform([{ $iris: "action", kind: "send", args: [text] }]),
          at: performance.now(),
        });
      } else if (type === "images") {
        const shots = pageImages(data);
        if (!shots) return;
        // Refused quietly: the page's own handler may have used this click already.
        if (gate(frame.current) !== "ok") return;
        const list = shots.images.map((im, k): ViewerImage => ({ src: `page:${k}`, url: im.src, alt: im.alt || `Image ${k + 1}`, caption: im.alt || undefined }));
        exitFullscreen(frame.current);
        viewImage(list[shots.index], list);
      } else if (type === "action") {
        // A page can't copy, insert or open anything on its own, only in answer to a click.
        const a = pageAction(data);
        if (!a) return;
        const g = gate(frame.current);
        if (g !== "ok") return denied(g, notify);
        if (a.kind === "insert") exitFullscreen(frame.current);
        actions.perform([{ $iris: "action", kind: a.kind, args: [a.text] }]);
      } else if (type === "storage" && store) {
        const snapshot = pageStorage(data);
        if (snapshot) store.save(() => ({ storage: snapshot }));
        else notify("Iris couldn't save this app's storage. Check its size and values.");
      }
    };
    addEventListener("message", onMessage);
    return () => {
      removeEventListener("message", onMessage);
    };
  }, [actions, store, submit, kind, viewImage, notify]);

  const askToFix = (text: string) => {
    exitFullscreen(frame.current);
    actions.perform([{ $iris: "action", kind: "insert", args: [text] }]);
  };
  const title = titleOf(source);
  const iframe = doc ? (
    <iframe
      key={nonce}
      ref={frame}
      title={title}
      srcDoc={doc}
      sandbox="allow-scripts allow-forms"
      className="block w-full border-0 bg-transparent"
      style={{ height }}
      referrerPolicy="no-referrer"
    />
  ) : null;

  const app = !iframe ? null : kind === "react" ? (
    <div className="-mx-0.5 min-w-0">{iframe}</div>
  ) : (
    <section className="iris-card relative overflow-hidden rounded-[14px] bg-card shadow-[0_0_0_1px_var(--border)]" data-state="done">
      <i className="iris-edge" aria-hidden />
      {iframe}
    </section>
  );

  return (
    <EnvContext.Provider value={env}>
      <AppSurface app={app}>
        {readFailed ? (
          <div role="alert" className="iris-error flex items-center gap-2 p-3 text-sm">
            Couldn’t load this app’s saved data.
            <button type="button" className="underline" onClick={() => setReadFailed(false)}>Retry</button>
          </div>
        ) : !iframe && <Placeholder kind={kind} streaming={false} failed={!!prepared && "problems" in prepared} />}
        {notice && (
          <div role="alert" className="flex items-center justify-between gap-3 bg-muted p-3 text-sm">
            {notice}
            <button type="button" className="underline" onClick={() => setNotice("")}>Dismiss</button>
          </div>
        )}
        {pending ? (
          <ConfirmBar
            key={pending.at}
            pending={pending}
            app={kind === "react" ? "app" : "page"}
            onSend={() => {
              ask(null);
              exitFullscreen(frame.current);
              pending.run();
            }}
            onCancel={() => ask(null, 3000)}
          />
        ) : null}
        {doc && stuck && !alive ? (
          <div role="status" className="iris-error my-1 flex items-start gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground ring-1 ring-border">
            <Glyph name="monitor-off" size={13} className="mt-px shrink-0" />
            <span className="min-w-0 flex-1">
              This {kind === "react" ? "app" : "page"} can't run in this bb client. {submit ? "Skip it to answer in chat, or open this thread in bb on a computer." : "Open this thread in bb on a computer to use it."}
            </span>
          </div>
        ) : null}
        {shown.map((p, k) => (
          <AppError key={k} problem={p} kind={kind} fix={threadId !== null && !submit ? askToFix : null} />
        ))}
      </AppSurface>
      {viewer}
    </EnvContext.Provider>
  );
}

function ConfirmBar({ pending, app, onSend, onCancel }: { pending: Pending; app: string; onSend: () => void; onCancel: () => void }) {
  const [armed, setArmed] = useState(false);
  const sendRef = useRef<HTMLButtonElement | null>(null);
  // Send wakes once the button has held still for ARM_MS inside the card: a layout shift there puts
  // it back to sleep, so it can't be slid under a click on its way. Scrolling moves the whole card
  // and doesn't count, so the button never goes dim while the person scrolls to it. The position is
  // watched every frame only until Send wakes (and never while the tab is hidden); after that a
  // resize of the card or the button, the pointer reaching the button and the click itself check it
  // again, and any change puts Send back to sleep for another ARM_MS.
  const settledAt = useRef(pending.at);
  const recheck = useRef<() => boolean>(() => false);
  useEffect(() => {
    setArmed(false);
    settledAt.current = pending.at;
    let last = "";
    let frame = 0;
    const where = () => {
      const btn = sendRef.current;
      const host = btn?.closest("[data-iris-root]");
      const r = btn?.getBoundingClientRect();
      const h = host?.getBoundingClientRect();
      return r && h ? `${Math.round(r.left - h.left)},${Math.round(r.top - h.top)}` : "";
    };
    /** True when the button is where it was; otherwise notes the move and puts Send to sleep. */
    const still = () => {
      const now = where();
      if (now === last) return true;
      last = now;
      settledAt.current = Math.max(settledAt.current, performance.now());
      setArmed(false);
      return false;
    };
    const tick = () => {
      frame = 0;
      if (document.hidden) return;
      if (still() && performance.now() - settledAt.current >= ARM_MS) return setArmed(true);
      frame = requestAnimationFrame(tick);
    };
    const watch = () => {
      if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const wake = () => {
      if (!still()) watch();
    };
    recheck.current = () => {
      wake();
      return performance.now() - settledAt.current >= ARM_MS;
    };
    // A hidden tab may have moved anything: coming back counts as a fresh layout.
    const onVisible = () => {
      if (document.hidden) return;
      settledAt.current = Math.max(settledAt.current, performance.now());
      setArmed(false);
      watch();
    };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(wake);
    const btn = sendRef.current;
    const host = btn?.closest("[data-iris-root]");
    if (ro && btn) ro.observe(btn);
    if (ro && host) ro.observe(host);
    document.addEventListener("visibilitychange", onVisible);
    watch();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro?.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
      recheck.current = () => false;
    };
  }, [pending]);
  const send = () => {
    if (recheck.current()) onSend();
  };
  const what = pending.kind === "submit" ? `This ${app} wants to send this answer` : `This ${app} wants to send this message as you`;
  return (
    <div role="group" aria-label={what} className="iris-confirm mt-1.5 rounded-[12px] bg-muted/50 px-3 py-2.5 text-[13px] ring-1 ring-border">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Glyph name="shield-check" size={13} className="shrink-0" />
        {what}
      </div>
      <div className="mt-1.5 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-card px-2.5 py-1.5 ring-1 ring-border [overflow-wrap:anywhere]">{pending.text}</div>
      <div className="mt-2 flex justify-end gap-1.5">
        <button type="button" onClick={onCancel} className="inline-flex h-8 items-center rounded-full px-3.5 text-[13px] font-medium text-muted-foreground ring-1 ring-border hover:bg-state-hover hover:text-foreground">
          Don't send
        </button>
        <button ref={sendRef} type="button" disabled={!armed} onClick={send} onPointerEnter={() => recheck.current()} onPointerDown={() => recheck.current()} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background hover:opacity-90 disabled:opacity-45">
          <Glyph name="send" size={13} />
          Send
        </button>
      </div>
    </div>
  );
}

function addError(list: AppProblem[], p: AppProblem): AppProblem[] {
  if (list.some((x) => x.message === p.message && x.line === p.line) || list.length >= 3) return list;
  return [...list, p];
}

function AppError({ problem, kind, fix }: { problem: AppProblem; kind: AppKind; fix: ((text: string) => void) | null }) {
  const what = kind === "react" ? "Your Iris React app" : "Your Iris app";
  return (
    <div role="alert" className="iris-error my-1 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-xs text-foreground">
      <span className="mt-0.5 size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden />
      <span className="min-w-0 flex-1 break-words">
        {problem.message}
        {problem.line ? <span className="text-muted-foreground"> (line {problem.line})</span> : null}
      </span>
      {fix ? (
        <button type="button" className="shrink-0 font-medium text-foreground underline-offset-2 hover:underline" onClick={() => fix(`${what} has an error${problem.line ? ` at line ${problem.line}` : ""}: ${problem.message}. Please fix it.`)}>
          Ask to fix
        </button>
      ) : null}
    </div>
  );
}
