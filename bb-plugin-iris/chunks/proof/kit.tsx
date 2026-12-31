// Pieces the "proof" chunk views share: short Markdown with citations, evidence that opens, text
// that folds, and a "show more" that steps through long lists.

import { Glyph, cn, useEnv } from "@iris/ui";
import { useState, type MouseEvent, type ReactNode } from "react";
import { type Evidence, type Inline, evidenceLabel, inline } from "../../core/proof";
import { FOCUS } from "../agents-kit";

export { Caption, Chevron, FOCUS, Nothing, Problems, tint } from "../agents-kit";

export const LINK = cn("underline decoration-border underline-offset-2 hover:text-foreground", FOCUS);
/** Long paths and addresses break anywhere rather than widen the card. */
export const WRAP = { overflowWrap: "anywhere" } as const;

/** Opens a file at a line, or an https page, through bb. Never anything else. */
export function useOpen(): (to: { url?: string; file?: string; line?: number }) => void {
  const env = useEnv();
  return ({ url, file, line }) => {
    if (url) env.perform([{ $iris: "action", kind: "openUrl", args: [url] }]);
    else if (file) env.perform([{ $iris: "action", kind: "openFile", args: [file, line ?? null] }]);
  };
}

/** Short text with bold, italic, code, links and (with cite) source numbers, as elements, never HTML. */
export function Rich({ text, parts, cite }: { text?: string; parts?: Inline[]; cite?: (n: number, key: string) => ReactNode }) {
  const open = useOpen();
  return (
    <>
      {(parts ?? inline(text ?? "")).map((p, k) => {
        if (p.kind === "text") return p.text;
        if (p.kind === "code")
          return (
            <code key={k} className="rounded bg-muted px-1 py-px font-mono text-[0.92em]">
              {p.text}
            </code>
          );
        if (p.kind === "strong")
          return (
            <strong key={k} className="font-semibold text-foreground">
              <Rich parts={p.parts} cite={cite} />
            </strong>
          );
        if (p.kind === "em")
          return (
            <em key={k}>
              <Rich parts={p.parts} cite={cite} />
            </em>
          );
        if (p.kind === "cite") return <span key={k}>{cite ? p.numbers.map((n, i) => cite(n, `${k}:${i}`)) : `[${p.numbers.join(", ")}]`}</span>;
        const go = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          open(p);
        };
        return p.url ? (
          <a key={k} href={p.url} onClick={go} className={LINK}>
            {p.text}
          </a>
        ) : (
          <button key={k} type="button" onClick={go} className={cn("text-left", LINK)}>
            {p.text}
          </button>
        );
      })}
    </>
  );
}

/** A file or address that opens; an http address stays text, since bb opens only https. */
export function Reference({ evidence: e, className }: { evidence: Evidence; className?: string }) {
  const open = useOpen();
  const label = evidenceLabel(e);
  const cls = cn("inline-flex max-w-full min-w-0 items-start gap-1.5 text-left text-muted-foreground", e.label && !e.file ? "text-[12.5px]" : "font-mono text-[11.5px]", "leading-snug", className);
  const body = (
    <>
      <Glyph name={e.url ? "external-link" : "file-text"} size={12} className="mt-0.5" />
      <span className="min-w-0" style={WRAP}>
        {label}
      </span>
    </>
  );
  if (e.url && !/^https:/i.test(e.url))
    return (
      <span className={cls} title="Only https links open">
        {body}
      </span>
    );
  return (
    <button type="button" onClick={() => open(e)} aria-label={`Open ${label}`} className={cn("iris-hit rounded-sm", cls, LINK)}>
      {body}
    </button>
  );
}

/** Preformatted text that folds past a few lines. */
export function Fold({ text, max = 6, label = "output" }: { text: string; max?: number; label?: string }) {
  const [all, setAll] = useState(false);
  const rows = text.split("\n");
  const long = rows.length > max || text.length > 900;
  const shown = all || !long ? text : rows.slice(0, max).join("\n").slice(0, 900);
  return (
    <>
      <span className="block whitespace-pre-wrap" style={WRAP}>
        {shown}
      </span>
      {long ? (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={cn("iris-hit mt-1 rounded-sm font-sans text-[11.5px] text-muted-foreground hover:text-foreground", FOCUS)}>
          {all ? "Show less" : rows.length > max ? `Show all ${rows.length} lines of ${label}` : `Show all of the ${label}`}
        </button>
      ) : null}
    </>
  );
}

/** Someone's words, set off by a rule at the left; long ones fold. */
export function QuoteText({ text, max = 320 }: { text: string; max?: number }) {
  const [all, setAll] = useState(false);
  const long = text.length > max * 1.25;
  // Cut at a word, so the fold never ends inside one.
  const cut = long ? text.slice(0, max).replace(/\s+\S*$/, "") : text;
  return (
    <blockquote className="min-w-0 text-[12.5px] leading-snug text-muted-foreground" style={{ borderLeft: "2px solid var(--border)", paddingLeft: 10, ...WRAP }}>
      {long && !all ? `${cut} ... ` : text}
      {long ? (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={cn("iris-hit ml-1 rounded-sm text-[11.5px] underline decoration-border underline-offset-2 hover:text-foreground", FOCUS)}>
          {all ? "Show less" : "Show the full quote"}
        </button>
      ) : null}
    </blockquote>
  );
}

/** One piece of evidence: what was said, run or written, and where it is. */
export function EvidenceItem({ evidence: e }: { evidence: Evidence }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      {e.quote ? <QuoteText text={e.quote} /> : null}
      {e.command || e.output ? (
        <div className="w-full min-w-0 rounded-lg bg-muted/50 px-2.5 py-1.5 font-mono text-[11.5px] leading-[1.55]">
          {e.command ? (
            <div style={WRAP}>
              <span className="select-none text-muted-foreground">$ </span>
              {e.command}
            </div>
          ) : null}
          {e.output ? (
            <div className="text-muted-foreground">
              <Fold text={e.output} />
            </div>
          ) : null}
        </div>
      ) : null}
      {e.text ? (
        <span className="text-[12.5px] leading-snug text-muted-foreground" style={WRAP}>
          <Rich text={e.text} />
        </span>
      ) : null}
      {e.url || e.file ? <Reference evidence={e} /> : e.label ? <span className="text-[12.5px] leading-snug text-muted-foreground">{e.label}</span> : null}
    </div>
  );
}

/** How many of a long list show, and the button that shows more of them. */
export function useMore(total: number, first: number, noun: string, step = 50): [number, ReactNode] {
  const [shown, setShown] = useState(first);
  // One or two past the fold just show.
  const n = total - shown <= 2 ? total : shown;
  const left = total - n;
  return [
    n,
    left > 0 ? (
      <button type="button" onClick={() => setShown(n + step)} className={cn("iris-hit mt-2 inline-flex h-7 items-center rounded-full px-2.5 text-[12.5px] text-muted-foreground ring-1 ring-border hover:bg-state-hover hover:text-foreground", FOCUS)}>
        Show {left > step ? `${step} of ${left.toLocaleString("en-US")} more` : `${left} more`} {noun}
      </button>
    ) : null,
  ];
}
