import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { proseColumn, stackLayout, statusColumn, statusTone, wrapsColumn } from "../../core/table-layout";
import { findComponent } from "../../core/catalog/runtime";
import { useWideRequest } from "../wide";
import { betterWay } from "../../core/better";
import { defaultCompare, isElementValue, isFnValue, isPendingValue, toText } from "../../core/evaluate";
import { useEnv } from "../env";
import { heatGrid, heatPosition } from "../../core/heatmap";
import { inkOn, sequentialRamp, toneColor, tooClose } from "../palette";
import { surfaceBehind } from "../surface";
import type { ViewProps } from "../render";
import { renderElementValue } from "../render";
import { Glyph, Shimmer, cn, fmt, num, str } from "./kit";
import { InlineMarkdown, hasInlineMarkdown } from "./inline-md";
import { SparkPath } from "./spark";

interface Column {
  key: string;
  label: string;
  format?: unknown;
  align?: "left" | "right" | "center";
  width?: number;
  tone?: unknown;
  render?: unknown;
  /** The longest text column: takes the room left over. */
  fluid?: boolean;
  /** Prose: wraps over as many lines as it needs instead of being cut to one. */
  wrap?: boolean;
  /** Mostly sentences: the row's main text, which reads under the row's name when rows stack. */
  prose?: boolean;
  /** Short status-like values: chips on a stacked row's heading. */
  status?: boolean;
  /** Average length of its text values. */
  avg?: number;
}

function normalizeRows(rows: unknown, columns: unknown): { rows: Record<string, unknown>[]; cols: Column[] } {
  let list: unknown[] = Array.isArray(rows) ? rows : rows && typeof rows === "object" ? Object.values(rows) : [];
  const colSpecs = Array.isArray(columns) ? columns : null;
  // A list of lists: the columns name the positions.
  if (list.length && Array.isArray(list[0])) {
    const names = colSpecs ? colSpecs.map((c) => (typeof c === "string" ? c : toText((c as Column).key ?? (c as Column).label))) : (list[0] as unknown[]).map((_, k) => `Column ${k + 1}`);
    list = list.map((r) => Object.fromEntries(names.map((n, k) => [n, (r as unknown[])[k]])));
  }
  const objects = list.map((r) => (r && typeof r === "object" && !Array.isArray(r) ? (r as Record<string, unknown>) : { value: r }));
  const keys = colSpecs
    ? colSpecs
    : [...objects.slice(0, 50).reduce((s, r) => {
        Object.keys(r).forEach((k) => s.add(k));
        return s;
      }, new Set<string>())];
  const cols: Column[] = keys.map((c) => {
    if (typeof c === "string") return { key: c, label: humanize(c) };
    const o = c as Partial<Column> & { key?: unknown };
    const key = toText(o.key ?? o.label);
    return { key, label: str(o.label) ?? humanize(key), format: o.format, align: o.align, width: num(o.width), tone: o.tone, render: o.render };
  });
  for (const c of cols) {
    // A money column with any cents shows cents on every row, so its decimals line up.
    if (typeof c.format === "string" && ["usd", "eur", "gbp"].includes(c.format) && objects.slice(0, 200).some((r) => typeof r[c.key] === "number" && !Number.isInteger(r[c.key])))
      c.format = { style: "currency", currency: c.format.toUpperCase(), decimals: 2 };
    if (!c.align) {
      const sample = objects.slice(0, 20).map((r) => r[c.key]).filter((v) => v != null);
      c.align = sample.length && sample.every((v) => typeof v === "number") ? "right" : "left";
    }
  }
  // The left-aligned plain-text column with the longest values gives way first when space runs short.
  // Prose (values with spaces) gives way before IDs, hashes and dates of the same length.
  const avgLength = (c: Column) => {
    const sample = objects.slice(0, 50).map((r) => r[c.key]).filter((v) => typeof v === "string") as string[];
    if (!sample.length) return 0;
    const prose = sample.filter((v) => v.includes(" ")).length / sample.length;
    return (sample.reduce((n, v) => n + v.length, 0) / sample.length) * (prose >= 0.5 ? 2 : 1);
  };
  const fluid = cols.filter((c) => c.align === "left" && !c.width && !c.render && !c.format).sort((a, b) => avgLength(b) - avgLength(a))[0];
  const rawLength = (c: Column) => {
    const sample = objects.slice(0, 50).map((r) => r[c.key]).filter((v) => typeof v === "string") as string[];
    return sample.length ? sample.reduce((n, v) => n + v.length, 0) / sample.length : 0;
  };
  if (fluid && rawLength(fluid) >= 16) fluid.fluid = true;
  // Sentences wrap; short values, IDs and paths stay on one line.
  for (const c of cols) {
    if (c.format || c.align !== "left") continue;
    const values = objects.slice(0, 50).map((r) => r[c.key]);
    // Badges in every cell, short values in a status column, or a toned column: chips when rows stack.
    const filled = values.filter((v) => v != null && v !== "");
    const badges = filled.length > 0 && filled.every((v) => isElementValue(v) && findComponent(v.node.name)?.name === "Badge");
    if (badges || (!c.render && statusColumn(c.label, values, c.tone != null))) c.status = true;
    if (c.render) continue;
    c.avg = rawLength(c);
    if (wrapsColumn(values)) c.wrap = true;
    if (proseColumn(values)) c.prose = true;
  }
  return { rows: objects, cols };
}

