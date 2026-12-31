// Modified for Ratul's Iris fork. See NOTICE.
// Pinned cards: up to five live Iris cards per thread, kept in the thread's context card beside the
// conversation (and its Info tab), so a dashboard (a build, a fleet, context use) stays in view and
// keeps refreshing while the chat scrolls on. A pin holds a card, or follows a file the agent
// rewrites. Pins follow the thread across devices.
import { experimental_InfoSection as InfoSection, useBbNavigate, useRpc, useSettings, type ExperimentalThreadContextSegmentProps, type ExperimentalThreadHeaderRowProps } from "@get-bb/plugin-sdk/app";
import { useRef, useState, type MouseEvent } from "react";
import { alertText, needsAttention, pinUpdatedAt, type Pin } from "../core/pins";
import { STATUS_PIN_ID, ageText, statusSource } from "../core/thread-status";
import type { PinsContract } from "../shared/pins-rpc";
import { copyCardImage, IrisBlock } from "./block";
import { shortHash } from "../core/file-view";
import { type FileCardState, useFileCard } from "./file-card";
import { ackAlert, unpin, useAllPins, usePins } from "./pin-store";
import { toneColor, usePalette } from "./palette";
import { Glyph, cn } from "./views/kit";
import { useInView, useNow } from "./timers";

/**
 * Iris's own controls outside a card (pins, their chip, the home page) carry data-iris-chrome, so
 * app.css gives them what cards get: 44 px touch targets, loading shimmer, the spinner. It is not a
 * card root, so the card hairline (computed on the outermost [data-iris-root]) is left alone.
 */
const CHROME = { "data-iris-chrome": "" } as const;

/** A pin's card: its own source, or its file's latest content (the last good one through a failed read). Files are read only while the pin shows. */
function usePinSource(threadId: string, pin: Pin, showing: boolean): FileCardState {
  const fromFile = useFileCard(threadId, pin.file ?? null, showing);
  return pin.file ? fromFile : { source: pin.source ?? null, error: null };
}

