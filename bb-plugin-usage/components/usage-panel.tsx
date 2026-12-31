import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  type SortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cardKey, moveCard, orderCards } from "../lib/card-order";
import { PROVIDER_ACCENT, ProviderMark } from "./provider-mark";
import { useCardOrder } from "./use-card-order";
import type { ProviderUsage, UsageWindow } from "./use-usage";
import { useUsage } from "./use-usage";

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function formatPercent(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(
    value,
  );
}

function expectedRemaining(window: UsageWindow): number | null {
  if (!window.pace) return null;
  if (window.pace.kind === "deficit") {
    return clampPercent(window.remainingPercent + window.pace.percentage);
  }
  if (window.pace.kind === "reserve") {
    return clampPercent(window.remainingPercent - window.pace.percentage);
  }
  return clampPercent(window.remainingPercent);
}

function relativeReset(resetsAt: string, now: number): string {
  const target = new Date(resetsAt).getTime();
  if (!Number.isFinite(target)) return "reset time unknown";

  const minutes = Math.ceil((target - now) / 60_000);
  if (minutes <= 0) return "reset due";
  if (minutes < 60) return `resets in ${minutes}m`;

  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) {
    return `resets in ${hours}h${restMinutes ? ` ${restMinutes}m` : ""}`;
  }

  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return `resets in ${days}d${restHours ? ` ${restHours}h` : ""}`;
}

function paceText(pace: NonNullable<UsageWindow["pace"]>): string {
  if (pace.kind === "deficit") {
    return `+${formatPercent(pace.percentage)}% deficit`;
  }
  if (pace.kind === "reserve") {
    return `${formatPercent(pace.percentage)}% reserve`;
  }
  return "On pace";
}

function paceTone(pace: NonNullable<UsageWindow["pace"]>): string {
  if (pace.kind === "deficit") return "bg-rose-500/12 text-rose-400";
  if (pace.kind === "reserve") return "bg-emerald-500/12 text-emerald-400";
  return "bg-foreground/[0.07] text-muted-foreground";
}

function markerTone(pace: NonNullable<UsageWindow["pace"]>): string {
  if (pace.kind === "deficit") return "bg-rose-400";
  if (pace.kind === "reserve") return "bg-emerald-400";
  return "bg-foreground/40";
}

