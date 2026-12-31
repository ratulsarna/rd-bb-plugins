// AppPreview (chunk "apps"): a running web app in the card at phone, tablet and desktop size.
// The page is code nobody reviewed, so: nothing loads until the person asks, core/preview.ts
// decides which address may load from here, the frame keeps the fewest rights a dev server works
// with, and there is no bridge: this view listens to no message from the page and sends it none.

import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { Chip, Glyph, InlineError, OpenImageCorner, Shimmer, chunkEntryUrl, cn, imageError, num, str, useEnv, useLoadedImages, useRovingGroup, useWidth } from "@iris/ui";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isPendingValue } from "../../core/evaluate";
import { type PreviewDevice, type PreviewLook, PREVIEW_ALLOW, PREVIEW_DEVICES, PREVIEW_SANDBOX, isLoopback, pathOf, placeFor, previewDevice, previewScale, readAddress, startAt, withPath } from "../../core/preview";
import type { RpcContract } from "../../shared/rpc";
import type { ViewProps } from "../../ui/render";
import { FOCUS } from "../agents-kit";

const SLOW_MS = 15_000;
const LOOK_MS = 6_000;
const DEVICES = Object.keys(PREVIEW_DEVICES) as PreviewDevice[];
const ICON = `iris-hit grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-state-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-45 ${FOCUS}`;
const PILL = `iris-hit inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium ${FOCUS}`;

/** Where Iris's own files come from: bb's server, whatever the page around us is called. */
function serverUrl(): string | null {
  try {
    return chunkEntryUrl("apps");
  } catch {
    return null;
  }
}

const Scale = createContext(1);

type Phase =
  | { kind: "idle" }
  | { kind: "asking" }
  /** n remounts the frame, which is what reload means here. frames: false never gets this far. */
  | { kind: "frame"; url: URL; n: number; sure: boolean }
  | { kind: "stopped"; url: URL; message: string };