function humanize(key: string): string {
  const spaced = key.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : key;
}

/** Whether the hidden table still needs a measure for these rows at this width. */
function withTableDep(measured: { key: object; width: number } | null, key: object, width: number): boolean {
  return measured?.key !== key || measured.width !== width;
}

export function TableView({ props }: ViewProps) {
  const env = useEnv();
  const wide = useWideRequest();
  const pending = isPendingValue(props.rows);
  const { rows, cols } = useMemo(() => (pending ? { rows: [], cols: [] } : normalizeRows(props.rows, props.columns)), [props.rows, props.columns, pending]);
  const initialSort = str(props.sort);
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(initialSort ? { key: initialSort.replace(/^-/, ""), dir: initialSort.startsWith("-") ? -1 : 1 } : null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const pageSize = Math.max(5, num(props.pageSize) ?? 25);
  const searchable = props.search === true || (props.search !== false && rows.length > 8);
  // Narrow places (a phone, a side panel) get one block per row instead of columns that can't fit.
  const box = useRef<HTMLDivElement | null>(null);
  const table = useRef<HTMLTableElement | null>(null);
  const stackedRef = useRef(false);
  const [width, setWidth] = useState(0);
  const [need, setNeed] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [pending]);
  // Rows the person opened in full, and rows with a cell cut to one line (measured after each layout).
  // Keyed by the row's place in the data, which holds when bb rebuilds the row objects on a re-render.
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());
  const [cut, setCut] = useState<ReadonlySet<number>>(() => new Set());
  const rowIndex = useMemo(() => new Map(rows.map((r, k) => [r, k])), [rows]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = q ? rows.filter((r) => cols.some((c) => toText(r[c.key]).toLowerCase().includes(q))) : rows;
    if (sort) out = [...out].sort((a, b) => sort.dir * defaultCompare(a[sort.key], b[sort.key]));
    return out;
  }, [rows, cols, query, sort]);
  const shown = useMemo(() => filtered.slice(page * pageSize, page * pageSize + pageSize), [filtered, page, pageSize]);
  // What the hidden table was last measured for. While rows stack, the table renders again only
  // when what it would show changes, so cell renderers don't run twice on every render.
  const measureKey = useMemo(() => ({}), [shown, cols, props.dense]); // eslint-disable-line react-hooks/exhaustive-deps
  // What the hidden table was last measured for: its rows and the card's width.
  const [measured, setMeasured] = useState<{ key: object; width: number } | null>(null);
  // Measured after layout, only when the table's content or room changes (not on every render).
  useLayoutEffect(() => {
    if (!table.current) return;
    const needed = table.current.offsetWidth;
    setNeed(needed);
    const next = new Set<number>();
    // Stacked rows show every value whole; the hidden table behind them is only measured.
    if (!stackedRef.current)
      table.current.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr").forEach((tr, k) => {
        if ([...tr.cells].some((td) => td.scrollWidth > td.clientWidth + 1)) next.add(k);
      });
    setCut((prev) => (prev.size === next.size && [...next].every((k) => prev.has(k)) ? prev : next));
    // Only stacked rows read this; a table that fits skips the second render it would cost. Decided
    // from this measure, not the last render, so a table that starts stacking now records it too.
    if (width > 0 && cols.length >= 2 && needed > width + 4) {
      setMeasured((prev) => (prev?.key === measureKey && prev.width === width ? prev : { key: measureKey, width }));
      // In chat on a desktop, the block grows past the text column so the columns fit (bb caps how far).
      wide?.(needed - width, width);
    }
    // withTable: the table mounting again (new rows, a new width) is what needs measuring.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measureKey, open, width, pending, withTableDep(measured, measureKey, width)]);
  if (pending) return <Shimmer className="h-32" />;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const clickable = props.onRowClick != null;
  const toggleSort = (key: string) => {
    setPage(0);
    setSort((s) => (s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null));
  };
  // Stack only when the columns really don't fit: the table, laid out at full width even while
  // hidden, reports how wide it has to be.
  const stacked = width > 0 && cols.length >= 2 && need > width + 4;
  stackedRef.current = stacked;
  // Stacked and already measured for these rows at this width: the hidden table can stay out of
  // the tree. A new width brings it back for one measure, so a widened card can unstack.
  const withTable = !stacked || withTableDep(measured, measureKey, width);
  // Without prose columns, every column but the last hugs its content and the last takes the rest,
  // so short tables read as a tight grid instead of spreading their columns across the card.
  const compact = !cols.some((c) => c.wrap || c.fluid) && cols.length > 1;
  return (
    <div className="min-w-0" ref={box}>
      {searchable ? (
        <div className="mb-2 flex items-center gap-2">
          <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full bg-muted/60 px-3 text-[13px] ring-1 ring-border focus-within:ring-foreground/30">
            <Glyph name="search" size={14} className="text-muted-foreground" />
            <input value={query} onChange={(e) => (setQuery(e.target.value), setPage(0))} placeholder="Filter rows" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground" aria-label="Filter rows" />
          </label>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {filtered.length === rows.length ? `${rows.length} rows` : `${filtered.length} of ${rows.length}`}
          </span>
        </div>
      ) : null}
      {stacked ? <StackedRows cols={cols} rows={shown} onRowClick={clickable ? (r) => env.run(props.onRowClick, [r]) : null} /> : null}
      {withTable ? (
        <div className={cn("iris-scroll-x -mx-1 overflow-x-auto px-1", stacked && "pointer-events-none invisible absolute h-0 overflow-hidden")} style={stacked ? { width } : undefined} aria-hidden={stacked || undefined}>
          <table ref={table} className={cn("w-full border-collapse text-[13px] tabular-nums", props.dense ? "[&_td]:py-1" : "[&_td]:py-1.5")}>
            <thead>
              <tr>
                {cols.map((c, k) => (
                  <th key={c.key} scope="col" aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined} className={cn("whitespace-nowrap border-b border-border px-2 pb-1.5 text-xs font-medium text-muted-foreground first:pl-0 last:pr-0", c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : "text-left")} style={c.width ? { width: c.width } : compact && k < cols.length - 1 && !c.render ? { width: "1%", paddingRight: "1.5rem" } : undefined}>
                    <button type="button" onClick={() => toggleSort(c.key)} className={cn("inline-flex items-center gap-1 hover:text-foreground", sort?.key === c.key && "text-foreground")}>
                      {c.label}
                      {sort?.key === c.key ? <Glyph name={sort.dir === 1 ? "arrow-up" : "arrow-down"} size={11} /> : null}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, k) => {
                const at = rowIndex.get(r) ?? -1;
                const isOpen = open.has(at);
                // A row with a cut cell opens in full on a click or Enter (and closes again), unless the card gave rows their own click.
                const opens = !clickable && (isOpen || cut.has(k));
                const toggle = () =>
                  setOpen((prev) => {
                    const next = new Set(prev);
                    if (next.has(at)) next.delete(at);
                    else next.add(at);
                    return next;
                  });
                return (
                  <tr
                    key={k}
                    className={cn("group", (clickable || opens) && "cursor-pointer outline-none focus-visible:bg-state-hover")}
                    onClick={
                      clickable
                        ? () => env.run(props.onRowClick, [r])
                        : opens
                          ? (e) => {
                              // A link or button inside the row does its own thing, and selecting text isn't a click on the row.
                              if ((e.target as HTMLElement).closest("a, button, input, select, textarea") || String(getSelection() ?? "")) return;
                              toggle();
                            }
                          : undefined
                    }
                    onKeyDown={
                      clickable || opens
                        ? (e) => e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), clickable ? env.run(props.onRowClick, [r]) : toggle())
                        : undefined
                    }
                    tabIndex={clickable || opens ? 0 : undefined}
                    aria-expanded={opens ? isOpen : undefined}
                    title={opens && !isOpen ? "Show the whole row" : undefined}
                  >
                    {cols.map((c) => (
                      <Cell key={c.key} col={c} row={r} open={isOpen} />
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {!shown.length ? <div className="py-4 text-center text-xs text-muted-foreground">{query ? "No rows match" : "No rows"}</div> : null}
      {pages > 1 ? (
        <div className="mt-2 flex items-center justify-end gap-1 text-xs text-muted-foreground">
          <span className="mr-2 tabular-nums">
            Page {page + 1} of {pages}
          </span>
          <button type="button" className="rounded-md px-2 py-1 hover:bg-state-hover disabled:opacity-40" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page">
            <Glyph name="chevron-left" size={14} />
          </button>
          <button type="button" className="rounded-md px-2 py-1 hover:bg-state-hover disabled:opacity-40" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page">
            <Glyph name="chevron-right" size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function useCellContent(col: Column, row: Record<string, unknown>): { content: React.ReactNode; color: string | undefined; value: unknown } {
  const env = useEnv();
  const value = row[col.key];
  let tone: unknown = col.tone;
  let content: React.ReactNode;
  try {
    if (isFnValue(col.tone)) tone = env.runtime.interp.call(col.tone, [value, row]);
    if (isFnValue(col.render)) content = renderElementValue(env.runtime.interp.call(col.render, [value, row]));
    else if (isElementValue(value)) content = renderElementValue(value);
    else content = col.format ? fmt(value, col.format) : value == null ? "" : typeof value === "number" ? fmt(value, "number") : toText(value);
    if (typeof content === "string" && hasInlineMarkdown(content)) content = <InlineMarkdown text={content} />;
  } catch (e) {
    content = <span className="text-destructive">{e instanceof Error ? e.message : String(e)}</span>;
  }
  const color = toneColor(env.palette, tone) ?? undefined;
  return { content, color, value };
}

function Cell({ col, row, open = false }: { col: Column; row: Record<string, unknown>; open?: boolean }) {
  const { content, color, value } = useCellContent(col, row);
  return (
    <td
      title={!col.wrap && !open && typeof value === "string" && value.length > 40 ? value : undefined}
      className={cn(
        col.wrap ? "whitespace-normal leading-snug" : open ? cn("whitespace-normal leading-snug", col.fluid ? "w-full max-w-0" : "max-w-[28rem]") : col.fluid ? "w-full max-w-0 truncate" : "max-w-[28rem] truncate",
        "border-b border-border/60 px-2 align-top first:pl-0 last:pr-0 group-last:border-b-0 group-hover:bg-state-hover/50",
        col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "",
      )}
      style={{
        ...(color ? { color } : {}),
        ...(col.wrap ? { minWidth: col.fluid ? "14rem" : "9rem", maxWidth: col.fluid ? undefined : "24rem", textWrap: "pretty", overflowWrap: "anywhere" } : {}),
        // An opened row breaks a long value (a URL, a path) anywhere, so the table never grows past the card.
        ...(open && !col.wrap ? { overflowWrap: "anywhere" } : {}),
      }}
    >
      {content}
    </td>
  );
}

/**
 * One block per row: the row's number, name and status chips on one line, its sentence under them,
 * then every other column as a label and its value.
 */
function StackedRows({ cols, rows, onRowClick }: { cols: Column[]; rows: Record<string, unknown>[]; onRowClick: ((r: Record<string, unknown>) => void) | null }) {
  const { index, head, chips, body, rest } = useMemo(() => stackLayout(cols), [cols]);
  return (
    <ul className="divide-y divide-border/60">
      {rows.map((r, k) => (
        <li
          key={k}
          className={cn("grid gap-x-2 py-2.5 first:pt-0.5", index ? "grid-cols-[auto_minmax(0,1fr)]" : "grid-cols-1", onRowClick && "cursor-pointer outline-none focus-visible:bg-state-hover")}
          onClick={onRowClick ? () => onRowClick(r) : undefined}
          onKeyDown={onRowClick ? (e) => e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onRowClick(r)) : undefined}
          tabIndex={onRowClick ? 0 : undefined}
        >
          {index ? <StackedValue col={index} row={r} className="text-[13px] leading-snug tabular-nums text-muted-foreground" /> : null}
          <div className="min-w-0">
            <div className="flex min-w-0 items-start gap-2 text-[13px] leading-snug">
              <StackedValue col={head} row={r} className={cn("min-w-0 flex-1", body && "font-medium")} />
              {chips.length ? (
                <span className="flex min-w-0 max-w-[50%] flex-wrap justify-end gap-1">
                  {chips.map((c) => (
                    <StackedChip key={c.key} col={c} row={r} />
                  ))}
                </span>
              ) : null}
            </div>
            {body ? <StackedValue col={body} row={r} className="mt-1 block text-[13px] leading-snug" /> : null}
            {rest.length ? (
              <dl className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
                {rest.map((c) => (
                  <div key={c.key} className="flex min-w-0 max-w-full items-baseline gap-1.5">
                    <dt className="shrink-0 text-muted-foreground">{c.label}</dt>
                    <dd className="min-w-0" style={{ overflowWrap: "anywhere" }}>
                      <StackedValue col={c} row={r} />
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function StackedValue({ col, row, className }: { col: Column; row: Record<string, unknown>; className?: string }) {
  const { content, color } = useCellContent(col, row);
  return (
    <span className={className} style={{ overflowWrap: "anywhere", ...(color ? { color } : {}) }}>
      {content}
    </span>
  );
}

/** A status value as a chip: in the card's tone for the column, else the tone the word carries, else quiet. A Badge draws itself. */
function StackedChip({ col, row }: { col: Column; row: Record<string, unknown> }) {
  const env = useEnv();
  const { content, color, value } = useCellContent(col, row);
  if (value == null || value === "") return null;
  if (isElementValue(value) || col.render) return <span className="inline-flex">{content}</span>;
  const ink = color ?? toneColor(env.palette, statusTone(value)) ?? undefined;
  return (
    <span
      className={cn("inline-flex h-5 max-w-full items-center truncate rounded-full px-2 text-[11.5px] font-medium leading-none", !ink && "bg-muted text-muted-foreground")}
      style={ink ? { background: `color-mix(in oklab, ${ink} 14%, transparent)`, color: ink } : undefined}
      title={col.label}
    >
      {content}
    </span>
  );
}

export function JsonView({ props }: ViewProps) {
  if (isPendingValue(props.value)) return <Shimmer className="h-24" />;
  return (
    <div className="min-w-0 overflow-x-auto rounded-lg bg-muted/40 p-2.5 font-mono text-[12px] leading-relaxed ring-1 ring-border">
      {str(props.label) ? <div className="mb-1 font-sans text-xs text-muted-foreground">{str(props.label)}</div> : null}
      <JsonNode value={props.value} depth={0} open={num(props.depth) ?? 2} />
    </div>
  );
}

function JsonNode({ value, depth, open, name }: { value: unknown; depth: number; open: number; name?: string }) {
  const { palette } = useEnv();
  const [expanded, setExpanded] = useState(depth < open);
  const label = name !== undefined ? <span className="text-muted-foreground">{name}: </span> : null;
  if (value === null || typeof value !== "object") {
    // Theme-derived ink, readable in light and dark: strings good, numbers info, the rest a series hue.
    const color = typeof value === "string" ? palette.tone.good : typeof value === "number" ? palette.tone.info : palette.series[2];
    return (
      <div className="flex min-w-0 items-center gap-1">
        {/* The width of a chevron, so leaf keys line up with their expandable siblings. */}
        <span className="w-[11px] shrink-0" aria-hidden />
        <span className="min-w-0 truncate">
          {label}
          <span style={{ color }}>{typeof value === "string" ? JSON.stringify(value) : String(value)}</span>
        </span>
      </div>
    );
  }
  const entries = Array.isArray(value) ? value.map((v, k) => [String(k), v] as const) : Object.entries(value);
  const brackets = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  return (
    <div>
      <button type="button" onClick={() => setExpanded(!expanded)} className="inline-flex items-center gap-1 hover:text-foreground" aria-expanded={expanded}>
        <Glyph name="chevron-right" size={11} className={cn("text-muted-foreground transition-transform", expanded && "rotate-90")} />
        {label}
        <span className="text-muted-foreground">
          {brackets[0]}
          {!expanded ? ` ${entries.length} ${Array.isArray(value) ? "items" : "keys"} ${brackets[1]}` : ""}
        </span>
      </button>
      {expanded ? (
        <>
          <div className="ml-[5px] border-l border-border pl-2.5">
            {entries.slice(0, 500).map(([k, v]) => (
              <JsonNode key={k} name={k} value={v} depth={depth + 1} open={open} />
            ))}
            {entries.length > 500 ? <div className="pl-[15px] text-muted-foreground">{entries.length - 500} more</div> : null}
          </div>
          <div className="pl-[15px] text-muted-foreground">{brackets[1]}</div>
        </>
      ) : null}
    </div>
  );
}

export function SegmentedBarView({ props }: ViewProps) {
  const { palette } = useEnv();
  const parts = (Array.isArray(props.parts) ? props.parts : []) as { label?: unknown; value?: unknown; tone?: unknown }[];
  const values = parts.map((p) => Math.max(0, num(p.value) ?? 0));
  const total = num(props.total) ?? values.reduce((a, b) => a + b, 0);
  // Toned parts keep their meaning; untoned parts are the accent first, then quiet neutrals.
  // When a toned part already looks like the accent (an amber theme with a warn part), skip the accent.
  const toned = parts.map((p) => toneColor(palette, p.tone)).filter((c): c is string => Boolean(c));
  let untoned = toned.some((c) => tooClose(c, palette.accent)) ? 1 : 0;
  const neutralAt = (n: number) => (n === 0 ? palette.accent : `color-mix(in oklab, ${palette.tone.neutral} ${Math.max(28, 70 - n * 14)}%, transparent)`);
  const colors = parts.map((p) => (toneColor(palette, p.tone) ?? neutralAt(untoned++)));
  const color = (_p: { tone?: unknown }, k: number) => colors[k];
  return (
    <div className="min-w-0">
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={parts.map((p, k) => `${toText(p.label)} ${values[k]}`).join(", ")}>
        {parts.map((p, k) => (values[k] > 0 ? <div key={k} className="iris-bar h-full min-w-1.5 first:rounded-l-full last:rounded-r-full" style={{ flex: `${values[k] / (total || 1)} 1 0%`, background: color(p, k) }} /> : null))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {parts.map((p, k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: color(p, k) }} />
            <span className="text-muted-foreground">{toText(p.label)}</span>
            <span className="tabular-nums">{fmt(values[k], props.format)}</span>
            {total ? <span className="tabular-nums text-muted-foreground">{Math.round((values[k] / total) * 100)}%</span> : null}
          </span>
        ))}
      </div>
    </div>
  );
}

export function SparklineView({ props }: ViewProps) {
  const { palette } = useEnv();
  const values = Array.isArray(props.values) ? props.values.map(Number).filter(Number.isFinite) : [];
  const tone = toneColor(palette, props.tone) ?? palette.accent;
  return <SparkPath values={values} color={tone} width={num(props.width) ?? 96} height={24} area={props.area !== false} className="inline-block align-middle" />;
}

export function CalendarHeatmapView({ props }: ViewProps) {
  const { palette } = useEnv();
  const counts = new Map<string, number>();
  if (Array.isArray(props.days)) for (const d of props.days as { date?: unknown; value?: unknown }[]) counts.set(toText(d.date), num(d.value) ?? 0);
  else if (props.days && typeof props.days === "object") for (const [k, v] of Object.entries(props.days)) counts.set(k, num(v) ?? 0);
  const weeks = Math.round(Math.max(4, Math.min(53, num(props.weeks) ?? 26)));
  const dates = [...counts.keys()].sort();
  const end = dates.length ? new Date(`${dates[dates.length - 1]}T00:00:00Z`) : new Date();
  const endDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() + (6 - end.getUTCDay())));
  const max = Math.max(1, ...counts.values());
  const color = palette.accent;
  const cells: { date: string; value: number }[] = [];
  for (let k = weeks * 7 - 1; k >= 0; k--) {
    const d = new Date(endDay.getTime() - k * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    cells.push({ date: key, value: counts.get(key) ?? 0 });
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return <HeatmapGrid cells={cells} weeks={weeks} max={max} color={color} footer={`${total.toLocaleString("en-US")} ${str(props.label)?.toLowerCase() ?? "events"} in ${weeks} weeks`} />;
}

const GAP = 3;
const DAY_LABEL_W = 26;

/** The grid fills the card: cells grow to fit up to 16 px; past the 9 px floor it scrolls, opened at the newest week. */
function HeatmapGrid({ cells, weeks, max, color, footer }: { cells: { date: string; value: number }[]; weeks: number; max: number; color: string; footer: string }) {
  const box = useRef<HTMLDivElement | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  // Measured before paint, so the first frame already has its fitted cell size.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const size = width ? Math.max(9, Math.min(16, Math.floor((width - DAY_LABEL_W - GAP * (weeks - 1)) / weeks))) : 11;
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [size, weeks]);
  const months: { col: number; label: string }[] = [];
  for (let w = 0; w < weeks; w++) {
    const d = new Date(`${cells[w * 7].date}T00:00:00Z`);
    const prev = w ? new Date(`${cells[(w - 1) * 7].date}T00:00:00Z`) : null;
    if (!prev || prev.getUTCMonth() !== d.getUTCMonth()) months.push({ col: w, label: d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) });
  }
  // A month that starts in the last two columns has no room for its name.
  const shown = months.filter((m, k) => (k === 0 ? months.length < 2 || months[1].col - m.col >= 3 : weeks - m.col >= 2));
  return (
    <div ref={box} className="min-w-0">
      <div ref={scroller} className="iris-scroll-x overflow-x-auto" style={{ maskImage: "none", animation: "none" }}>
        <div className="grid w-max text-[10.5px] text-muted-foreground" style={{ gridTemplateColumns: `${DAY_LABEL_W}px repeat(${weeks}, ${size}px)`, columnGap: GAP, rowGap: GAP, gridTemplateRows: `14px repeat(7, ${size}px)` }}>
          {shown.map((m) => (
            <span key={m.col} className="whitespace-nowrap leading-none" style={{ gridColumn: m.col + 2, gridRow: 1 }}>
              {m.label}
            </span>
          ))}
          {/* One sticky column holds the weekday names, so scrolled cells never show beside them. */}
          <span className="sticky left-0 z-[1] grid bg-card" style={{ gridColumn: 1, gridRow: "2 / -1", gridTemplateRows: `repeat(7, ${size}px)`, rowGap: GAP }}>
            {["", "Mon", "", "Wed", "", "Fri", ""].map((d, k) => (
              <span key={k} className="self-center leading-none">
                {d}
              </span>
            ))}
          </span>
          {cells.map((c, k) => (
            <div
              key={c.date}
              title={`${c.date}: ${c.value}`}
              className="rounded-[3px]"
              style={{ gridColumn: Math.floor(k / 7) + 2, gridRow: (k % 7) + 2, background: c.value ? `color-mix(in oklab, ${color} ${Math.round(25 + (c.value / max) * 75)}%, transparent)` : "var(--muted)" }}
            />
          ))}
        </div>
      </div>
      <div className="mt-1.5 text-xs text-muted-foreground">{footer}</div>
    </div>
  );
}

/** A pinned header's paint: the surface behind the card. Columns have no gaps (each cell draws an inset tile), so nothing shows beside it. */
const PINNED = { background: "var(--iris-surface, var(--card))" } as const;

export function HeatmapView({ props }: ViewProps) {
  const env = useEnv();
  // The pinned row names are painted in the real surface behind the card (a picker's panel, a
  // card, a muted box), so cells scrolling under them never show through.
  const scroller = useRef<HTMLDivElement>(null);
  const pending = isPendingValue(props.data);
  const grid = useMemo(() => heatGrid(pending ? [] : props.data, props.rows, props.columns), [pending, props.data, props.rows, props.columns]);
  // Read once the scroller mounts and again when the theme changes, not on every render (it forces a layout).
  const drawn = !pending && grid.rows.length > 0 && grid.columns.length > 0;
  useLayoutEffect(() => {
    const el = scroller.current;
    const bg = el && surfaceBehind(el);
    if (el && bg) el.style.setProperty("--iris-surface", bg);
  }, [drawn, env.palette]);
  if (pending) return <Shimmer className="h-32 w-full" />;
  if (!grid.rows.length || !grid.columns.length) return <div className="text-xs text-muted-foreground">Heatmap has no cells</div>;
  const domain = Array.isArray(props.domain) ? props.domain.map(num) : [];
  const lo = domain[0] ?? grid.min;
  const hi = domain[1] ?? grid.max;
  const mid = num(props.mid);
  const down = betterWay(props.better) === "down";
  const show = (v: number) => fmt(v, props.format);
  const ramp = sequentialRamp(env.palette, 9);
  // Sequential: the theme's ramp, light to deep. With mid: good above it and bad below (or the
  // other way when lower is better), stronger the further a value sits from mid.
  const paint = (v: number): { fill: string; ink?: string } => {
    if (mid == null) {
      const fill = ramp[Math.round(heatPosition(v, lo, hi) * (ramp.length - 1))];
      return { fill, ink: inkOn(fill) };
    }
    const reach = Math.max(Math.abs(lo - mid), Math.abs(hi - mid)) || 1;
    const t = Math.min(1, Math.abs(v - mid) / reach);
    const tone = v === mid ? env.palette.tone.neutral : (v > mid) !== down ? env.palette.tone.good : env.palette.tone.bad;
    // The fill is the tone over the card; only where it is nearly solid does the tone's own ink apply.
    const strength = Math.round(8 + t * 80);
    return { fill: `color-mix(in oklab, ${tone} ${strength}%, transparent)`, ink: strength >= 78 ? inkOn(tone) : undefined };
  };
  const legend =
    mid == null
      ? `linear-gradient(to right, ${ramp.join(", ")})`
      : `linear-gradient(to right, ${down ? env.palette.tone.good : env.palette.tone.bad}, transparent, ${down ? env.palette.tone.bad : env.palette.tone.good})`;
  const values = props.values !== false;
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{str(props.title)}</span>
        <span className="flex shrink-0 items-center gap-1.5 tabular-nums" aria-label={`Scale from ${show(lo)} to ${show(hi)}${mid != null ? `, centered on ${show(mid)}` : ""}`}>
          {show(lo)}
          <span className="h-2 w-20 rounded-full shadow-[0_0_0_1px_var(--border)]" style={{ background: legend }} />
          {show(hi)}
        </span>
      </div>
      {/* Many columns scroll sideways; the row names stay pinned at the left edge. */}
      <div ref={scroller} className="iris-scroll-x -m-0.5 overflow-x-auto p-0.5">
        <table className="border-separate border-spacing-x-0 border-spacing-y-[3px] text-[11.5px]">
          <thead>
            <tr>
              <th className="sticky left-0 z-[1]" style={PINNED}>
                <span className="sr-only">Row</span>
              </th>
              {grid.columns.map((c) => (
                <th key={c} scope="col" className="max-w-[7rem] truncate px-[5px] pb-0.5 text-center font-normal text-muted-foreground" title={c}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.rows.map((r, i) => (
              <tr key={r}>
                <th scope="row" className="sticky left-0 z-[1] max-w-[10rem] truncate pr-2 text-left text-[12.5px] font-normal" style={PINNED} title={r}>
                  {r}
                </th>
                {grid.values[i].map((v, j) => {
                  const label = `${r}, ${grid.columns[j]}: ${v == null ? "no value" : show(v)}`;
                  if (v == null) {
                    return (
                      <td key={j} title={label} aria-label={label} className="p-0">
                        <div className="mx-[1.5px] grid h-8 min-w-[2.75rem] place-items-center rounded-[5px] text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">–</div>
                      </td>
                    );
                  }
                  const p = paint(v);
                  return (
                    <td key={j} title={label} aria-label={label} className="p-0">
                      <div className="mx-[1.5px] grid h-8 min-w-[2.75rem] place-items-center rounded-[5px] px-1 font-medium tabular-nums" style={{ background: p.fill, color: p.ink }}>
                        {values ? show(v) : null}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
