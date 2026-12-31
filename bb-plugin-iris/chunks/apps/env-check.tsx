// EnvCheck (chunk "apps"): which settings exist in which environment. core/envcheck.ts reads the
// props and drops everything that could be a value; this view only ever sees its model, and never
// hands the raw props to an error, a tooltip or saved state.

import { Glyph, InlineError, Shimmer, cn, useEnv, useWidth } from "@iris/ui";
import { useMemo, useState } from "react";
import { type EnvModel, type EnvRow, type EnvState, envCounts, readEnv } from "../../core/envcheck";
import { isPendingValue } from "../../core/evaluate";
import type { ViewProps } from "../../ui/render";
import { FOCUS, Nothing } from "../agents-kit";

const STATE: Record<EnvState, { icon: string; word: string }> = {
  present: { icon: "check", word: "Set" },
  missing: { icon: "circle-dashed", word: "Missing" },
  different: { icon: "circle-alert", word: "Different" },
  unknown: { icon: "circle-minus", word: "Not checked" },
};
const PAGE = 40;
const pendingIn = (v: unknown) => isPendingValue(v) || (!!v && typeof v === "object" && Object.values(v).some(isPendingValue));
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function useStateColor() {
  const { palette } = useEnv();
  // Missing alarms only where it is required; elsewhere it is a fact.
  return (s: EnvState, required: boolean): string | undefined => (s === "missing" && required ? palette.tone.bad : s === "different" ? palette.tone.warn : undefined);
}

export function EnvCheckView({ props }: ViewProps) {
  const pending = pendingIn(props.vars);
  const { palette } = useEnv();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [limit, setLimit] = useState(PAGE);
  const read = useMemo(() => (pending ? null : readEnv(props.vars, props)), [pending, props.vars, props.environments, props.required, props.title]);
  if (!read) return <Shimmer className="h-40 w-full" />;
  const { model, title, problems } = read;
  if (!model.environments.length && !model.rows.length && !model.dropped && problems.length) return <InlineError error={new Error(problems[0])} context="<EnvCheck>" />;
  const n = envCounts(model);
  const table = width >= 220 + model.environments.length * 104;
  const facts = [
    n.requiredMissing ? { text: `${plural(n.requiredMissing, "required setting")} missing`, color: palette.tone.bad } : null,
    n.missing - n.requiredMissing ? { text: `${n.missing - n.requiredMissing} ${n.requiredMissing ? (n.missing - n.requiredMissing === 1 ? "other missing" : "others missing") : "missing"} somewhere` } : null,
    n.different ? { text: `${n.different} different`, color: palette.tone.warn } : null,
    model.rows.length ? { text: n.complete === model.rows.length ? `All ${plural(n.complete, "setting")} set everywhere` : `${n.complete} set everywhere` } : null,
  ].filter((f): f is { text: string; color?: string } => !!f);
  return (
    <div ref={ref} className="min-w-0">
      {title ? <div className="mb-1 text-[13.5px] font-semibold [overflow-wrap:anywhere]">{title}</div> : null}
      {facts.length ? (
        <div className="mb-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
          {facts.map((f) => (
            <span key={f.text} className={f.color ? "font-medium" : undefined} style={{ color: f.color }}>
              {f.text}
            </span>
          ))}
        </div>
      ) : null}
      {!model.rows.length ? <Nothing>No settings listed</Nothing> : table ? <Matrix model={model} limit={limit} label={title ?? "Settings by environment"} /> : <Stack model={model} limit={limit} label={title ?? "Settings by environment"} />}
      {model.rows.length > limit ? (
        <button type="button" onClick={() => setLimit(limit + 200)} className={cn("iris-hit mt-2 rounded-full px-3 py-1 text-[12.5px] font-medium ring-1 ring-border hover:bg-state-hover", FOCUS)}>
          Show {Math.min(200, model.rows.length - limit)} more of {(model.rows.length - limit).toLocaleString("en-US")}
        </button>
      ) : null}
      {model.moreEnvironments ? <p className="mt-2 text-xs text-muted-foreground">{plural(model.moreEnvironments, "more environment")} not shown</p> : null}
      {model.dropped ? (
        <p role="note" className="mt-2.5 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Glyph name="eye-off" size={13} className="mt-px" />
          <span className="min-w-0">Values are never shown. {plural(model.dropped, "entry", "entries")} that looked like {model.dropped === 1 ? "a value was" : "values were"} left out of this card.</span>
        </p>
      ) : null}
    </div>
  );
}