export function AppPreviewView({ props }: ViewProps) {
  const env = useEnv();
  const navigate = useBbNavigate();
  const rpc = useRpc<RpcContract>();
  const { threadId } = env;
  const pending = [props.url, props.remoteUrl, props.path].some(isPendingValue);
  const [threadHere, setThreadHere] = useState<boolean | null>(null);
  const [ownPort, setOwnPort] = useState(false);
  const [device, setDevice] = useState<PreviewDevice>(() => previewDevice(props.device));
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [box, width] = useWidth<HTMLDivElement>();
  const shot = str(props.shot) ?? "";
  const still = useLoadedImages(shot ? [shot] : [])[0];
  const server = useMemo(serverUrl, []);
  const page = typeof location === "undefined" ? "" : location.href;
  const sample = !threadId;
  // On the website and in the gallery nothing is framed, so the address reads as it would at home.
  const place = useMemo(() => placeFor({ url: props.url, remoteUrl: props.remoteUrl }, sample ? { page: "http://localhost:1" } : { page, server, threadHere }), [props.url, props.remoteUrl, sample, page, server, threadHere]);
  const target = place.ok ? place.url.href : null;
  const start = useMemo(() => (place.ok ? startAt(place.url, props.path) : null), [target, props.path]);
  const [path, setPath] = useState<string | null>(null);
  const field = path ?? (start ? pathOf(start) : "");
  const run = useRef(0);

  const look = (url: string, load: boolean): Promise<PreviewLook | null> => {
    if (!threadId) return Promise.resolve(null);
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), LOOK_MS));
    const ask = rpc.call("preview_look", { threadId, url, page: new URL(page).origin, load }).then((r) => (r && typeof r === "object" && "own" in r ? r : null)).catch(() => null);
    return Promise.race([ask, timeout]);
  };
  const looked = useRef(look);
  looked.current = look;

  // Which machine the thread works on, and whether this is bb's own address: known before the person is offered anything.
  useEffect(() => {
    setOwnPort(false);
    if (!target || env.streaming) return;
    let live = true;
    void looked.current(target, false).then((r) => {
      if (!live || !r) return;
      if (r.sameMachine !== null) setThreadHere(r.sameMachine);
      setOwnPort(r.own);
    });
    return () => {
      live = false;
    };
  }, [target, env.streaming, threadId]);

  // The person said yes to one address. If the block now names another server, that yes is spent.
  const agreed = place.ok && !ownPort && (phase.kind === "frame" || phase.kind === "stopped") && phase.url.origin === place.url.origin;
  const now: Phase = agreed || phase.kind === "asking" ? phase : { kind: "idle" };

  const go = async (to: string) => {
    if (!place.ok || ownPort || sample) return;
    const url = withPath(place.url, to);
    setPath(pathOf(url));
    const mine = ++run.current;
    setPhase({ kind: "asking" });
    const seen = isLoopback(url.hostname) ? await looked.current(url.href, true) : null;
    if (mine !== run.current) return;
    if (seen?.sameMachine === false && isLoopback(url.hostname)) {
      setThreadHere(false);
      return setPhase({ kind: "idle" });
    }
    if (seen?.own) {
      setOwnPort(true);
      return setPhase({ kind: "idle" });
    }
    if (seen?.answers === false) return setPhase({ kind: "stopped", url, message: `Nothing answers at ${url.host}. The server may have stopped, or not started yet.` });
    if (seen?.frames === false) return setPhase({ kind: "stopped", url, message: `${url.host} refuses to be shown inside another page. It works in a tab of its own.` });
    setPhase({ kind: "frame", url, n: mine, sure: seen?.frames === true });
  };

  if (pending) return <Shimmer className="h-64 w-full" />;
  if (!place.ok && place.why === "wrong") return <InlineError error={new Error(place.message)} context="<AppPreview>" />;

  const title = str(props.title);
  const maxHeight = Math.max(240, Math.min(1000, num(props.height) ?? 620));
  const spec = PREVIEW_DEVICES[device];
  const pad = width >= 480 ? 16 : 0;
  const scale = previewScale(device, Math.max(0, width - pad * 2), maxHeight);
  const refused = !place.ok ? place.message : ownPort ? `${place.url.host} is bb itself, which is never shown inside a card.` : null;
  // An address that can't load from here is still shown, to be read.
  const named = place.ok ? place.url : [props.url, props.remoteUrl].map((u) => readAddress(u)).find((a) => a.ok);
  const written = named instanceof URL ? named.host : named?.ok ? named.url.host : "No address";
  const at = place.ok ? withPath(place.url, field) : null;
  const openTab = at && !refused ? () => navigate.openUrl(at.href) : null;

  let stage: ReactNode;
  if (width === 0) stage = <div style={{ height: 240 }} />;
  else if (refused) stage = <Message icon="monitor-off">{refused}</Message>;
  else if (sample)
    stage = (
      <Screen device={device} scale={scale} pad={pad}>
        <StandIn device={device} />
      </Screen>
    );
  else if (now.kind === "stopped")
    stage = (
      <Message icon="monitor-off" action={<TabButton onClick={() => navigate.openUrl(now.url.href)} />}>
        {now.message}
      </Message>
    );
  else if (now.kind === "frame")
    stage = (
      <Screen device={device} scale={scale} pad={pad}>
        <Framed key={now.n} url={now.url} title={title ?? `${now.url.host} preview`} width={spec.width} height={spec.height} onOwn={() => setPhase({ kind: "stopped", url: now.url, message: "The page moved to bb's own address, so it was closed." })} />
      </Screen>
    );
  else {
    const button = (
      <button type="button" disabled={now.kind === "asking"} onClick={() => void go(field)} className={cn(PILL, "max-w-full bg-foreground text-background hover:opacity-90 disabled:opacity-45")}>
        <Glyph name={now.kind === "asking" ? "timer" : "play"} size={13} />
        <span className="min-w-0 truncate">{now.kind === "asking" ? "Looking for the server" : `Load ${place.ok ? place.url.host : ""}`}</span>
      </button>
    );
    stage =
      shot && still?.status === "ok" ? (
        <Screen device={device} scale={scale} pad={pad}>
          <img src={still.url} alt={`A still of ${title ?? "the app"}`} className="absolute inset-0 size-full object-cover object-top" />
          <span className="absolute inset-x-0 bottom-3 flex justify-center" style={{ padding: "0 48px" }}>{button}</span>
          <OpenImageCorner image={{ src: shot, alt: title ?? "The app", caption: title }} />
        </Screen>
      ) : (
        <Message icon="app-window" action={button}>
          {shot && still?.status === "error" ? `${imageError(shot, still.error)}. ` : ""}The page runs in this card once you load it.
        </Message>
      );
  }

  return (
    <div ref={box} className="min-w-0">
      {title || sample ? (
        <div className="mb-2 flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1 text-[13.5px] font-semibold [overflow-wrap:anywhere]">{title}</div>
          {sample ? <Chip>Sample</Chip> : null}
        </div>
      ) : null}
      <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
        <form
          className="flex h-8 min-w-0 flex-1 items-center rounded-full bg-muted/60 pl-3 pr-1 text-[13px] ring-1 ring-border focus-within:ring-foreground/30"
          style={{ flexBasis: 220 }}
          onSubmit={(e) => {
            e.preventDefault();
            void go(field);
          }}
        >
          <span className="shrink-0 text-muted-foreground" style={{ maxWidth: "60%", overflowWrap: "anywhere" }}>
            {written}
          </span>
          <input value={field} onChange={(e) => setPath(e.target.value)} disabled={sample || !!refused} aria-label="Path" spellCheck={false} autoCapitalize="off" autoCorrect="off" className="min-w-0 flex-1 bg-transparent px-0.5 outline-none disabled:opacity-45" />
        </form>
        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" className={ICON} disabled={now.kind !== "frame" && now.kind !== "stopped"} onClick={() => void go(field)} aria-label="Reload" title="Reload">
            <Glyph name="rotate-cw" size={15} />
          </button>
          <button type="button" className={ICON} disabled={!openTab || sample} onClick={() => openTab?.()} aria-label="Open in a tab" title={at ? `Open ${at.href}` : "Open in a tab"}>
            <Glyph name="arrow-up-right" size={15} />
          </button>
        </div>
        <Devices value={device} onChange={setDevice} icons={width >= 620} />
      </div>
      <div className="min-w-0 overflow-hidden rounded-[10px] bg-muted/40 ring-1 ring-border">{stage}</div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
        <span>
          {spec.width} x {spec.height}
          {scale < 0.995 ? `, shown at ${Math.round(scale * 100)}%` : ""}
        </span>
        {place.ok && place.remote ? <span>Shared address</span> : null}
        {now.kind === "frame" && !now.sure ? <span>Blank? The page may refuse to be shown here. Open it in a tab.</span> : null}
      </div>
    </div>
  );
}

