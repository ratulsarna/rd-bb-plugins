import {
  Markdown, experimental_FilePreview as FilePreview, experimental_WideBlock as WideBlock,
  experimental_copyToClipboard, experimental_useExperiment, useBbNavigate, useRpc,
  type ExperimentalCodeFenceRendererProps, type PluginFileOpenerProps, type PluginMessageDirectiveProps,
} from "@get-bb/plugin-sdk/app";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fenceKey } from "../core/cards";
import { DOCUMENT_OPENER, shortHash } from "../core/file-view";
import { LruMap } from "../core/lru";
import type { DocumentRequest, DocumentResult, DocumentTarget } from "../shared/documents";
import type { RpcContract } from "../shared/rpc";
import { DocumentFrame, PageSpace } from "./document-frame";
import { FRAME_MIN_HEIGHT, FRAME_MAX_HEIGHT } from "./document-source";
import { useFrameReady } from "./timers";
import { Glyph } from "./views/kit";

const button = "iris-hit flex items-center justify-center rounded-md px-2 py-1.5 text-muted-foreground hover:bg-state-hover hover:text-foreground";
const storagePrefix = "$BB_THREAD_STORAGE/";
const useEmbedAssets = () => experimental_useExperiment("inlineVisEmbedAssets");

function Deferred({ id, requested, children }: { id: string; requested: number | null; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const ready = useFrameReady(host);
  return (
    <div ref={host} className="my-2 min-w-0">
      {ready ? children : <PageSpace id={id} requested={requested} />}
    </div>
  );
}

export function DocumentFence({ code, language, status, index, message, Original }: ExperimentalCodeFenceRendererProps) {
  const [shown, show] = useState(false);
  if (status === "streaming") return <div role="status" className="my-2 text-xs text-muted-foreground">Writing visualization…</div>;
  if (status === "unclosed" || !code.trim()) return <Original />;
  const id = fenceKey(message.id, language, index);
  const label = shown ? "Hide source" : "Show source";
  const tools = (
    <button type="button" aria-label={label} title={label} aria-pressed={shown} className={button} onClick={() => show(!shown)}>
      <Glyph name="code" size={14} />
    </button>
  );
  return (
    <>
      <Deferred id={id} requested={null}>
        <WideBlock fit="fill">
          <DocumentFrame title={language} content={code} baseHref={new URL("/", location.href).href} inline={{ id, requested: null, tools }} />
        </WideBlock>
      </Deferred>
      {shown && <Original />}
    </>
  );
}

type Preview = Exclude<DocumentResult, { kind: "not-found" }>;
const cacheBytes = 8 * 1024 * 1024;
const cached = new LruMap<string, Preview>(8, cacheBytes);
const expanded = new LruMap<string, true>(200);

function MarkdownPreview({ id, data, threadId, height, open }: {
  id: string; data: Extract<Preview, { kind: "markdown" }>; threadId: string; height: number; open: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(() => expanded.has(id));
  const [tall, setTall] = useState<boolean | null>(null);
  const [copy, setCopy] = useState("Copy Markdown");
  const file = data.target.path;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setTall(el.getBoundingClientRect().height > height + 64));
    observer.observe(el);
    return () => observer.disconnect();
  }, [height]);
  useEffect(() => {
    if (copy === "Copy Markdown") return;
    const timer = setTimeout(() => setCopy("Copy Markdown"), 1800);
    return () => clearTimeout(timer);
  }, [copy]);
  const clipped = !full && tall !== false;
  return (
    <section aria-label={file} className="overflow-hidden rounded-lg border border-border bg-background">
      <header className="flex items-center gap-1 border-b border-border py-1 pl-3 pr-1">
        <Glyph name="file-text" size={15} />
        <span className="min-w-0 flex-1 truncate text-xs font-medium" title={file}>{file}</span>
        <button className={button} type="button" aria-label={copy} title={copy} onClick={async () => {
          const ok = await experimental_copyToClipboard({ text: data.content }).catch(() => false);
          setCopy(ok ? "Copied" : "Copy failed");
        }}>
          <Glyph name={copy === "Copied" ? "check" : copy === "Copy failed" ? "alert-circle" : "copy"} size={14} />
        </button>
        {open}
      </header>
      <div className="relative overflow-hidden" style={clipped ? { maxHeight: height } : undefined}>
        <div ref={box} className="px-4 py-3">
          <Markdown content={data.content} experimental_document={{ threadId, rootPath: data.rootPath, target: data.target }} />
        </div>
        {clipped && tall && <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-background to-transparent" />}
      </div>
      {tall && <button type="button" aria-expanded={full} className="w-full border-t border-border py-2 text-xs text-muted-foreground hover:text-foreground" onClick={() => {
        if (full) expanded.delete(id);
        else expanded.set(id, true);
        setFull(!full);
      }}>{full ? "Show less" : "Show more"}</button>}
    </section>
  );
}