function UsageRow({
  providerName,
  accent,
  window,
  now,
}: {
  providerName: string;
  accent: string;
  window: UsageWindow;
  now: number;
}) {
  const remaining = clampPercent(window.remainingPercent);
  const expected = expectedRemaining(window);

  return (
    <section className="px-3 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="min-w-0 truncate text-xs font-medium text-muted-foreground">
          {window.label}
        </h3>
        <p className="shrink-0 leading-none tabular-nums">
          <span className="text-[15px] font-semibold tracking-tight text-foreground">
            {formatPercent(window.remainingPercent)}
          </span>
          <span className="ml-0.5 text-[11px] font-medium text-muted-foreground">
            % left
          </span>
        </p>
      </div>

      <div
        role="progressbar"
        aria-label={`${providerName} ${window.label} usage remaining`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={remaining}
        className="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-foreground/[0.09]"
      >
        <span
          data-usage-fill=""
          aria-hidden="true"
          className="block h-full rounded-full transition-[width] duration-500"
          style={{ width: `${remaining}%`, backgroundColor: accent }}
        />
        {window.pace && expected !== null && (
          <span
            data-expected-remaining=""
            aria-hidden="true"
            className={`absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full ${markerTone(window.pace)}`}
            style={{ left: `${expected}%` }}
          />
        )}
      </div>

      <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
        <span className="truncate text-muted-foreground">
          {window.resetsAt
            ? relativeReset(window.resetsAt, now)
            : "Reset time unavailable"}
        </span>
        {window.pace && (
          <span
            className={`shrink-0 rounded-full px-1.5 py-0 font-medium leading-4 ${paceTone(window.pace)}`}
          >
            {paceText(window.pace)}
          </span>
        )}
      </div>
    </section>
  );
}

const ACCOUNT_SOURCE: Partial<Record<ProviderUsage["id"], string>> = {
  zai: "API key",
  openCodeGo: "Pi on BB server",
  antigravity: "Antigravity CLI on BB server",
};

const STATUS_COPY: Record<
  Exclude<ProviderUsage["status"], "ok">,
  (name: string) => string
> = {
  not_installed: (name) =>
    name === "Antigravity"
      ? "Antigravity CLI (agy) isn’t installed on the BB server."
      : `${name} isn’t installed. Install it to see usage.`,
  unauthenticated: (name) => {
    if (name === "OpenCode Go") {
      return "Check your Go subscription and the OpenCode Go API key in Pi on the BB server, then refresh.";
    }
    if (name === "Antigravity") {
      return "Sign in to Antigravity CLI (agy login) on the BB server, then refresh.";
    }
    if (name === "Z.ai") {
      return "Add your Z.ai API key in this plugin’s settings, then reload the plugin.";
    }
    return `Sign in to ${name} to see usage.`;
  },
  expired: (name) =>
    name === "Claude Code"
      ? "Claude Code usage session expired. Click Refresh. If that still fails, open Claude Code on one of the listed machines."
      : `${name} sign-in expired. Sign in again.`,
  offline: () =>
    "Machine offline. Reconnect it to check its account and usage.",
  error: (name) => `Couldn’t read ${name} usage right now. Try refresh.`,
};

function ProviderCard({
  provider,
  now,
  handle,
}: {
  provider: ProviderUsage;
  now: number;
  handle?: ReactNode;
}) {
  const accent = PROVIDER_ACCENT[provider.id];
  const headingId = useId();
  const machineSummary =
    "machines" in provider
      ? provider.machines
          .map((machine) =>
            machine.status === "ok"
              ? machine.name
              : `${machine.name} · ${machine.status.replaceAll("_", " ")}`,
          )
          .join(", ")
      : null;

  return (
    <article
      aria-labelledby={headingId}
      className="min-w-0 overflow-hidden rounded-lg border border-border bg-card/40"
    >
      <header className="flex min-w-0 items-center gap-2 border-b border-border/70 px-3 py-2">
        <span
          aria-hidden="true"
          className="grid size-6 shrink-0 place-items-center rounded-md"
          style={{ color: accent, backgroundColor: `${accent}1f` }}
        >
          <ProviderMark id={provider.id} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2
              id={headingId}
              className="truncate text-[13px] font-semibold leading-tight tracking-tight text-foreground"
            >
              {provider.name}
            </h2>
            {provider.planLabel && (
              <span className="shrink-0 rounded-full border border-border px-1.5 py-0 text-[10px] font-medium leading-4 text-muted-foreground">
                {provider.planLabel}
              </span>
            )}
          </div>
          <p className="truncate text-[11px] leading-tight text-muted-foreground">
            {provider.accountEmail ?? ACCOUNT_SOURCE[provider.id] ?? "Account email unavailable"}
          </p>
          {machineSummary && (
            <p
              title={machineSummary}
              className="mt-0.5 truncate text-[10px] leading-tight text-muted-foreground"
            >
              {machineSummary}
            </p>
          )}
        </div>
        {handle}
      </header>

      {provider.status === "ok" ? (
        provider.windows.length ? (
          <div className="divide-y divide-border/60">
            {provider.windows.map((window, index) => (
              <UsageRow
                key={`${window.label}-${index}`}
                providerName={provider.name}
                accent={accent}
                window={window}
                now={now}
              />
            ))}
          </div>
        ) : (
          <p className="px-3 py-2.5 text-xs text-muted-foreground">
            No usage windows were returned.
          </p>
        )
      ) : (
        <p className="px-3 py-2.5 text-xs text-muted-foreground">
          {STATUS_COPY[provider.status](provider.name)}
        </p>
      )}
    </article>
  );
}

function UsageSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading usage"
      className="grid items-start gap-2.5 @min-[640px]:grid-cols-2"
    >
      {[0, 1].map((column) => (
        <div
          key={column}
          className="animate-pulse rounded-lg border border-border bg-card/40"
        >
          <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
            <div className="size-6 shrink-0 rounded-md bg-muted" />
            <div className="space-y-1">
              <div className="h-3 w-20 rounded bg-muted" />
              <div className="h-2.5 w-32 rounded bg-muted" />
            </div>
          </div>
          <div className="divide-y divide-border/60">
            {[0, 1].map((row) => (
              <div key={row} className="space-y-2 px-3 py-2">
                <div className="h-3 w-24 rounded bg-muted" />
                <div className="h-1.5 rounded-full bg-muted" />
                <div className="h-2 w-32 rounded bg-muted" />
              </div>
            ))}
          </div>
        </div>
      ))}
      <span className="sr-only">Loading subscription usage…</span>
    </div>
  );
}

function GripIcon() {
  return (
    <svg viewBox="0 0 10 16" aria-hidden="true" className="h-4 w-2.5 fill-current">
      {[3, 8, 13].flatMap((y) => [
        <circle key={`l${y}`} cx="2.5" cy={y} r="1.3" />,
        <circle key={`r${y}`} cx="7.5" cy={y} r="1.3" />,
      ])}
    </svg>
  );
}

// Cards sit in two independent columns, so neighbours never shift to make
// room: only the dragged card moves, and the card under it shows the drop.
const noShift: SortingStrategy = () => null;

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/**
 * Where a drag drops. A pointer drops on the card under it. A keyboard step
 * moves one place in the shown order: cards differ in height and the panel
 * scrolls while dragging, so the target is kept here, not read from geometry.
 */