function Devices({ value, onChange, icons }: { value: PreviewDevice; onChange: (d: PreviewDevice) => void; icons: boolean }) {
  const roving = useRovingGroup({ count: DEVICES.length, active: DEVICES.indexOf(value), onMove: (k) => onChange(DEVICES[k]) });
  return (
    <div role="radiogroup" aria-label="Screen size" {...roving.group} className="inline-flex shrink-0 gap-0.5 rounded-full bg-muted/70 p-0.5">
      {DEVICES.map((d, k) => {
        const on = d === value;
        return (
          <button key={d} type="button" role="radio" aria-checked={on} {...roving.item(k)} onClick={() => onChange(d)} className={cn("iris-hit inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[13px]", FOCUS, on ? "bg-card font-medium text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-muted-foreground hover:text-foreground")}>
            {icons ? <Glyph name={PREVIEW_DEVICES[d].icon} size={14} /> : null}
            {PREVIEW_DEVICES[d].label}
          </button>
        );
      })}
    </div>
  );
}

/** The device's page at its own size, scaled into the card. */
function Screen({ device, scale, pad, children }: { device: PreviewDevice; scale: number; pad: number; children: ReactNode }) {
  const { width, height } = PREVIEW_DEVICES[device];
  return (
    <div className="flex justify-center" style={{ padding: pad ? `${pad}px 0` : 0 }}>
      <div className="relative overflow-hidden bg-card" style={{ width: width * scale, height: height * scale, borderRadius: pad ? 8 : 0, boxShadow: "0 0 0 1px var(--border)" }}>
        <Scale.Provider value={scale}>{children}</Scale.Provider>
      </div>
    </div>
  );
}

