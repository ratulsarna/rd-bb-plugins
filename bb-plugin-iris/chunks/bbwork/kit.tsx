// Pieces the "bbwork" views share: a live read of a bb: source or a file, the summary line, the
// framed list, "Show more", and what stands in when bb can't answer.

import { useState, type ReactNode } from "react";
import { Glyph, cn, useEnv } from "@iris/ui";
import { isPendingValue } from "../../core/evaluate";
import { FOCUS, Problems } from "../agents-kit";

type Env = ReturnType<typeof useEnv>;

export interface Read {
  value: unknown;
  loading: boolean;
  error: string | null;
}

export const NOT_READ: Read = { value: undefined, loading: false, error: null };

/** A file or bb: source, read again every 2 s on screen. The runtime keeps the last good value when a read fails. */
export function readLive(env: Env, spec: string): Read {
  try {
    const v = env.runtime.loadLive(spec);
    return isPendingValue(v) ? { ...NOT_READ, loading: true } : { ...NOT_READ, value: v };
  } catch (e) {
    return { ...NOT_READ, error: (e instanceof Error ? e.message : String(e)).replace(/^load\("[^"]*"\): /, "") };
  }
}

/** bb:<name>?a=b from the props that are set. */
export function sourceSpec(name: string, options: Record<string, unknown>): string {
  const query = Object.entries(options)
    .filter(([, v]) => (typeof v === "string" && v.trim()) || typeof v === "number")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");
  return `bb:${name}${query ? `?${query}` : ""}`;
}

/** Focus drawn inside the control, for rows whose list clips what sticks out. */
export const ROW_FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--iris-accent)]";
export const LIST = "overflow-hidden rounded-[10px] ring-1 ring-border [&>li+li]:border-t [&>li+li]:border-border";

/** The one line that says it all, with a quiet remark on the right. */
export function Summary({ title, children, aside }: { title?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2 min-w-0">
      {title ? <div className="mb-0.5 break-words text-xs text-muted-foreground">{title}</div> : null}
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="min-w-0 break-words text-[13px] font-medium">{children}</span>
        {aside ? <span className="min-w-0 text-xs text-muted-foreground">{aside}</span> : null}
      </div>
    </div>
  );
}

export function MoreButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} style={{ marginLeft: -4 }} className={cn("iris-hit mt-1 rounded-md px-1 text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground", FOCUS)}>
      {children}
    </button>
  );
}

/** A long list a page at a time: `first` rows, then `step` more per press. */
export function usePaged(total: number, first: number, step = 100): { shown: number; more: number; next: () => void } {
  const [count, setCount] = useState(first);
  const shown = fold(total, Math.min(total, count));
  return { shown, more: total - shown, next: () => setCount((c) => c + step) };
}

export const moreText = (more: number, step = 100) => (more > step ? `Show ${step} more of ${more.toLocaleString("en-US")}` : `Show ${more} more`);

/** Rows to show of a list: one leftover row takes no more room than the button that would hide it. */
export const fold = (total: number, count: number) => (total - count <= 1 ? total : count);

/** Keeps a number with its word when a summary wraps. */
export const glue = (s: string) => s.replace(/(\d) (?=[a-z])/g, "$1\u00a0");

/** Why there is nothing to draw, calmly: a missing tool or sign-in is no crash. */
export function Unavailable({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-2 py-1 text-[13px] text-muted-foreground">
      <Glyph name="info" size={14} className="mt-0.5 shrink-0" />
      <span className="min-w-0 break-words leading-snug">{children}</span>
    </div>
  );
}

/** What is wrong with the data given, once the block is written to its end. */
export function DataProblems({ items }: { items: string[] }) {
  if (useEnv().streaming || !items.length) return null;
  return (
    <div className="leading-snug">
      <Problems items={items} />
    </div>
  );
}

/** Notes about the data, under the list. */
export function Notes({ items }: { items: (string | null | undefined)[] }) {
  const own = items.filter((x): x is string => !!x);
  if (!own.length) return null;
  return (
    <div className="mt-1.5 space-y-0.5 text-[11.5px] leading-snug text-muted-foreground">
      {own.map((n) => (
        <div key={n} className="break-words">
          {n}
        </div>
      ))}
    </div>
  );
}

export const sentence = (s: string) => (/[.?]$/.test(s) ? s : `${s}.`);
