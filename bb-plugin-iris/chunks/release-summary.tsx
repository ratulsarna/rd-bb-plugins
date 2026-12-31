// ReleaseSummary (chunk "tools"): a finished release in one card. What shipped (headline and
// highlights), where (a version, build and state per platform, with its store or beta page), what
// to test, known issues and links. From props, a JSON file, or both (props win). Long
// values wrap and are never cut. In the gallery, with no thread and no data, it shows a sample.

import { Chip, Glyph, InlineError, Prose, Shimmer, cn, str, useEnv } from "@iris/ui";
import { useMemo, type ReactNode } from "react";
import { isPendingValue } from "../core/evaluate";
import { SAMPLE_SUMMARY, SUMMARY_PROPS, type ReleaseSummaryModel, type SummaryEntry, normalizeReleaseSummary, platformLine, summaryState } from "../core/release-summary";
import type { ViewProps } from "../ui/render";
import { useReleaseFile } from "./release";
import type { ReleaseStatus } from "../core/release";
import { useWidth } from "./tools-kit";

export function ReleaseSummaryView({ props }: ViewProps) {
  const env = useEnv();
  const file = str(props.file);
  const inline: Record<string, unknown> = {};
  for (const k of SUMMARY_PROPS) if (props[k] !== undefined) inline[k] = props[k];
  const hasInline = Object.keys(inline).length > 0;
  const sample = !env.threadId && !hasInline;
  const state = useReleaseFile(sample || !file ? undefined : file);
  const fileData = state?.status === "ok" && state.value && typeof state.value === "object" ? (state.value as Record<string, unknown>) : null;
  const pending = Object.values(inline).some(isPendingValue);
  const data = sample ? SAMPLE_SUMMARY : { ...(fileData ?? {}), ...inline };
  const print = JSON.stringify(data);
  const parsed = useMemo(() => (pending ? null : normalizeReleaseSummary(data)), [print, pending]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!sample && !hasInline && !file) return <InlineError error={new Error("needs name, version and headline, or file (a JSON file with them)")} context="<ReleaseSummary>" />;
  if (pending || (state?.status === "loading" && !hasInline)) return <Shimmer className="h-56" />;
  if (state?.status === "missing" && !hasInline)
    return (
      <div className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground">
        <span className="iris-pulse size-1.5 rounded-full" style={{ background: env.palette.tone.neutral }} aria-hidden />
        Waiting for {file?.split("/").pop()}
      </div>
    );
  if (state?.status === "error" && !hasInline) return <InlineError error={new Error(state.error)} context="<ReleaseSummary>" />;
  if (!parsed) return <Shimmer className="h-56" />;
  // Props drew the card, but the file they sit over is not there (yet), or can't be read: say so under it.
  const fileNote = hasInline && state?.status === "missing" ? `Waiting for ${file?.split("/").pop()}` : hasInline && state?.status === "error" ? `${file?.split("/").pop()}: ${state.error}` : null;
  return <Summary model={parsed.model} problems={parsed.problems} sample={sample} fileNote={fileNote} />;
}