/** Lays its content out at the device's real pixels and scales the result. */
function Actual({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  const scale = useContext(Scale);
  return (
    <div className="absolute left-0 top-0" style={{ width, height, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
      {children}
    </div>
  );
}

function Framed({ url, title, width, height, onOwn }: { url: URL; title: string; width: number; height: number; onOwn: () => void }) {
  const holder = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<"loading" | "slow" | "loaded">("loading");
  const own = useRef(onOwn);
  own.current = onOwn;
  useEffect(() => {
    if (state !== "loading") return;
    const t = setTimeout(() => setState("slow"), SLOW_MS);
    return () => clearTimeout(t);
  }, [state]);
  const { href } = url;
  // Made by hand so that every limit is on the frame before it has an address. React leaves out
  // attributes it doesn't know, and credentialless is one in some of its versions.
  useEffect(() => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", PREVIEW_SANDBOX);
    frame.setAttribute("allow", PREVIEW_ALLOW);
    frame.setAttribute("referrerpolicy", "no-referrer");
    // Where the browser knows it: no cookies or storage of this person's go in, and none stay behind.
    // It matters most on localhost, where every port shares one set of cookies.
    frame.setAttribute("credentialless", "");
    frame.title = title;
    frame.className = "block size-full border-0";
    frame.style.background = "#fff";
    frame.style.colorScheme = "normal";
    frame.addEventListener("load", () => {
      setState("loaded");
      // Another origin's document can't be read. One that can is bb's own: the page sent itself there, and out it goes.
      let readable = false;
      try {
        const doc = frame.contentDocument;
        readable = !!doc && doc.URL !== "about:blank";
      } catch {
        readable = false;
      }
      if (readable) own.current();
    });
    frame.src = href;
    holder.current?.append(frame);
    return () => frame.remove();
  }, [href, title]);
  return (
    <>
      <Actual width={width} height={height}>
        <div ref={holder} className="size-full" />
      </Actual>
      {state === "loaded" ? null : state === "loading" ? (
        <div className="pointer-events-none absolute inset-0">
          <Shimmer className="size-full rounded-none" />
        </div>
      ) : (
        <div role="status" className="absolute inset-x-0 top-0 bg-card px-3 py-2 text-[13px] text-muted-foreground">
          {url.host} has not finished loading after 15 seconds. Reload it, or open it in a tab.
        </div>
      )}
    </>
  );
}

function TabButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn(PILL, "ring-1 ring-border hover:bg-state-hover")}>
      <Glyph name="arrow-up-right" size={13} />
      Open in a tab
    </button>
  );
}

function Message({ icon, children, action }: { icon: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="flex flex-col items-center justify-center gap-3 px-5 text-center text-[13px] text-muted-foreground" style={{ minHeight: 240, paddingBlock: 40 }}>
      <Glyph name={icon} size={20} />
      <p className="max-w-md [overflow-wrap:anywhere]">{children}</p>
      {action}
    </div>
  );
}

const ORDERS = [
  ["Linen notebook", "Packed"],
  ["Desk lamp", "Shipped"],
  ["Canvas tote", "Shipped"],
  ["Ceramic mug", "Delivered"],
  ["Wall clock", "Delivered"],
  ["Pencil set", "Delivered"],
  ["Reading stand", "Delivered"],
];

/** What the website and the gallery show instead of a running app: a small shop's orders, laid out for each size. */
function StandIn({ device }: { device: PreviewDevice }) {
  const { width, height } = PREVIEW_DEVICES[device];
  const side = device === "desktop";
  const cards = device !== "phone";
  return (
    <Actual width={width} height={height}>
      <div aria-label="A sample app" role="img" className="flex size-full bg-card text-foreground">
        {side ? (
          <div className="flex shrink-0 flex-col gap-1 border-r border-border p-5 text-[15px]" style={{ width: 220 }}>
            <span className="mb-4 text-[17px] font-semibold">Corner Shop</span>
            {["Orders", "Products", "Customers", "Settings"].map((n, k) => (
              <span key={n} className={cn("rounded-lg px-3 py-2", k === 0 ? "bg-muted font-medium" : "text-muted-foreground")}>
                {n}
              </span>
            ))}
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-5" style={{ padding: side ? 32 : 24 }}>
          {side ? null : <span className="text-[17px] font-semibold">Corner Shop</span>}
          <div className="flex items-center justify-between">
            <span className="text-[26px] font-semibold tracking-[-0.02em]">Orders</span>
            <span className="rounded-full bg-foreground px-4 py-2 text-[15px] font-medium text-background">New order</span>
          </div>
          {cards ? (
            <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
              {[["Today", "18"], ["To pack", "4"], ["Returns", "1"]].map(([l, v]) => (
                <div key={l} className="rounded-xl p-4 ring-1 ring-border">
                  <div className="text-[14px] text-muted-foreground">{l}</div>
                  <div className="text-[26px] font-semibold tabular-nums">{v}</div>
                </div>
              ))}
            </div>
          ) : null}
          <div className="divide-y divide-border rounded-xl ring-1 ring-border">
            {ORDERS.map(([name, state], k) => (
              <div key={name} className="flex items-center gap-4 px-4 text-[15px]" style={{ height: 62 }}>
                <span className="size-9 shrink-0 rounded-lg bg-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{name}</span>
                  <span className="block text-[13px] text-muted-foreground">Order {1048 - k}</span>
                </span>
                <span className="text-[14px] text-muted-foreground">{state}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Actual>
  );
}