function PinnedCard({ threadId, pin }: { threadId: string; pin: Pin }) {
  const rpc = useRpc<PinsContract>();
  const box = useRef<HTMLElement | null>(null);
  const showing = useInView(box, "200px");
  const { source, error, modifiedAt } = usePinSource(threadId, pin, showing);
  // Its age, kept true while it shows. The status card carries its own, which warns when old.
  const now = useNow(30_000, { on: showing && !pin.status });
  const updated = pin.status ? null : pinUpdatedAt(pin, modifiedAt);
  const [drawing, setDrawing] = useState(false);
  const copyImage = (e: MouseEvent<HTMLButtonElement>) => {
    const root = e.currentTarget.closest(".iris-pinned")?.querySelector<HTMLElement>("[data-iris-root]");
    if (!root || drawing) return;
    setDrawing(true);
    void copyCardImage(root, pin.title).finally(() => setDrawing(false));
  };
  const attention = needsAttention(pin);
  // The card's saved inputs; a card replaced under the same pin gets a new key and starts fresh.
  const stateKey = `pinned:${threadId}:${pin.id}:${pin.file ? "file" : shortHash(source ?? "")}`;
  return (
    <section ref={box} {...CHROME} className="iris-pinned min-w-0" aria-label={`Pinned: ${pin.title}`} data-attention={attention ? "" : undefined}>
      {attention ? <AlertBar threadId={threadId} pin={pin} /> : null}
      <div className="mb-1 flex min-w-0 items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
        <Glyph name={pin.by === "agent" ? "bot" : "pin"} size={12} className="shrink-0" />
        <span className="flex min-w-0 flex-1 items-baseline" title={pin.file ? `Follows ${pin.file}` : undefined}>
          <span className="min-w-0 truncate">
            {pin.by === "agent" ? "By the agent" : "By you"}
            {pin.file ? " · live file" : ""}
          </span>
          {/* The age is the fact that changes: the label gives way first, the age is never cut. */}
          {updated ? <span className="shrink-0 whitespace-pre tabular-nums" title={`Updated ${ageText(updated, now)}`}> · {ageText(updated, now)}</span> : null}
        </span>
        {source ? (
          <button type="button" onClick={copyImage} disabled={drawing} aria-label={`Copy ${pin.title} as an image`} title="Copy as image" className="iris-hit grid size-6 shrink-0 place-items-center rounded-md hover:bg-state-hover hover:text-foreground">
            <Glyph name={drawing ? "loader-circle" : "image"} size={12} className={drawing ? "iris-spin" : undefined} />
          </button>
        ) : null}
        <button type="button" onClick={() => void unpin(rpc, threadId, pin.id)} aria-label={`Unpin ${pin.title}`} className="iris-hit inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-state-hover hover:text-foreground">
          <Glyph name="pin-off" size={12} />
          Unpin
        </button>
      </div>
      {source ? (
        <IrisBlock key={stateKey} source={source} streaming={false} threadId={threadId} mode="panel" stateKey={stateKey} fromFile={Boolean(pin.file)} bare />
      ) : (
        <div className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{error ? `Couldn't read ${pin.file}: ${error}` : "Loading the pinned card"}</div>
      )}
      {source && error ? <div className="mt-1 px-0.5 text-[11px] text-muted-foreground">Showing the last version: {pin.file} can't be read right now.</div> : null}
    </section>
  );
}


/** A pin whose alert holds: what it says, since when, and Dismiss. Warn tone, no decoration. */
function AlertBar({ threadId, pin }: { threadId: string; pin: Pin }) {
  const rpc = useRpc<PinsContract>();
  const warn = toneColor(usePalette(), "warn") ?? "var(--foreground)";
  return (
    <div role="status" className="mb-1.5 flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-xs" style={{ background: `color-mix(in oklab, ${warn} 14%, transparent)` }}>
      <Glyph name="bell-ring" size={13} className="shrink-0" color={warn} />
      <span className="min-w-0 flex-1 text-foreground">
        <span className="font-medium">{alertText(pin)}</span>
        {pin.alert?.since ? <span className="text-muted-foreground"> · {ageText(pin.alert.since, Date.now())}</span> : null}
      </span>
      <button type="button" onClick={() => void ackAlert(rpc, threadId, pin.id)} className="iris-hit shrink-0 rounded-md px-1.5 py-0.5 font-medium text-foreground hover:bg-state-hover">
        Dismiss
      </button>
    </div>
  );
}

/** The context card section: every pinned card, live, each with its own Unpin. Nothing when none is pinned. */
export function PinnedSection({ threadId }: { threadId: string }) {
  const pins = usePins(threadId);
  if (!pins?.length) return null;
  return (
    <div className="flex min-w-0 flex-col gap-4 pb-1">
      {pins.map((pin) => (
        <PinnedCard key={pin.id} threadId={threadId} pin={pin} />
      ))}
    </div>
  );
}

/** The context card's "Pinned cards" section; bb folds it from the label and remembers the fold under iris/iris-pinned. */
export function PinnedCardSection({ threadId }: { threadId: string }) {
  const pins = usePins(threadId);
  if (!pins?.length) return null;
  return (
    <InfoSection label="Pinned cards">
      <PinnedSection threadId={threadId} />
    </InfoSection>
  );
}

/** The same pinned cards in the thread's Info tab, for bb setups without the context card. */
export function PinnedInfoSection({ threadId }: { threadId: string }) {
  const pins = usePins(threadId);
  if (!pins?.length) return null;
  return (
    <InfoSection label={pins.length === 1 ? "Pinned card" : `Pinned cards (${pins.length})`}>
      <PinnedSection threadId={threadId} />
    </InfoSection>
  );
}

/** How many pinned cards bb's home page shows before "Show all". */
const HOME_FIRST = 4;

/**
 * bb's home page: every open thread's pinned cards, live, the most recently pinned first. A thread's
 * title opens it. With nothing pinned anywhere, one line says how to pin (bb draws the heading either way).
 */
export function PinnedHome() {
  const threads = useAllPins();
  const navigate = useBbNavigate();
  const [all, setAll] = useState(false);
  if (!threads) return <div {...CHROME} className="iris-shimmer h-16 rounded-[14px]" aria-label="Loading pinned cards" />;
  const total = threads.reduce((n, t) => n + t.pins.length, 0);
  if (!total) return <p className="text-sm text-muted-foreground">Pin a card from its toolbar and it stays here, live, with every other thread's pins.</p>;
  let left = all ? Infinity : HOME_FIRST;
  const shown = threads.flatMap((t) => {
    if (left <= 0) return [];
    const pins = t.pins.slice(0, left);
    left -= pins.length;
    return [{ ...t, pins }];
  });
  return (
    <div {...CHROME} className="@container/pinhome flex min-w-0 flex-col gap-5">
      {shown.map((t) => (
        <section key={t.threadId} className="flex min-w-0 flex-col gap-2" aria-label={`Pinned in ${t.title}`}>
          <button
            type="button"
            onClick={() => navigate.toThread(t.threadId)}
            className="iris-hit group/open -mx-1 flex min-w-0 max-w-full items-center gap-1.5 self-start rounded-md px-1 py-0.5 text-left text-sm text-foreground hover:bg-state-hover"
            title="Open the thread"
          >
            <Glyph name="message-square" size={14} className="text-muted-foreground" />
            <span className="min-w-0 truncate font-medium">{t.title}</span>
            <Glyph name="arrow-up-right" size={14} className="text-muted-foreground opacity-0 transition-opacity group-hover/open:opacity-100 group-focus-visible/open:opacity-100" />
          </button>
          <div className={cn("grid min-w-0 gap-4", t.pins.length > 1 && "@[640px]/pinhome:grid-cols-2")}>
            {t.pins.map((pin) => (
              <PinnedCard key={pin.id} threadId={t.threadId} pin={pin} />
            ))}
          </div>
        </section>
      ))}
      {total > HOME_FIRST ? (
        <button type="button" onClick={() => setAll((v) => !v)} className="iris-hit self-start rounded-md px-1.5 py-0.5 text-sm text-muted-foreground hover:bg-state-hover hover:text-foreground">
          {all ? "Show fewer" : `Show all ${total} pinned cards`}
        </button>
      ) : null}
    </div>
  );
}

/** The chip in the context row above the composer: how many cards are pinned; a click shows them below the row. */
export function PinnedChip({ threadId, isExpanded, onToggle }: ExperimentalThreadContextSegmentProps) {
  const pins = usePins(threadId);
  const warn = toneColor(usePalette(), "warn");
  if (!pins?.length) return null;
  const alerting = pins.filter(needsAttention).length;
  return (
    <span {...CHROME} className="contents">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isExpanded}
        title={isExpanded ? "Hide the pinned cards" : alerting ? pins.filter(needsAttention).map(alertText).join(", ") : pins.map((p) => p.title).join(", ")}
        className={cn("iris-hit inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground", isExpanded && "bg-state-active text-foreground")}
      >
        <Glyph name={alerting ? "bell-ring" : "pin"} size={12} color={alerting ? warn : undefined} />
        {pins.length} pinned
        {alerting ? <span className="font-medium text-foreground">· {alerting === 1 ? "1 alert" : `${alerting} alerts`}</span> : null}
        <Glyph name="chevron-down" size={12} className={cn("transition-transform", isExpanded && "rotate-180")} />
      </button>
    </span>
  );
}