function Summary({ model, problems, sample, fileNote }: { model: ReleaseSummaryModel; problems: string[]; sample: boolean; fileNote: string | null }) {
  const env = useEnv();
  const [box, width] = useWidth<HTMLDivElement>();
  const wide = width >= 560;
  const overall = summaryState(model);
  const open = (url: string) => env.perform([{ $iris: "action", kind: "openUrl", args: [url] }]);
  const anyUrl = model.platforms.some((p) => p.url);
  const meta = [model.build ? `build ${model.build}` : undefined, model.date].filter(Boolean).join(", ");
  return (
    <div ref={box} className="min-w-0">
      {problems.length ? <InlineError error={new Error(`${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ""}`)} context="<ReleaseSummary>" /> : null}
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          {model.name ? <div className="text-[12.5px] break-words text-muted-foreground">{model.name}</div> : null}
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            {model.version ? <span className="text-[26px] font-semibold leading-tight tracking-[-0.025em] tabular-nums break-all">{model.version}</span> : null}
            {meta ? <span className="text-[13px] tabular-nums text-muted-foreground">{meta}</span> : null}
            {sample ? <Chip variant="outline">Sample</Chip> : null}
          </div>
        </div>
        {overall ? (
          <div className="shrink-0">
            <StatePill status={overall} large />
          </div>
        ) : null}
      </div>
      {model.headline ? <p className="mt-2 text-[14.5px] leading-snug [text-wrap:pretty]">{model.headline}</p> : null}
      {model.platforms.length ? (
        <Section title="Platforms">
          <ul className="min-w-0 [&>li+li]:border-t [&>li+li]:border-border/60">
            {model.platforms.map((p, k) => {
              const line = platformLine(p, model);
              return (
                <li key={k} className="flex min-w-0 items-start gap-2.5 py-2">
                  <Glyph name={p.icon} size={15} className="mt-0.5 text-muted-foreground" />
                  <div className={cn("min-w-0 flex-1", wide && "flex items-baseline gap-3")}>
                    <div className={cn("text-[13.5px] font-medium break-words", wide && "w-28 shrink-0")}>{p.name}</div>
                    {line ? <div className="min-w-0 flex-1 text-[12.5px] leading-snug break-words text-muted-foreground tabular-nums">{line}</div> : null}
                  </div>
                  {/* The state pills line up: every row keeps the link's room when any row has a link. */}
                  <span className="flex min-w-0 max-w-[50%] shrink-0 items-start justify-end gap-1">
                    {p.status ? <StatePill status={p.status} /> : null}
                    {p.url ? (
                      <button type="button" onClick={() => open(p.url!)} aria-label={`Open ${p.name}`} title={p.url} className="iris-hit -mt-1 grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-state-hover hover:text-foreground">
                        <Glyph name="arrow-up-right" size={15} />
                      </button>
                    ) : anyUrl ? (
                      <span className="w-7 shrink-0" aria-hidden />
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}
      {model.highlights.length || model.test.length ? (
        <div className={cn("min-w-0", wide && model.highlights.length && model.test.length ? "grid grid-cols-2 gap-x-6" : "")}>
          {model.highlights.length ? (
            <Section title="Highlights">
              <Entries items={model.highlights} marker="dot" onOpen={open} />
            </Section>
          ) : null}
          {model.test.length ? (
            <Section title="What to test">
              <Entries items={model.test} marker="box" onOpen={open} />
            </Section>
          ) : null}
        </div>
      ) : null}
      {model.issues.length ? (
        <Section title={model.issues.length === 1 ? "Known issue" : "Known issues"}>
          <Entries items={model.issues} marker="warn" onOpen={open} />
        </Section>
      ) : null}
      {fileNote ? <div className="mt-3 text-[12px] break-words text-muted-foreground">{fileNote}</div> : null}
      {model.links.length ? (
        <div className="mt-3.5 flex min-w-0 flex-wrap gap-1.5 border-t border-border/60 pt-3">
          {model.links.map((l, k) => (
            <button key={k} type="button" onClick={() => open(l.href)} title={l.href} className="iris-hit inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-left text-[12.5px] ring-1 ring-border hover:bg-state-hover">
              <Glyph name={l.icon} size={13} className="text-muted-foreground" />
              <span className="min-w-0 break-words">{l.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-3.5 min-w-0">
      <div className="mb-1 text-[11.5px] font-medium text-muted-foreground">{title}</div>
      {children}
    </section>
  );
}

function Entries({ items, marker, onOpen }: { items: SummaryEntry[]; marker: "dot" | "box" | "warn"; onOpen: (url: string) => void }) {
  const { palette } = useEnv();
  return (
    <ul className="min-w-0 space-y-1.5">
      {items.map((e, k) => (
        <li key={k} className="flex min-w-0 items-start gap-2">
          {marker === "warn" ? (
            <Glyph name="triangle-alert" size={14} color={palette.tone.warn} className="mt-[3px]" />
          ) : marker === "box" ? (
            <span className="mt-[5px] size-2.5 shrink-0 rounded-[3px] ring-[1.5px] ring-border" aria-hidden />
          ) : (
            <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-muted-foreground/70" aria-hidden />
          )}
          <div className="min-w-0 flex-1">
            <Prose text={e.title} className="text-[13px] leading-snug break-words" />
            {e.detail ? <div className="text-[12px] leading-snug break-words text-muted-foreground">{e.detail}</div> : null}
          </div>
          {e.url ? (
            <button type="button" onClick={() => onOpen(e.url!)} aria-label={`Open ${e.title}`} title={e.url} className="iris-hit grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground">
              <Glyph name="arrow-up-right" size={14} />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** A state as a pill that wraps rather than cuts: a state written as a sentence stays whole. */
function StatePill({ status, large }: { status: ReleaseStatus; large?: boolean }) {
  const { palette } = useEnv();
  const color = palette.tone[status.tone];
  return (
    <span
      className={cn("inline-flex max-w-full items-start gap-1.5 rounded-xl py-0.5 font-medium leading-snug", large ? "px-2.5 text-[12.5px]" : "px-2 text-[11.5px]")}
      style={{ background: `color-mix(in oklab, ${color} 14%, transparent)`, color: status.tone === "neutral" ? "var(--muted-foreground)" : color }}
    >
      <span className={cn("mt-[5px] size-1.5 shrink-0 rounded-full", status.running && "iris-pulse")} style={{ background: color }} aria-hidden />
      <span className="min-w-0 break-words">{status.label}</span>
    </span>
  );
}
