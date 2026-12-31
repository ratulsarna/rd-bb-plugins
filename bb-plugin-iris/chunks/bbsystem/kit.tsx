// What the "bbsystem" views share: reading a bb source live, notes, copying, and the buttons.
import { Glyph, cn, useEnv } from "@iris/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isPendingValue } from "../../core/evaluate";
import type { Piece } from "../../core/command";

type Env = ReturnType<typeof useEnv>;

export interface Source {
  value: unknown;
  loading: boolean;
  error: string | null;
}

/** A bb source, read again while on screen. The runtime keeps the last good answer when a read fails. */
export function bbSource(env: Env, spec: string, on = true): Source {
  if (!on) return { value: undefined, loading: false, error: null };
  try {
    const v = env.runtime.loadLive(spec);
    return isPendingValue(v) ? { value: undefined, loading: true, error: null } : { value: v, loading: false, error: null };
  } catch (e) {
    return { value: undefined, loading: false, error: (e instanceof Error ? e.message : String(e)).replace(/^load\("[^"]*"\): /, "") };
  }
}

/** Whether a list prop, or a row in it, is still loading. */
export const pendingList = (v: unknown): boolean => isPendingValue(v) || (Array.isArray(v) && v.some(isPendingValue));

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--iris-accent)]";
export const FOCUS_RING = FOCUS;
const BASE = `iris-hit inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-[opacity,background-color] disabled:pointer-events-none disabled:opacity-45 ${FOCUS}`;
export const PRIMARY = `${BASE} bg-foreground text-background hover:opacity-90`;
export const SECONDARY = `${BASE} ring-1 ring-border hover:bg-state-hover`;
export const QUIET = `iris-hit inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-muted-foreground hover:bg-state-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-45 ${FOCUS}`;

/** The caption and what stands beside it. */
export function Head({ title, children }: { title?: string; children?: ReactNode }) {
  if (!title && !children) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      {title ? <span className="min-w-0 text-[13.5px] font-semibold [overflow-wrap:anywhere]">{title}</span> : null}
      {children ? <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs tabular-nums text-muted-foreground">{children}</span> : null}
    </div>
  );
}

/** Quiet lines about the data: what was left out, what couldn't be read. */
export function Notes({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
      {items.slice(0, 5).map((t) => (
        <li key={t} className="flex min-w-0 items-start gap-1.5">
          <Glyph name="info" size={12} className="mt-0.5" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{t}</span>
        </li>
      ))}
    </ul>
  );
}

/** The card has nothing to draw, or couldn't read what it draws. */
export function Quiet({ icon, children }: { icon: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2 py-1 text-[13px] text-muted-foreground">
      <Glyph name={icon} size={15} className="mt-0.5" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

export function Copy({ text, label = "Copy", what }: { text: string; label?: string; what: string }) {
  const env = useEnv();
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={QUIET}
      aria-label={`${label} ${what}`}
      onClick={() => {
        env.perform([{ $iris: "action", kind: "copy", args: [text] }]);
        setDone(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setDone(false), 1600);
      }}
    >
      <Glyph name={done ? "check" : "copy"} size={13} />
      {label}
    </button>
  );
}

/**
 * A command drawn character for character: line ends, tabs, long runs of spaces, hidden characters
 * and lookalikes each show as what they are. Left to right always, whatever the text holds.
 */
export function CommandText({ pieces, className }: { pieces: Piece[]; className?: string }) {
  const { palette } = useEnv();
  return (
    <code dir="ltr" className={cn("block min-w-0 font-mono text-[12.5px] leading-[1.6] [overflow-wrap:anywhere]", className)} style={{ whiteSpace: "break-spaces", unicodeBidi: "isolate-override" }}>
      {pieces.map((p, k) => {
        if (p.kind === "text") return <span key={k}>{p.text}</span>;
        if (p.kind === "newline")
          return (
            <span key={k}>
              <span role="img" aria-label="new line" className="select-none text-muted-foreground">
                {" \u21b5"}
              </span>
              {"\n"}
            </span>
          );
        const color = p.kind === "hidden" ? palette.tone.bad : p.kind === "lookalike" ? palette.tone.warn : "var(--muted-foreground)";
        return (
          <span key={k} title={p.note ?? p.shown} className="rounded-[4px] px-1 text-[11px] font-medium" style={{ whiteSpace: "nowrap", color, boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${color} 55%, transparent)` }}>
            {p.kind === "lookalike" ? `${p.text} ${p.shown}` : p.shown}
          </span>
        );
      })}
    </code>
  );
}

/** One thin bar for a share of 100, with an optional mark on it. */
export function Bar({ percent, color, label, mark, className }: { percent: number; color: string; label: string; mark?: number | null; className?: string }) {
  const at = Math.max(0, Math.min(100, percent));
  return (
    <div className={cn("relative", className)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at)}>
      <div className="h-full overflow-hidden rounded-full bg-muted">
        <div className="iris-bar h-full rounded-full" style={{ width: `${at}%`, background: color }} />
      </div>
      {mark != null ? <span aria-hidden className="absolute w-[2px] rounded-full bg-foreground" style={{ left: `calc(${Math.max(0, Math.min(1, mark)) * 100}% - 1px)`, top: -3, bottom: -3, boxShadow: "0 0 0 1.5px var(--card)" }} /> : null}
    </div>
  );
}

/** Within limits reads as a calm neutral in every theme, as Budget's meters do. */
export const CALM = "color-mix(in oklab, var(--foreground) 55%, transparent)";