function FilePreviewBody({ id, request, requested }: { id: string; request: DocumentRequest; requested: number | null }) {
  const rpc = useRpc<RpcContract>();
  const navigate = useBbNavigate();
  const { threadId, source, file, embedAssets } = request;
  const [data, setData] = useState(() => cached.get(id));
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    rpc.call("document_preview", { threadId, source, file, embedAssets }).then((result) => {
      if (!live) return;
      if (result.kind === "not-found") {
        cached.delete(id);
        setData(undefined);
        setError(`Preview file not found: ${file}`);
        return;
      }
      setError("");
      setData(result);
      const weight = result.content.length * 2;
      if (weight <= cacheBytes) {
        cached.set(id, result);
        cached.setWeight(id, weight);
      } else cached.delete(id);
    }, (reason) => {
      if (!live) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { live = false; };
  }, [rpc, threadId, source, file, embedAssets, id, attempt]);

  const warning = error && (
    <div role="alert" className="flex items-center gap-3 rounded-md bg-muted px-3 py-2 text-xs">
      <span>{data && "Showing the last preview. "}{error}</span>
      <button type="button" className="underline" onClick={() => { setError(""); retry(attempt + 1); }}>Retry</button>
    </div>
  );
  if (!data) return warning || <PageSpace id={id} requested={requested} label={`Loading preview ${file}`} />;
  const open = () => navigate.experimental_openFilePreview({
    target: data.target, location: null, ...(data.kind === "html" ? { opener: DOCUMENT_OPENER } : {}),
  });
  const action = {
    title: "Open in sidebar", "aria-label": "Open in sidebar", className: button, children: <Glyph name="panel-right-open" size={14} />,
  };
  if (data.kind === "markdown") {
    return <>{warning}<MarkdownPreview id={id} data={data} threadId={threadId} height={requested ?? 256} open={<button type="button" {...action} onClick={open} />} /></>;
  }
  const tools = <a {...action} href={data.url} target="_blank" rel="noopener noreferrer" onClick={(event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (open()) event.preventDefault();
  }} />;
  return (
    <>{warning}
      <WideBlock fit="fill">
        <DocumentFrame key={data.hash} title={`Preview: ${file}`} content={data.content} baseHref={new URL(data.url, location.href).href} inline={{ id, requested, tools }} />
      </WideBlock>
    </>
  );
}

export function DocumentDirective({ attributes, message }: PluginMessageDirectiveProps) {
  const embedAssets = useEmbedAssets();
  const path = attributes.file?.trim() ?? "";
  const storage = path.startsWith(storagePrefix);
  const file = storage ? path.slice(storagePrefix.length) : path;
  const source = attributes.source?.trim() ?? (storage ? "thread-storage" : "workspace");
  const height = attributes.height?.trim();
  const requested = height ? Number(height) : null;
  if (!file) return <div role="alert">Choose an HTML or Markdown file to preview.</div>;
  if ((source !== "workspace" && source !== "thread-storage") || (storage && source === "workspace")) {
    return <div role="alert">Use a workspace or thread-storage path with its matching source.</div>;
  }
  if (height && (!/^\d+$/.test(height) || Number(height) < FRAME_MIN_HEIGHT || Number(height) > FRAME_MAX_HEIGHT)) {
    return <div role="alert">Preview height must be a whole number from {FRAME_MIN_HEIGHT} to {FRAME_MAX_HEIGHT} pixels.</div>;
  }
  const request = { threadId: message.threadId, source, file, embedAssets } satisfies DocumentRequest;
  const id = JSON.stringify([message.id, request]);
  return (
    <Deferred key={id} id={id} requested={requested}>
      <FilePreviewBody id={id} request={request} requested={requested} />
    </Deferred>
  );
}

function SidebarFrame({ target, content, url }: { target: DocumentTarget; content: string; url: string }) {
  const rpc = useRpc<RpcContract>();
  const embed = useEmbedAssets();
  const [page, setPage] = useState<string>();
  useEffect(() => {
    if (!embed) return;
    let live = true;
    rpc.call("document_assets", { target, content }).then(
      (result) => { if (live) setPage(result.content); },
      () => { if (live) setPage(content); },
    );
    return () => { live = false; };
  }, [rpc, embed, target, content]);
  const source = embed ? page : content;
  return source === undefined ? null : <DocumentFrame title={`Preview: ${target.path}`} content={source} baseHref={url} />;
}

export function DocumentOpener({ path, source, Original }: PluginFileOpenerProps) {
  const { kind, environmentId, threadId, experimental_hostId } = source;
  const target = useMemo<DocumentTarget | null>(() => {
    if (experimental_hostId || !/\.html?$/i.test(path)) return null;
    if (kind === "workspace" && environmentId) return { kind, environmentId, path };
    if (kind === "thread-storage" && threadId) return { kind, threadId, path };
    return null;
  }, [kind, environmentId, threadId, experimental_hostId, path]);
  if (!target) return <Original />;
  return <FilePreview target={target} renderPreview={({ content, url }) =>
    <SidebarFrame key={url + shortHash(content)} target={target} content={content} url={url} />
  } />;
}
