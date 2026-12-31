// Keyboard movement for groups of options (tabs, segmented controls, radios, ratings, toolbars),
// as the WAI-ARIA authoring practices describe it: one Tab stop for the whole group, arrow keys
// move between its items, Home and End jump to the ends. Disabled items are skipped.
import { useCallback, useId, useRef, useState, type KeyboardEvent } from "react";

export type RovingOrientation = "horizontal" | "vertical" | "both";

/**
 * Where a key moves focus in a group of `count` items, from item `from`, or null when the key
 * isn't a movement key for this orientation. Wraps at the ends. `disabled(i)` items are skipped;
 * when every item is disabled the answer is null.
 */
export function rovingTarget(key: string, from: number, count: number, orientation: RovingOrientation = "horizontal", disabled: (i: number) => boolean = () => false): number | null {
  if (count <= 0) return null;
  const horizontal = orientation !== "vertical";
  const vertical = orientation !== "horizontal";
  let step: 1 | -1;
  let start: number;
  if (key === "Home") {
    step = 1;
    start = 0;
  } else if (key === "End") {
    step = -1;
    start = count - 1;
  } else if ((horizontal && key === "ArrowRight") || (vertical && key === "ArrowDown")) {
    step = 1;
    start = from + 1;
  } else if ((horizontal && key === "ArrowLeft") || (vertical && key === "ArrowUp")) {
    step = -1;
    start = from - 1;
  } else return null;
  for (let k = 0; k < count; k++) {
    const i = (((start + step * k) % count) + count) % count;
    if (!disabled(i)) return i;
  }
  return null;
}

/** The one item of a group that takes the Tab stop: the focused one, else the selected one, else the first enabled one. */
export function rovingStop(count: number, active: number | null | undefined, focused: number | null, disabled: (i: number) => boolean = () => false): number {
  for (const i of [focused, active]) if (i != null && i >= 0 && i < count && !disabled(i)) return i;
  for (let i = 0; i < count; i++) if (!disabled(i)) return i;
  return -1;
}

export interface RovingOptions {
  count: number;
  /** The selected item, if any; it holds the Tab stop until focus moves. */
  active?: number | null;
  orientation?: RovingOrientation;
  /** Called when the arrow keys move to an item. Tabs and radios select it here (automatic activation). */
  onMove?: (index: number) => void;
  disabled?: (index: number) => boolean;
}

export interface RovingItemProps {
  tabIndex: number;
  "data-roving-of": string;
  "data-roving-index": number;
  onFocus: () => void;
}

export interface RovingGroup {
  /** A stable id for this group, handy for aria-controls and aria-labelledby pairs. */
  id: string;
  /** Spread on the element with the group role (tablist, radiogroup, toolbar). */
  group: { onKeyDown: (e: KeyboardEvent<HTMLElement>) => void; "aria-orientation"?: "horizontal" | "vertical" };
  /** Spread on each item, in order. */
  item: (index: number) => RovingItemProps;
}

/** Arrow keys, Home and End, and a single Tab stop for a group of items. */
export function useRovingGroup({ count, active, orientation = "horizontal", onMove, disabled }: RovingOptions): RovingGroup {
  const id = useId();
  const [focused, setFocused] = useState<number | null>(null);
  const opts = useRef({ count, orientation, onMove, disabled });
  opts.current = { count, orientation, onMove, disabled };
  // Selection changed from outside (a click, the agent): the Tab stop follows it. State, not a ref,
  // so a render React throws away leaves nothing half updated.
  const [lastActive, setLastActive] = useState(active);
  if (lastActive !== active) {
    setLastActive(active);
    if (focused !== null && focused !== active) setFocused(null);
  }
  const stop = rovingStop(count, active, focused, disabled);
  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const from = (e.target as HTMLElement | null)?.closest?.(`[data-roving-of="${CSS.escape(id)}"]`);
      if (!from) return;
      const o = opts.current;
      const at = Number(from.getAttribute("data-roving-index"));
      const next = rovingTarget(e.key, at, o.count, o.orientation, o.disabled);
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      setFocused(next);
      const el = e.currentTarget.querySelector<HTMLElement>(`[data-roving-of="${CSS.escape(id)}"][data-roving-index="${next}"]`);
      el?.focus();
      if (next !== at) o.onMove?.(next);
    },
    [id],
  );
  const item = useCallback(
    (index: number): RovingItemProps => ({
      tabIndex: index === stop ? 0 : -1,
      "data-roving-of": id,
      "data-roving-index": index,
      onFocus: () => setFocused(index),
    }),
    [id, stop],
  );
  return { id, group: { onKeyDown, ...(orientation === "both" ? {} : { "aria-orientation": orientation }) }, item };
}
