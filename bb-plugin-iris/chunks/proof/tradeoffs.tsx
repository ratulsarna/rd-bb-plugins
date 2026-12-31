// Tradeoffs (chunk "proof"): a few options side by side in words, the same questions answered for
// each, one quietly marked as recommended. With bind (or in an iris_ask picker) each option's name
// is a radio. Reading the data lives in core/tradeoffs.ts.

import { Chip, InlineError, Shimmer, cn, same, str, useBound, useEnv, useRovingGroup, useWidth } from "@iris/ui";
import { useId, useMemo, type CSSProperties, type MouseEvent } from "react";
import { isPendingValue } from "../../core/evaluate";
import { hasPlainSubmit } from "../../core/proposals";
import { FACET_LABEL, type Facet, type Option, columnsFor, normalizeTradeoffs } from "../../core/tradeoffs";
import type { ViewProps } from "../../ui/render";
import { FOCUS, Nothing, Problems, Rich, WRAP } from "./kit";

export function TradeoffsView({ props }: ViewProps) {
  const env = useEnv();
  const pending = isPendingValue(props.options) || (Array.isArray(props.options) && props.options.some(isPendingValue));
  const { options, facets, problems } = useMemo(() => normalizeTradeoffs(pending ? undefined : props.options, props.recommend), [pending, props.options, props.recommend]);
  // In a picker whose <Submit> sends the card's states, a pick needs a state even without bind.
  const name = str(props.bind) ?? (env.submit && hasPlainSubmit(env.runtime.program.nodes) ? "choice" : undefined);
  const [value, set] = useBound({ bind: name });
  const picks = Boolean(name);
  const chosen = picks ? options.findIndex((o) => value != null && value !== "" && same(o.value, value)) : -1;
  const roving = useRovingGroup({ count: options.length, active: chosen, orientation: "both", onMove: (k) => set(options[k].value), disabled: () => env.streaming });
  const [ref, width] = useWidth<HTMLDivElement>();
  const labelId = useId();
  if (pending) return <Shimmer className="h-40" />;
  const label = str(props.label);
  if (!options.length) return problems.length ? <InlineError error={new Error(problems[0])} context="<Tradeoffs>" /> : <Nothing>No options to compare</Nothing>;
  const cols = columnsFor(options.length, width);
  return (
    <div ref={ref} className="min-w-0">
      {label ? (
        <div id={labelId} className="mb-2 text-[12.5px] leading-snug text-muted-foreground">
          {label}
        </div>
      ) : null}
      {width ? (
        <div role={picks ? "radiogroup" : "list"} aria-labelledby={label ? labelId : undefined} aria-label={label ? undefined : "Options"} className="grid min-w-0 gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} {...(picks ? roving.group : {})}>
          {options.map((o, k) => (
            <OptionCard key={k} option={o} facets={facets} aligned={cols > 1} on={chosen === k} pick={picks && !env.streaming ? () => set(o.value) : undefined} picks={picks} stop={picks ? roving.item(k) : undefined} />
          ))}
        </div>
      ) : (
        <div className="h-40" />
      )}
      <Problems items={problems} />
    </div>
  );
}

function OptionCard({ option: o, facets, aligned, on, picks, pick, stop }: { option: Option; facets: Facet[]; aligned: boolean; on: boolean; picks: boolean; pick?: () => void; stop?: object }) {
  const uid = useId();
  // Each question sits on the same line in every option of a row, so they read across.
  const rows = facets.length + 1;
  const shape: CSSProperties = aligned ? { display: "grid", gridTemplateRows: "subgrid", gridRow: `span ${rows}`, rowGap: 0 } : { display: "flex", flexDirection: "column" };
  const head = (
    <span className="min-w-0 flex-1">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span id={`${uid}-name`} className="min-w-0 text-[13.5px] font-semibold leading-snug [text-wrap:pretty]" style={WRAP}>
          {o.name}
        </span>
        {o.recommended ? <Chip>Recommended</Chip> : null}
      </span>
      {o.detail ? <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground [text-wrap:pretty]">{o.detail}</span> : null}
    </span>
  );
  // The whole card is a big target for the radio in it; a link, or selecting text to copy, isn't a pick.
  const onCard = (e: MouseEvent) => {
    if ((e.target as Element).closest("a, button") || String(window.getSelection() ?? "")) return;
    pick?.();
  };
  return (
    <div role={picks ? "presentation" : "listitem"} onClick={pick ? onCard : undefined} className={cn("min-w-0 rounded-xl p-3 ring-1 transition-shadow", on ? "iris-picked ring-transparent" : "ring-border", picks && "cursor-pointer", picks && !on && "hover:bg-state-hover")} style={shape}>
      {picks ? (
        <button type="button" role="radio" aria-checked={on} aria-labelledby={`${uid}-name`} aria-describedby={`${uid}-facets`} {...stop} onClick={pick} className={cn("flex min-w-0 items-start gap-2.5 self-start rounded text-left", FOCUS)}>
          <span className={cn("mt-px grid size-4 shrink-0 place-items-center rounded-full ring-[1.5px]", on ? "bg-foreground ring-foreground" : "ring-border")}>{on ? <span className="size-1.5 rounded-full bg-background" /> : null}</span>
          {head}
        </button>
      ) : (
        <div className="flex min-w-0 self-start">{head}</div>
      )}
      <dl id={`${uid}-facets`} style={{ display: "contents" }}>
        {facets.map((f) => (
          <div key={f} className="mt-2.5 min-w-0">
            <dt className="text-[11.5px] text-muted-foreground">{FACET_LABEL[f]}</dt>
            <dd className="mt-0.5 min-w-0 text-[12.5px] leading-snug [text-wrap:pretty]" style={WRAP}>
              <Points items={o.facets[f]} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Points({ items }: { items: string[] }) {
  if (!items.length) return <span className="text-muted-foreground">Not said</span>;
  if (items.length === 1) return <Rich text={items[0]} />;
  return (
    <ul className="space-y-1">
      {items.map((t, k) => (
        <li key={k} className="flex min-w-0 gap-1.5">
          <span aria-hidden className="shrink-0 text-muted-foreground">
            •
          </span>
          <span className="min-w-0">
            <Rich text={t} />
          </span>
        </li>
      ))}
    </ul>
  );
}