function Name({ row, as: As = "div" }: { row: EnvRow; as?: "div" | "span" }) {
  return (
    <As className="min-w-0">
      <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{row.name}</span>
      {row.required ? <span className="ml-2 whitespace-nowrap text-[11.5px] text-muted-foreground">Required</span> : null}
      {row.note ? <span className="mt-0.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]">{row.note}</span> : null}
    </As>
  );
}

function Matrix({ model, limit, label }: { model: EnvModel; limit: number; label: string }) {
  const color = useStateColor();
  return (
    <table className="w-full border-collapse text-left" aria-label={label} style={{ tableLayout: "fixed" }}>
      <colgroup>
        <col />
        {model.environments.map((_, k) => (
          <col key={k} style={{ width: 104 }} />
        ))}
      </colgroup>
      <thead>
        <tr className="border-b border-border text-xs text-muted-foreground">
          <th scope="col" className="py-1.5 pr-3 font-normal">
            Setting
          </th>
          {model.environments.map((e, k) => (
            <th key={k} scope="col" style={{ verticalAlign: "bottom" }} className="py-1.5 pr-2 font-normal [overflow-wrap:anywhere]">
              {e}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {model.rows.slice(0, limit).map((r, k) => (
          <tr key={r.name} className="align-top" style={{ borderTop: k ? "1px solid var(--border)" : undefined }}>
            <th scope="row" className="py-1.5 pr-3 font-normal">
              <Name row={r} />
            </th>
            {r.cells.map((c, i) => (
              <td key={i} className="py-1.5 pr-2 text-[12.5px]" style={{ color: color(c, r.required) }}>
                <span style={{ height: 24, verticalAlign: "top" }} className={cn("inline-flex items-center gap-1.5", !color(c, r.required) && "text-muted-foreground", color(c, r.required) && "font-medium")}>
                  <Glyph name={STATE[c].icon} size={14} />
                  {c === "present" ? <span className="sr-only">Set</span> : STATE[c].word}
                </span>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const ORDER: EnvState[] = ["missing", "different", "unknown", "present"];

/** Narrow cards: each setting with a line per state, naming the environments. */
function Stack({ model, limit, label }: { model: EnvModel; limit: number; label: string }) {
  const color = useStateColor();
  return (
    <ul className="divide-y divide-border" aria-label={label}>
      {model.rows.slice(0, limit).map((r) => (
        <li key={r.name} className="min-w-0 py-2">
          <Name row={r} />
          <div className="mt-1 flex flex-col gap-0.5">
            {ORDER.map((s) => {
              const where = model.environments.filter((_, k) => r.cells[k] === s);
              if (!where.length) return null;
              const c = color(s, r.required);
              return (
                <span key={s} className={cn("flex items-start gap-1.5 text-[12.5px] leading-snug", !c && "text-muted-foreground")}>
                  <Glyph name={STATE[s].icon} size={14} color={c} className="mt-px" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className={c ? "font-medium" : undefined} style={{ color: c }}>
                      {STATE[s].word}
                    </span>{" "}
                    {where.length === model.environments.length && where.length > 1 ? "everywhere" : `in ${where.join(", ")}`}
                  </span>
                </span>
              );
            })}
          </div>
        </li>
      ))}
    </ul>
  );
}
