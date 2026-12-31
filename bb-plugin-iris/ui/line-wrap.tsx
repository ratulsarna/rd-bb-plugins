// Long lines in the views that show code, a diff or a log. Each view finds its own and gets a button
// that wraps them.

import { experimental_Diff as HostDiff, experimental_SourceCode as HostSourceCode } from "@get-bb/plugin-sdk/app";
import { useLayoutEffect, useState, type ComponentProps, type ReactNode } from "react";
import { ERROR_LINE, WARN_LINE, parseAnsi } from "../core/ansi";
import { cn } from "../lib/utils";
import { LucideIcon } from "./icons";

export interface LongLines {
  /** Goes on the element that holds the lines, as its ref. */
  box: (el: HTMLElement | null) => void;
  /** Some line is wider than the view. */
  found: boolean;
  wrap: boolean;
  toggle: () => void;
}

/** Whether a line in `box` is wider than its scroll area, looking into the shadow roots bb's viewers draw in. */
export function findLongLines(box: Element): { found: boolean; shadows: ShadowRoot[] } {
  const queue = [box];
  const shadows: ShadowRoot[] = [];
  let found = false;
  for (const el of queue) {
    const scrolls = /auto|scroll/.test(getComputedStyle(el).overflowX);
    found ||= scrolls && el.scrollWidth > el.clientWidth + 1;
    // Only the lines are inside this one, thousands of them in a long file.
    if (scrolls && (el === box || el.closest("pre"))) continue;
    queue.push(...el.children);
    if (el.shadowRoot) {
      shadows.push(el.shadowRoot);
      queue.push(...el.shadowRoot.children);
    }
  }
  return { found, shadows };
}

const CONTENT = { childList: true, characterData: true, subtree: true };

export function useLongLines(startWrapped = false): LongLines {
  const [on, setOn] = useState(startWrapped);
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [longBox, setLongBox] = useState<HTMLElement | null>(null);
  const found = box !== null && box === longBox;
  const wrap = on && found;

  useLayoutEffect(() => {
    // Wrapped lines have nothing left to measure, so a view that wraps keeps its button until it is turned off.
    if (!box || wrap) return;
    const measure = () => {
      const lines = findLongLines(box);
      // bb's viewer can take up its full height first and draw the lines into its shadow root later.
      for (const shadow of lines.shadows) content.observe(shadow, CONTENT);
      setLongBox(lines.found ? box : null);
    };
    const content = new MutationObserver(measure);
    const size = new ResizeObserver(measure);
    content.observe(box, CONTENT);
    size.observe(box);
    measure();
    return () => {
      content.disconnect();
      size.disconnect();
    };
  }, [box, wrap]);

  return { box: setBox, found, wrap, toggle: () => setOn(!on) };
}

/** Draws nothing while every line fits. */
export function WrapLinesButton({ long }: { long: LongLines }): ReactNode {
  if (!long.found) return null;
  return (
    <button
      type="button"
      onClick={long.toggle}
      aria-label="Wrap lines"
      aria-pressed={long.wrap}
      title="Wrap lines"
      className={cn("iris-hit -m-0.5 grid size-5 shrink-0 place-items-center rounded-sm", long.wrap ? "bg-state-active text-foreground" : "text-muted-foreground hover:bg-state-hover hover:text-foreground")}
    >
      <LucideIcon name="text-wrap" size={13} />
    </button>
  );
}

export function SourceCode({ long, ...props }: Omit<ComponentProps<typeof HostSourceCode>, "overflow"> & { long: LongLines }): ReactNode {
  return (
    <div ref={long.box}>
      <HostSourceCode {...props} overflow={long.wrap ? "wrap" : "scroll"} />
    </div>
  );
}

export function Diff({ long, ...props }: Omit<ComponentProps<typeof HostDiff>, "overflow" | "className"> & { long: LongLines }): ReactNode {
  return (
    <div ref={long.box}>
      {/* bb draws a patch it can't parse as plain text, which wraps only through its class. */}
      <HostDiff {...props} overflow={long.wrap ? "wrap" : "scroll"} className={long.wrap ? "whitespace-pre-wrap break-words" : undefined} />
    </div>
  );
}

/** One log line with ANSI colors, marked when it is an error or warning. */
export function LogLine({ text, number, wrap }: { text: string; number?: number; wrap: boolean }): ReactNode {
  return (
    <div className={cn("flex px-3", wrap ? "min-w-0" : "min-w-max", ERROR_LINE.test(text) ? "bg-destructive/[0.07]" : WARN_LINE.test(text) ? "bg-[color:var(--warning)]/[0.06]" : "")}>
      {number != null ? <span className="mr-3 w-8 shrink-0 select-none text-right text-muted-foreground/60 tabular-nums">{number}</span> : null}
      <span className={wrap ? "min-w-0 whitespace-pre-wrap break-words" : "whitespace-pre"}>
        {parseAnsi(text).map((sp, j) => (
          <span key={j} style={{ color: sp.fg != null ? `var(--ansi-${sp.fg})` : undefined, fontWeight: sp.bold ? 600 : undefined, opacity: sp.dim ? 0.65 : undefined }}>
            {sp.text}
          </span>
        ))}
      </span>
    </div>
  );
}
