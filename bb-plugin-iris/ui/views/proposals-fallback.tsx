// Proposals' plain version, kept in the main bundle: when a bb client cannot load the "review"
// chunk, the person still sees every item and can pick, write a note and send the same answer
// ({ picks, notes, note }). No evidence panels, groups or shortcuts: only what it takes to answer.
import { useMemo, useState } from "react";
import { type ProposalsAnswer, displayOrder, finalAnswer, hasPlainSubmit, normalizeProposals, readAnswer, stateName, submitLabel, togglePick, withOtherAnswers } from "../../core/proposals";
import { useEnv } from "../env";
import type { ViewProps } from "../render";
import { useBound } from "./inputs";
import { str } from "./kit";

export function ProposalsFallbackView({ props }: ViewProps) {
  const env = useEnv();
  const key = JSON.stringify(props.items ?? null);
  const items = useMemo(() => displayOrder(normalizeProposals(props.items).items), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const plainSubmit = Boolean(env.submit) && hasPlainSubmit(env.runtime.program.nodes);
  const [bound, setBound, name] = useBound({ bind: stateName(str(props.bind), plainSubmit) });
  const [local, setLocal] = useState<ProposalsAnswer>({ picks: [], notes: {}, note: "" });
  const interactive = Boolean(name) || Boolean(env.submit);
  const answer = readAnswer(name ? bound : local, items);
  const write = (a: ProposalsAnswer) => (name ? setBound(a) : setLocal(a));
  const ownSubmit = interactive && Boolean(env.submit) && !plainSubmit;
  const label = submitLabel(str(props.action) ?? "Build", finalAnswer(answer, items));
  return (
    <div className="min-w-0 text-[13.5px]">
      {str(props.label) ? <p className="mb-2 text-[12.5px] text-muted-foreground">{str(props.label)}</p> : null}
      <ol className="flex min-w-0 flex-col gap-2">
        {items.map((item, k) => (
          <li key={item.id} className="min-w-0">
            <label className="flex min-w-0 items-start gap-2">
              {interactive ? <input type="checkbox" checked={answer.picks.includes(item.id)} onChange={() => write(togglePick(answer, item.id, items))} className="mt-1 size-4 shrink-0" /> : <span className="w-4 shrink-0 text-right tabular-nums text-muted-foreground">{k + 1}</span>}
              <span className="min-w-0">
                <span className="font-medium">{item.title}</span>
                {item.recommended ? <span className="text-muted-foreground"> (recommended)</span> : null}
                {item.detail ? <span className="block text-[12.5px] text-muted-foreground">{item.detail}</span> : null}
              </span>
            </label>
          </li>
        ))}
      </ol>
      {interactive ? <textarea rows={2} value={answer.note} placeholder="Note for the agent (optional)" onChange={(e) => write({ ...answer, note: e.target.value })} className="mt-3 w-full rounded-lg bg-card px-3 py-2 ring-1 ring-border" /> : null}
      {ownSubmit ? (
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            disabled={!label}
            onClick={() => env.submit?.(withOtherAnswers(env.runtime.answers(), name, finalAnswer(answer, items)))}
            className="h-8 rounded-full bg-foreground px-4 text-[13px] font-medium text-background disabled:opacity-50"
          >
            {label ?? "Build"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