function createDropTargeting(shownOrder: { current: readonly string[] }) {
  let keyboardTarget: string | null = null;

  const coordinateGetter: KeyboardCoordinateGetter = (event, { context: { active, droppableRects } }) => {
    const step = STEPS[event.code];
    if (step === undefined || !active) return undefined;
    event.preventDefault();
    const order = shownOrder.current;
    const target = order[order.indexOf(keyboardTarget ?? String(active.id)) + step];
    const rect = target === undefined ? undefined : droppableRects.get(target);
    if (target === undefined || !rect) return undefined;
    keyboardTarget = target === active.id ? null : target;
    return { x: rect.left, y: rect.top };
  };

  const collisionDetection: CollisionDetection = (args) => {
    if (args.pointerCoordinates) return pointerWithin(args);
    return keyboardTarget === null ? [] : [{ id: keyboardTarget }];
  };

  return { coordinateGetter, collisionDetection, reset: () => { keyboardTarget = null; } };
}

function SortableCard({ provider, now }: { provider: ProviderUsage; now: number }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    isDragging,
    isOver,
  } = useSortable({ id: cardKey(provider) });

  return (
    <div
      ref={setNodeRef}
      data-usage-card=""
      style={{ transform: CSS.Translate.toString(transform) }}
      className={`min-w-0 rounded-lg ${isDragging ? "relative z-10 opacity-80 shadow-lg" : ""} ${isOver && !isDragging ? "ring-2 ring-ring" : ""}`}
    >
      <ProviderCard
        provider={provider}
        now={now}
        handle={
          <button
            ref={setActivatorNodeRef}
            type="button"
            aria-label={`Move ${provider.name}${provider.accountEmail ? ` (${provider.accountEmail})` : ""}`}
            className="-mr-1 grid h-6 w-5 shrink-0 cursor-grab touch-none place-items-center rounded text-muted-foreground/60 hover:bg-foreground/[0.06] hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
            {...attributes}
            {...listeners}
          >
            <GripIcon />
          </button>
        }
      />
    </div>
  );
}

/** Matches the skeleton's `@min-[640px]` container breakpoint, which CSS alone can't apply to an order split across columns. */
function useTwoColumns(ref: RefObject<HTMLElement | null>): boolean {
  const [twoColumns, setTwoColumns] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setTwoColumns((entry?.contentRect.width ?? 0) >= 640),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return twoColumns;
}

export function UsagePanel() {
  const { state } = useUsage({ realtime: true });
  const { order, save } = useCardOrder();
  const [now, setNow] = useState(() => Date.now());
  const container = useRef<HTMLDivElement>(null);
  const twoColumns = useTwoColumns(container);
  const shownOrder = useRef<readonly string[]>([]);
  const [targeting] = useState(() => createDropTargeting(shownOrder));
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: targeting.coordinateGetter }),
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const cards =
    state.phase === "ready"
      ? orderCards<ProviderUsage>(
          [
            state.data.providers.codex,
            state.data.providers.zai,
            ...state.data.providers.claudeCode,
            state.data.providers.openCodeGo,
            state.data.providers.antigravity,
          ],
          order,
        )
      : [];
  const keys = cards.map(cardKey);
  shownOrder.current = keys;
  // In two columns the order reads left to right, then down.
  const columns = twoColumns
    ? [cards.filter((_, index) => index % 2 === 0), cards.filter((_, index) => index % 2 === 1)]
    : [cards];

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    targeting.reset();
    if (over && active.id !== over.id) {
      void save(moveCard(keys, String(active.id), String(over.id)));
    }
  };

  return (
    <div ref={container} className="@container h-full overflow-y-auto px-3 py-3">
      <div className="mx-auto w-full min-w-0 max-w-4xl">
        {state.phase === "loading" && <UsageSkeleton />}
        {state.phase === "error" && (
          <div
            role="alert"
            className="rounded-lg border border-border bg-card/40 px-3 py-6 text-center"
          >
            <p className="text-sm font-medium text-foreground">
              Couldn’t load usage.
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Try Refresh in the header.
            </p>
          </div>
        )}
        {state.phase === "ready" && (
          <DndContext
            sensors={sensors}
            collisionDetection={targeting.collisionDetection}
            onDragStart={targeting.reset}
            onDragEnd={onDragEnd}
            onDragCancel={targeting.reset}
          >
            <SortableContext items={keys} strategy={noShift}>
              {/* Explicit columns, not one grid: a grid row grows to its tallest
                  card and leaves a hole under the short ones. */}
              <div className={`grid items-start gap-2.5 ${twoColumns ? "grid-cols-2" : "grid-cols-1"}`}>
                {columns.map((column, index) => (
                  <div key={index} className="grid min-w-0 grid-cols-1 gap-2.5">
                    {column.map((provider) => (
                      <SortableCard key={cardKey(provider)} provider={provider} now={now} />
                    ))}
                  </div>
                ))}
              </div>
            </SortableContext>
            {!state.data.providers.claudeCode.length && (
              <p className="mt-3 text-xs text-muted-foreground">
                No Claude Code accounts found on your BB machines.
              </p>
            )}
          </DndContext>
        )}
      </div>
    </div>
  );
}
