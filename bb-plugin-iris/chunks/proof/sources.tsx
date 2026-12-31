// Sources (chunk "proof"): a numbered list of what an answer rests on, under the answer itself.
// A [1] in the text between the tags is a button that goes to source 1 and marks it; Escape goes
// back to where it was read. Reading the data lives in core/sources.ts.

import { Glyph, Shimmer, cn, findComponent, renderNodes, str, useEnv } from "@iris/ui";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { Node } from "../../core/ast";
import { isElementValue, isPendingValue, toText } from "../../core/evaluate";
import { type Evidence, ageLabel, whenLabel } from "../../core/proof";
import { type Source, citedText, normalizeSources } from "../../core/sources";
import type { ViewProps } from "../../ui/render";
import { Caption, FOCUS, LINK, Nothing, Problems, QuoteText, Rich, WRAP, useMore, useOpen } from "./kit";

type Piece = { text: string } | { nodes: Node[] };

/** The children as runs of text (a <Text> of plain words included) and everything else. */
function usePieces(nodes: Node[], scope: ViewProps["scope"]): Piece[] {
  const { interp } = useEnv().runtime;
  const out: Piece[] = [];
  const text = (t: string) => {
    const last = out[out.length - 1];
    if (last && "text" in last) last.text += t;
    else out.push({ text: t });
  };
  const other = (n: Node) => {
    const last = out[out.length - 1];
    if (last && "nodes" in last) last.nodes.push(n);
    else out.push({ nodes: [n] });
  };
  for (const n of nodes) {
    if (n.kind === "text") text(n.value);
    else if (n.kind === "expr") {
      // A number or a word inside a sentence stays in the sentence; an expression that fails, loads or draws is drawn as usual.
      try {
        interp.steps = 0;
        const v = interp.eval(n.expr, scope);
        if (v == null || (typeof v === "object" && (Array.isArray(v) || isElementValue(v) || isPendingValue(v)))) other(n);
        else text(toText(v));
      } catch {
        other(n);
      }
    } else if (n.kind === "element" && findComponent(n.name)?.name === "Text" && n.children.length > 0 && n.children.every((c) => c.kind === "text")) text(`\n\n${n.children.map((c) => (c.kind === "text" ? c.value : "")).join("")}\n\n`);
    else other(n);
  }
  return out.filter((p) => "nodes" in p || p.text.trim());
}