/** The pinned cards under the context row while the chip is open; they scroll there, so the composer stays in reach. */
export function PinnedChipDetails({ threadId, isExpanded }: ExperimentalThreadContextSegmentProps) {
  if (!isExpanded) return null;
  return (
    <div className="max-h-[min(55dvh,560px)] min-w-0 overflow-y-auto overscroll-contain px-1 pt-2 pb-1">
      <PinnedSection threadId={threadId} />
    </div>
  );
}

/** The chip shows only in threads with pins. bb leaves it out of panes that show the context card, which holds the pins already (see PinnedChipCardPart). */
export function usePinnedChipVisible({ threadId }: { threadId: string }): boolean {
  return (usePins(threadId)?.length ?? 0) > 0;
}

/**
 * The chip's card part draws nothing: the pins show in the card through their own "iris-pinned" section, which keeps
 * its group and the person's saved fold state. Having a card part is what tells bb to leave the chip out of card panes.
 */
export function PinnedChipCardPart(): null {
  return null;
}

/**
 * The thread header row: the status card in one line, while iris_status has set one. Off unless the
 * person turns on the statusRow setting; bb's header row shows in every pane of the thread.
 */
export function StatusHeaderRow({ threadId }: ExperimentalThreadHeaderRowProps) {
  const on = useSettings().values?.statusRow === true;
  return on ? <StatusLine threadId={threadId} /> : null;
}

function StatusLine({ threadId }: { threadId: string }) {
  const pins = usePins(threadId);
  const status = pins?.find((p) => p.id === STATUS_PIN_ID)?.status;
  if (!status) return null;
  return (
    <div {...CHROME} className="iris-status-row min-w-0 border-b border-border px-3 [&>[data-iris-root]]:my-1.5" aria-label="Thread status">
      <IrisBlock source={statusSource(status, { compact: true })} streaming={false} threadId={threadId} mode="panel" stateKey={null} bare />
    </div>
  );
}
