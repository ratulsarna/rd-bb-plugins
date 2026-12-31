// Claims (chunk "proof"): statements with a verdict and what it rests on, the ones that don't hold
// first. Reading the data lives in core/claims.ts.

import { Glyph, Shimmer, cn, str, useEnv } from "@iris/ui";
import { useMemo, useState } from "react";
import { type Claim, type Verdict, VERDICTS, claimsLine, normalizeClaims, orderClaims } from "../../core/claims";
import { isPendingValue } from "../../core/evaluate";
import { whenLabel } from "../../core/proof";
import type { Tone } from "../../ui/palette";
import type { ViewProps } from "../../ui/render";
import { Caption, EvidenceItem, LINK, Nothing, Problems, Rich, WRAP, useMore } from "./kit";

const LOOK: Record<Verdict, { tone: Tone; icon: string; label: string }> = {
  refuted: { tone: "bad", icon: "circle-x", label: "Refuted" },
  unproven: { tone: "neutral", icon: "circle-dashed", label: "Unproven" },
  partly: { tone: "warn", icon: "circle-minus", label: "Partly" },
  confirmed: { tone: "good", icon: "circle-check", label: "Confirmed" },
};
/** Evidence shown before the rest folds. */
const EVIDENCE_SHOWN = 2;

export function ClaimsView({ props }: ViewProps) {
  const pending = isPendingValue(props.items) || (Array.isArray(props.items) && props.items.some(isPendingValue));
  const model = useMemo(() => (pending ? null : normalizeClaims(props.items)), [pending, props.items]);
  const claims = useMemo(() => (model ? (props.order === "given" ? model.claims : orderClaims(model.claims)) : []), [model, props.order]);
  const [shown, more] = useMore(claims.length, 20, "claims");
  const { palette } = useEnv();
  if (!model) return <Shimmer className="h-40" />;
  const title = str(props.title);
  if (!claims.length)
    return (
      <div>
        <Caption title={title} />
        <Nothing>No claims to show</Nothing>
        <Problems items={model.problems} />
      </div>
    );
  return (
    <div className="min-w-0">
      {title ? <div className="mb-1 text-[12.5px] text-muted-foreground">{title}</div> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[14.5px] font-semibold tracking-[-0.01em]">{claimsLine(model)}</span>
        {VERDICTS.filter((v) => v !== "confirmed" && model.counts[v]).map((v) => (
          <span key={v} className={cn("inline-flex items-center gap-1 text-[12.5px] tabular-nums", LOOK[v].tone === "neutral" && "text-muted-foreground")} style={LOOK[v].tone === "neutral" ? undefined : { color: palette.tone[LOOK[v].tone] }}>
            <Glyph name={LOOK[v].icon} size={13} />
            {model.counts[v]} {LOOK[v].label.toLowerCase()}
          </span>
        ))}
      </div>
      <ul className="mt-1.5 [&>li+li]:border-t [&>li+li]:border-border/70">
        {claims.slice(0, shown).map((c, k) => (
          <ClaimRow key={k} claim={c} />
        ))}
      </ul>
      {more}
      <Problems items={model.problems} />
    </div>
  );
}

function ClaimRow({ claim: c }: { claim: Claim }) {
  const { palette } = useEnv();
  const [all, setAll] = useState(false);
  const look = LOOK[c.verdict];
  const color = look.tone === "neutral" ? "var(--muted-foreground)" : palette.tone[look.tone];
  const folded = c.evidence.length > EVIDENCE_SHOWN + 1 && !all;
  const evidence = folded ? c.evidence.slice(0, EVIDENCE_SHOWN) : c.evidence;
  const left = c.evidence.length - evidence.length;
  const checked = [c.by ? `Checked by ${c.by}` : c.when ? "Checked" : "", c.when ? whenLabel(c.when) : ""].filter(Boolean).join(c.by ? ", " : " ");
  return (
    <li className="flex min-w-0 gap-2.5 py-2.5">
      <Glyph name={look.icon} size={16} color={color} className="mt-px" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline justify-between gap-3">
          <div className="min-w-0 text-[13.5px] leading-snug [text-wrap:pretty]" style={WRAP}>
            <Rich text={c.claim} />
          </div>
          <span className="shrink-0 text-xs font-medium" style={{ color }}>
            {look.label}
          </span>
        </div>
        {c.correction ? (
          <p className="mt-1 text-[12.5px] leading-snug [text-wrap:pretty]" style={WRAP}>
            <span className="text-muted-foreground">Instead: </span>
            <Rich text={c.correction} />
          </p>
        ) : null}
        {c.note ? (
          <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground [text-wrap:pretty]" style={WRAP}>
            <Rich text={c.note} />
          </p>
        ) : null}
        {evidence.length ? (
          <ul className="mt-1.5 flex min-w-0 flex-col gap-1.5" aria-label="Evidence">
            {evidence.map((e, k) => (
              <li key={k} className="min-w-0">
                <EvidenceItem evidence={e} />
              </li>
            ))}
          </ul>
        ) : c.verdict === "confirmed" || c.verdict === "refuted" ? (
          <p className="mt-1 text-[12px] text-muted-foreground">No evidence given</p>
        ) : null}
        {left > 0 || all ? (
          <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={cn("iris-hit mt-1 rounded-sm text-[12px] text-muted-foreground", LINK)}>
            {all ? "Show less evidence" : `Show ${left} more pieces of evidence`}
          </button>
        ) : null}
        {checked ? <div className="mt-1 text-[11.5px] text-muted-foreground">{checked}</div> : null}
      </div>
    </li>
  );
}