export function SourcesView({ props, node, scope }: ViewProps) {
  const env = useEnv();
  const pending = isPendingValue(props.items) || (Array.isArray(props.items) && props.items.some(isPendingValue));
  const model = useMemo(() => (pending ? null : normalizeSources(props.items)), [pending, props.items]);
  const pieces = usePieces(node.children, scope);
  const sources = model?.sources ?? [];
  const [shown, more] = useMore(sources.length, 20, "sources");
  const [marked, setMarked] = useState<number | null>(null);
  const uid = useId();
  const list = useRef<HTMLOListElement | null>(null);
  const from = useRef<HTMLElement | null>(null);
  const byNumber = useMemo(() => new Map(sources.map((s) => [s.n, s])), [sources]);
  const title = str(props.title);

  const go = (n: number, el: HTMLElement) => {
    from.current = el;
    setMarked(n);
    // The row may be one the fold hides: it is drawn with this render, so reach for it after.
    requestAnimationFrame(() => {
      const row = list.current?.querySelector<HTMLElement>(`[data-source="${n}"]`);
      const calm = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
    });
  };
  const cite = (n: number, key: string): ReactNode => {
    const s = byNumber.get(n);
    // Still streaming, or a number with no source: the mark stays as written.
    if (!s) return <span key={key}>[{n}]</span>;
    return (
      <button
        key={key}
        type="button"
        onClick={(e) => go(n, e.currentTarget)}
        title={s.title}
        aria-label={`Source ${n}: ${s.title}`}
        className={cn("iris-hit inline-grid h-4 place-items-center rounded px-1 text-[10.5px] font-medium leading-none tabular-nums", marked === n ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground", FOCUS)}
        style={{ verticalAlign: "0.15em", minWidth: 16, marginInline: 1 }}
      >
        {n}
      </button>
    );
  };

  const visible = sources.filter((s, k) => k < shown || s.n === marked);
  const now = env.runtime.now();
  // One width for every number in the list, so the titles line up past source 9.
  const badge = 10 + 6 * Math.max(...visible.map((s) => String(s.n).length), 1);
  return (
    <div className="min-w-0">
      <Caption title={title} />
      {pieces.map((p, k) => ("text" in p ? <CitedText key={k} text={p.text} cite={cite} /> : <div key={k} className="my-3 flex min-w-0 flex-col gap-3">{renderNodes(p.nodes, scope)}</div>))}
      {!model ? (
        <Shimmer className="mt-3 h-28" />
      ) : sources.length ? (
        <>
          <ol ref={list} className={cn("-mx-2 flex min-w-0 flex-col", pieces.length && "mt-3")} aria-label={title ?? "Sources"}>
            {visible.map((s) => (
              <SourceRow
                key={s.n}
                source={s}
                badge={badge}
                now={now}
                id={`${uid}-${s.n}`}
                marked={marked === s.n}
                onBack={() => {
                  setMarked(null);
                  from.current?.focus();
                }}
              />
            ))}
          </ol>
          {more}
        </>
      ) : env.streaming ? null : (
        <Nothing>No sources given</Nothing>
      )}
      {model ? <Problems items={model.problems} /> : null}
    </div>
  );
}

function CitedText({ text, cite }: { text: string; cite: (n: number, key: string) => ReactNode }) {
  const blocks = useMemo(() => citedText(text), [text]);
  return (
    <div className="flex min-w-0 flex-col gap-2 text-[13.5px] leading-relaxed" style={WRAP}>
      {blocks.map((b, k) => {
        if (!("items" in b))
          return (
            <p key={k} className={cn(b.kind === "h" && "font-semibold")}>
              <Rich parts={b.parts} cite={cite} />
            </p>
          );
        const List = b.kind;
        return (
          <List key={k} className="flex flex-col gap-1" style={{ listStyleType: b.kind === "ul" ? "disc" : "decimal", paddingLeft: "1.25rem" }}>
            {b.items.map((parts, i) => (
              <li key={i}>
                <Rich parts={parts} cite={cite} />
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}

function SourceRow({ source: s, badge, now, id, marked, onBack }: { source: Source; badge: number; now: number; id: string; marked: boolean; onBack: () => void }) {
  const { palette } = useEnv();
  const open = useOpen();
  const target: Evidence | null = s.url ? { url: s.url } : s.file ? { file: s.file, line: s.line } : null;
  const opens = target && !(s.url && !/^https:/i.test(s.url));
  const age = s.when ? ageLabel(s.when, now) : null;
  const where = s.file ? `${s.file.replace(/^\$BB_THREAD_STORAGE\//, "")}${s.line ? `:${s.line}${s.endLine ? `-${s.endLine}` : ""}` : ""}` : s.site;
  const facts = [
    where && where !== s.title ? <span key="where" className={cn(s.file && "font-mono text-[11.5px]")} style={WRAP}>{where}</span> : null,
    s.author ? <span key="author">{s.author}</span> : null,
    s.when ? <span key="date">{whenLabel(s.when)}{age ? ` (${age})` : ""}</span> : s.dateText ? <span key="date">{s.dateText}</span> : null,
  ].filter(Boolean);
  const flagColor = s.flag === "unreachable" ? palette.tone.bad : palette.tone.warn;
  return (
    <li
      id={id}
      data-source={s.n}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !marked) return;
        e.stopPropagation();
        onBack();
      }}
      className={cn("flex min-w-0 gap-2.5 rounded-lg px-2 py-2 outline-none", marked && "bg-muted")}
    >
      <span className="mt-0.5 grid h-4 shrink-0 place-items-center rounded bg-muted px-1 text-[10.5px] font-medium leading-none tabular-nums text-muted-foreground" style={{ minWidth: badge, ...(marked ? { background: "var(--foreground)", color: "var(--background)" } : {}) }}>
        {s.n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px] leading-snug">
          {opens ? (
            <button type="button" onClick={() => open(target)} className={cn("iris-hit min-w-0 rounded-sm text-left font-medium", LINK)} style={WRAP}>
              {s.title}
            </button>
          ) : (
            <span className="min-w-0 font-medium" style={WRAP} title={s.url ? "Only https links open" : undefined}>
              {s.title}
            </span>
          )}
          {s.flag ? (
            <span className="inline-flex min-w-0 items-baseline gap-1 text-xs" style={{ color: flagColor }}>
              <Glyph name={s.flag === "unreachable" ? "circle-slash" : "clock-alert"} size={12} className="self-center" />
              <span className="min-w-0" style={WRAP}>
                <span className="font-medium">{s.flag === "unreachable" ? "Unreachable" : "Outdated"}</span>
                {s.flagNote ? `: ${s.flagNote}` : ""}
              </span>
            </span>
          ) : null}
        </div>
        {facts.length ? (
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-[12px] leading-snug text-muted-foreground">
            {facts.map((f, k) => (
              <span key={k} className="min-w-0">
                {k ? <span aria-hidden className="mr-1.5">·</span> : null}
                {f}
              </span>
            ))}
          </div>
        ) : null}
        {s.quote ? <QuoteText text={s.quote} max={240} /> : null}
        {s.supports.length ? (
          <div className="text-[12.5px] leading-snug" style={WRAP}>
            <span className="text-muted-foreground">Supports: </span>
            <Rich text={s.supports.join("; ")} />
          </div>
        ) : null}
      </div>
      {marked ? (
        <button type="button" onClick={onBack} aria-label="Back to the text" title="Back to the text" className={cn("iris-hit grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-state-hover hover:text-foreground", FOCUS)}>
          <Glyph name="arrow-up" size={14} />
        </button>
      ) : null}
    </li>
  );
}
