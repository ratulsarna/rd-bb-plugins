// Iris under bb's "Open with": a data file drawn as the card that reads it (DataGrid for CSV, TSV
// and JSON Lines, Waterfall for HAR, Flamegraph for .cpuprofile, Coverage for lcov.info, Json for
// JSON) and a .iris file drawn as its own card, following the file. bb's preview stays the default
// (server/openers.ts); a file too large to draw says its size and offers bb's preview.
import { useRpc, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { VIEWER_LIMIT, tooLargeText, viewerKind, viewerPath, viewerSource, type ViewerKind } from "../core/file-view";
import type { RpcContract } from "../shared/rpc";
import { IrisBlock } from "./block";
import { shortHash, useFileCard } from "./file-card";
import { Glyph } from "./views/kit";

type SizeState = { status: "loading" } | { status: "ok"; size: number | null } | { status: "error"; error: string };

/** The file's size in bytes, from a one-byte range read of its stream URL; null when bb doesn't say. */
async function fileSize(url: string): Promise<number | null> {
  if (url.startsWith("data:")) {
    const comma = url.indexOf(",");
    return Math.floor(((url.length - comma - 1) * 3) / 4);
  }
  const r = await fetch(url, { headers: { range: "bytes=0-0" }, credentials: "same-origin" });
  if (r.status === 404) throw new Error("file not found");
  if (!r.ok) throw new Error(`bb answered ${r.status}`);
  void r.body?.cancel();
  const total = /\/(\d+)$/.exec(r.headers.get("content-range") ?? "")?.[1] ?? (r.status === 200 ? r.headers.get("content-length") : null);
  const n = total ? Number(total) : NaN;
  return Number.isFinite(n) ? n : null;
}

function useFileSize(threadId: string, file: string): SizeState {
  const rpc = useRpc<RpcContract>();
  const [state, setState] = useState<SizeState>({ status: "loading" });
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    rpc
      .call("file_url", { threadId, path: file })
      .then(async (r) => {
        if (!r.ok) return { status: "error", error: r.error } as const;
        const url = /^(data:|blob:|https?:)/.test(r.url) ? r.url : new URL(r.url, import.meta.url).href;
        return { status: "ok", size: await fileSize(url) } as const;
      })
      .catch((e: unknown) => ({ status: "error", error: e instanceof Error ? e.message : String(e) }) as const)
      .then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, [rpc, threadId, file]);
  return state;
}

/** The fileOpener slot. */
export function IrisFileOpener({ path, source, Original }: PluginFileOpenerProps) {
  const [preview, setPreview] = useState(false);
  const kind = viewerKind(path);
  const file = viewerPath(path, source);
  if (preview || !kind) return <Original />;
  return <FileView path={path} file={file} threadId={source.threadId} kind={kind} onPreview={() => setPreview(true)} />;
}

export function FileView({ path, file, threadId, kind, onPreview }: { path: string; file: string | null; threadId: string | null; kind: ViewerKind; onPreview?: () => void }) {
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1) || path;
  return (
    <div data-iris-root="" className="iris-file-view flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate" title={path}>
          {name}
        </span>
        {onPreview ? (
          <button type="button" onClick={onPreview} className="iris-hit inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-state-hover hover:text-foreground">
            <Glyph name="file-text" size={12} />
            bb's preview
          </button>
        ) : null}
      </div>
      {file && threadId ? <Sized file={file} name={name} threadId={threadId} kind={kind} onPreview={onPreview} /> : <Notice text="Iris opens files that belong to a thread: its workspace or its thread storage. Open this one in bb's preview." onPreview={onPreview} />}
    </div>
  );
}

function Notice({ text, onPreview }: { text: string; onPreview?: () => void }) {
  return (
    <div className="flex flex-1 items-start justify-center p-6">
      <div className="flex max-w-[28rem] flex-col items-start gap-3 rounded-lg bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
        <p>{text}</p>
        {onPreview ? (
          <button type="button" onClick={onPreview} className="rounded-md bg-card px-2.5 py-1 text-xs text-foreground shadow-[0_0_0_1px_var(--border)] hover:bg-muted">
            Open in bb's preview
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Sized({ file, name, threadId, kind, onPreview }: { file: string; name: string; threadId: string; kind: ViewerKind; onPreview?: () => void }) {
  const size = useFileSize(threadId, file);
  if (size.status === "loading") return <div className="flex-1 p-4" aria-busy="true" />;
  if (size.status === "error") return <Notice text={`Couldn't read ${name}: ${size.error}.`} onPreview={onPreview} />;
  if (size.size !== null && size.size > VIEWER_LIMIT[kind]) return <Notice text={tooLargeText(name, size.size, kind)} onPreview={onPreview} />;
  return kind === "card" ? <CardFile file={file} name={name} threadId={threadId} onPreview={onPreview} /> : <DataFile file={file} threadId={threadId} kind={kind} />;
}

/** The pane's height, so a grid or a waterfall fills the tab rather than stopping at 420 px. */
function useHeight(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(560);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH((prev) => (Math.abs(prev - el.clientHeight) > 24 ? el.clientHeight : prev)));
    ro.observe(el);
    setH(el.clientHeight || 560);
    return () => ro.disconnect();
  }, []);
  return [ref, h];
}

function DataFile({ file, threadId, kind }: { file: string; threadId: string; kind: Exclude<ViewerKind, "card"> }) {
  const [ref, h] = useHeight();
  // Card chrome (padding, toolbars) sits around the grid: leave it room so the tab doesn't scroll twice.
  const source = viewerSource(kind, file, h - 120);
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto p-3">
      <IrisBlock source={source} streaming={false} threadId={threadId} mode="panel" stateKey={null} bare />
    </div>
  );
}

function CardFile({ file, name, threadId, onPreview }: { file: string; name: string; threadId: string; onPreview?: () => void }) {
  const { source, error } = useFileCard(threadId, file, true);
  if (!source) return error ? <Notice text={`Couldn't draw ${name}: ${error}.`} onPreview={onPreview} /> : <div className="flex-1 p-4" aria-busy="true" />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <IrisBlock source={source} streaming={false} threadId={threadId} mode="panel" stateKey={`file-view#${shortHash(file)}`} fromFile bare />
      {error ? <div className="mt-1 px-0.5 text-[11px] text-muted-foreground">Showing the last version: {name} can't be read right now ({error}).</div> : null}
    </div>
  );
}
