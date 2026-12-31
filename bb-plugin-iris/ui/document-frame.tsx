import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { shortHash } from "../core/file-view";
import { LruMap } from "../core/lru";
import { AppSurface, exitFullscreen, fullscreenSurface } from "./app-surface";
import { appFontCss } from "./document-font";
import { clampFrameHeight, frameDocument, frameHeight, frameResult, frameTheme, frameThemeMessage, readFrameContentHeight, readFrameLinkRequest } from "./document-source";
import { onThemeChange } from "./palette";

const heightKey = "iris.preview-heights.v1";
const heights = new LruMap<string, number>(200);
try {
  const saved: unknown = JSON.parse(localStorage.getItem(heightKey) ?? "[]");
  if (Array.isArray(saved)) {
    for (const entry of saved.slice(-200)) {
      if (Array.isArray(entry) && typeof entry[0] === "string" && Number.isFinite(entry[1])) heights.set(entry[0], entry[1]);
    }
  }
} catch {}

let pendingWrite: ReturnType<typeof setTimeout> | undefined;
function remember(key: string, height: number) {
  if (height === heights.peek(key)) return;
  heights.set(key, height);
  if (pendingWrite !== undefined) return;
  pendingWrite = setTimeout(() => {
    pendingWrite = undefined;
    try {
      localStorage.setItem(heightKey, JSON.stringify(Array.from(heights.keys(), (id) => [id, heights.peek(id)])));
    } catch {}
  }, 350);
}

export function PageSpace({ id, requested, label }: { id: string; requested: number | null; label?: string }) {
  const height = frameHeight({ requested, contentHeight: undefined, remembered: heights.get(shortHash(id)) });
  return <div data-iris-preview-placeholder="" aria-busy="true" role={label ? "status" : undefined} aria-label={label} style={{ height }} />;
}

type Page = { title: string; content: string; baseHref: string };
type Inline = { id: string; requested: number | null; tools: ReactNode };

function readTheme() {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const dark = root.classList.contains("dark") || style.colorScheme === "dark";
  return frameTheme(dark ? "dark" : "light", (key) => style.getPropertyValue(key));
}

function sendTheme(frame: HTMLIFrameElement | null) {
  if (!frame) return;
  const theme = readTheme();
  frame.style.colorScheme = theme.appearance;
  frame.contentWindow?.postMessage(frameThemeMessage(theme), "*");
}

export function DocumentFrame({ title, content, baseHref, inline }: Page & { inline?: Inline }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const id = inline && shortHash(inline.id);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => onThemeChange(() => sendTheme(frame.current)), []);

  const [doc, setDoc] = useState<string>();
  useEffect(() => {
    let live = true;
    void appFontCss().then((fontCss) => {
      if (live) setDoc(frameDocument(content, { theme: readTheme(), baseHref, fontCss }));
    });
    return () => { live = false; };
  }, [content, baseHref]);

  useLayoutEffect(() => {
    const receive = (event: MessageEvent) => {
      const el = frame.current;
      if (!el || event.source !== el.contentWindow) return;
      if (event.data?.method === "iris/close-preview") return exitFullscreen(el);
      const reported = readFrameContentHeight(event.data);
      if (reported !== undefined) {
        if (id && !fullscreenSurface(el)) {
          const next = clampFrameHeight(reported);
          setHeight(next);
          remember(id, next);
        }
        return;
      }
      const link = readFrameLinkRequest(event.data);
      if (!link || document.activeElement !== el || navigator.userActivation?.isActive === false) return;
      window.open(link.url, "_blank", "noopener,noreferrer");
      el.contentWindow?.postMessage(frameResult(link.id), "*");
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [id]);

  if (doc === undefined) return inline ? <PageSpace {...inline} /> : null;
  const pixels = inline ? frameHeight({ requested: inline.requested, contentHeight: height, remembered: id ? heights.peek(id) : undefined }) : "100%";
  const iframe = (
    <iframe
      ref={frame}
      title={title}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      srcDoc={doc}
      onLoad={(event) => sendTheme(event.currentTarget)}
      className="block w-full border-0"
      style={{ height: pixels, colorScheme: "light" }}
    />
  );
  return inline ? (
    <div data-iris-root="" data-iris-preview="">
      <AppSurface app={iframe} previewTools={inline.tools} />
    </div>
  ) : iframe;
}
