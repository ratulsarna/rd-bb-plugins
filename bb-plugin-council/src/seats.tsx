import { useCallback, useEffect, useRef, useState } from "react";
import {
  experimental_ProviderModelPicker as ProviderModelPicker,
  experimental_useThreadExtensionState,
  useBbNavigate,
  useComposer,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
  type ExperimentalProviderModelPickerProps,
  type ExperimentalProviderModelPickerValue as Pick,
  type PluginMessageDirectiveProps,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { rpcContract } from "../server";
import { NewCouncil, fail } from "./pick-seats";
import {
  MAX_SEATS, MIN_SEATS, PROVIDER_ID, ROOM_CHANNEL, roomRealtimeSchema, seatsStateSchema,
  type Doing, type Execution, type RoomChange, type RoomSeat, type RoomView,
} from "./wire";

const COLORS = ["border-orange-500 text-orange-500", "border-blue-500 text-blue-500", "border-teal-500 text-teal-500"];
const DOING: Record<Doing, string> = {
  thinking: "thinking", reading: "reading", working: "looking into it", "needs-you": "needs you",
};

const sameExecution = (a: Execution, b: Execution) =>
  a.providerId === b.providerId &&
  a.model === b.model &&
  a.reasoningLevel === b.reasoningLevel &&
  a.serviceTier === b.serviceTier;

function Face({ name, seat, busy = false }: { name: string; seat: number; busy?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold leading-none",
        COLORS[seat] ?? "border-border text-muted-foreground",
        busy && "animate-pulse motion-reduce:animate-none",
      )}
    >
      {name.slice(0, 1)}
    </span>
  );
}

/** `::council{…}`: who is talking (or historical 👍 lines from older chats). */
export function Speaker({ attributes }: PluginMessageDirectiveProps) {
  const { from = "Someone", seat = "0", manner, agrees } = attributes;
  if (agrees !== undefined) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Face name={from} seat={Number(seat) - 1} />
        <span>
          <span className="font-semibold text-foreground">{from}</span> 👍
          {agrees === "" ? "" : ` with ${agrees}`}
        </span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 text-sm">
      <Face name={from} seat={Number(seat) - 1} />
      <span className="font-semibold">{from}</span>
      {manner === "lead" && <span className="text-muted-foreground">leads</span>}
      {manner === "point" && <span aria-label="has a point to make">✋</span>}
    </div>
  );
}

/** `::council-steps{…}`: the way to the work behind an answer. */
export function Steps({ attributes }: PluginMessageDirectiveProps) {
  const navigate = useBbNavigate();
  const { count = "", thread } = attributes;
  if (thread === undefined) return null;
  return (
    <button
      type="button"
      className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      onClick={() => navigate.toThread(thread, { split: true })}
    >
      {count === "1" ? "1 step" : `${count} steps`} behind this
    </button>
  );
}

/** Above the message box: who is here, what they are doing, seat editing, and retry banners. */
export function SeatsBar() {
  const { scope, selection } = useComposer();
  if (scope.kind === "thread") {
    return (
      <ThreadSeatsGate
        threadId={scope.threadId}
        projectId={scope.projectId}
        environmentId={scope.environmentId}
        isCouncilProvider={selection?.providerId === PROVIDER_ID}
      />
    );
  }
  return scope.kind === "new-thread" && selection?.providerId === PROVIDER_ID ? <NewCouncil projectId={scope.projectId} /> : null;
}

function ThreadSeatsGate({
  threadId,
  projectId,
  environmentId,
  isCouncilProvider,
}: {
  threadId: string;
  projectId: string;
  environmentId: string | null;
  isCouncilProvider: boolean;
}) {
  const ext = seatsStateSchema.safeParse(experimental_useThreadExtensionState(threadId, "seats"));
  if (!isCouncilProvider && !ext.success) return null;
  return (
    <Seats
      threadId={threadId}
      projectId={projectId}
      environmentId={environmentId}
      fallback={ext.success ? ext.data : null}
    />
  );
}

function Seats({
  threadId,
  projectId,
  environmentId,
  fallback,
}: {
  threadId: string;
  projectId: string;
  environmentId: string | null;
  fallback: { seats: { name: string; model: string; threadId: string | null; doing: Doing | null }[] } | null;
}) {
  const composer = useComposer();
  const navigate = useBbNavigate();
  const rpc = useRpc<typeof rpcContract>();
  const connection = useRealtimeConnectionState();
  const [view, setView] = useState<RoomView | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addingOpen, setAddingOpen] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const prevConnection = useRef(connection);

  const loadRoom = useCallback(() => {
    let active = true;
    rpc.call("room", { threadId }).then(
      (result) => {
        if (active) setView(result);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [rpc, threadId]);

  useEffect(() => {
    setView(null);
    setEditingId(null);
    setAddingOpen(false);
    return loadRoom();
  }, [loadRoom]);

  useEffect(() => {
    const previous = prevConnection.current;
    prevConnection.current = connection;
    if (previous !== "connected" && connection === "connected") {
      return loadRoom();
    }
    return undefined;
  }, [connection, loadRoom]);

  useRealtime(ROOM_CHANNEL, (payload) => {
    const parsed = roomRealtimeSchema.safeParse(payload);
    if (parsed.success && parsed.data.threadId === threadId) {
      setView(parsed.data.view);
    }
  });

  const routing: ExperimentalProviderModelPickerProps["routing"] =
    environmentId !== null
      ? { kind: "environment", environmentId }
      : { kind: "project", projectId };

  const call = (text: string) => {
    composer.insert(text, { at: "end" });
    composer.focus();
  };

  const applyEdit = async (change: RoomChange) => {
    if (view === null || mutating) return false;
    setMutating(true);
    try {
      const next = await rpc.call("edit", { threadId, revision: view.revision, change });
      setView(next);
      return true;
    } catch (error) {
      fail(error);
      loadRoom();
      return false;
    } finally {
      setMutating(false);
    }
  };

  const retryMember = async (memberId: string) => {
    if (view === null || view.busy || retrying !== null) return;
    setRetrying(memberId);
    try {
      const next = await rpc.call("retry", { threadId, memberId });
      setView(next);
    } catch (error) {
      fail(error);
      loadRoom();
    } finally {
      setRetrying(null);
    }
  };

  const chip =
    "inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border border-border text-sm pointer-coarse:h-10";

  if (view === null) {
    if (fallback === null) return null;
    return (
      <div className="flex items-center gap-1.5 overflow-x-auto px-1 pb-1.5 [scrollbar-width:none]">
        {fallback.seats.map(({ name, model, doing, threadId: member }, seat) => (
          <button
            key={name}
            type="button"
            title={model}
            className={cn(chip, "gap-1.5 px-2 hover:bg-accent", doing === "needs-you" && "border-attention")}
            onClick={() =>
              doing === "needs-you" && member !== null
                ? navigate.toThread(member, { split: true })
                : call(`@${name} `)
            }
          >
            <Face name={name} seat={seat} busy={doing !== null} />
            <span>{name}</span>
            {doing !== null && <span className="text-muted-foreground">{DOING[doing]}</span>}
          </button>
        ))}
        <button type="button" className={cn(chip, "px-2.5 text-muted-foreground hover:bg-accent")} onClick={() => call("@discuss ")}>
          Discuss
        </button>
      </div>
    );
  }

  const busy = view.busy || composer.isRunning;
  const canEdit = !busy && !mutating;
  const editing = editingId === null ? null : (view.seats.find((seat) => seat.id === editingId) ?? null);
  const failedSeats = view.seats.filter((seat) => seat.error !== null);

  return (
    <div className="flex flex-col gap-1.5 px-1 pb-1.5">
      <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {view.seats.map((seat, index) => {
          const isLead = seat.id === view.leadId;
          const status = seat.doing !== null ? DOING[seat.doing] : seat.error !== null ? "failed" : isLead ? "lead" : null;
          return (
            <div
              key={seat.id}
              className={cn(
                chip,
                "overflow-hidden",
                seat.doing === "needs-you" && "border-attention",
                seat.error !== null && "border-destructive/60",
              )}
            >
              <button
                type="button"
                title={seat.model}
                className="inline-flex h-full items-center gap-1.5 pl-2 pr-1.5 hover:bg-accent"
                onClick={() =>
                  seat.doing === "needs-you" && seat.threadId !== null
                    ? navigate.toThread(seat.threadId, { split: true })
                    : call(`@${seat.name} `)
                }
              >
                <Face name={seat.name} seat={index} busy={seat.doing !== null} />
                <span>{seat.name}</span>
                {status !== null && (
                  <span className={cn("text-xs", seat.error !== null ? "text-destructive" : "text-muted-foreground")}>
                    {status}
                  </span>
                )}
              </button>
              <button
                type="button"
                aria-label={`${seat.name} settings`}
                title={`${seat.name} settings`}
                disabled={!canEdit}
                className="inline-flex h-full items-center border-l border-border/70 px-1.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                onClick={() => setEditingId(seat.id)}
              >
                <Icon name="ChevronDown" className="size-3.5" />
              </button>
            </div>
          );
        })}
        {canEdit && view.seats.length < MAX_SEATS && (
          <button
            type="button"
            aria-label="Add model to council"
            title="Add model to council"
            className={cn(chip, "gap-1 px-2 text-muted-foreground hover:bg-accent hover:text-foreground")}
            onClick={() => setAddingOpen(true)}
          >
            <Icon name="Plus" className="size-3.5" />
            <span>Add</span>
          </button>
        )}
        <button
          type="button"
          className={cn(chip, "px-2.5 text-muted-foreground hover:bg-accent hover:text-foreground")}
          onClick={() => call("@discuss ")}
        >
          Discuss
        </button>
      </div>

      {failedSeats.map((seat) => (
        <div
          key={seat.id}
          className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-1.5 text-sm"
        >
          <div className="min-w-0 truncate">
            <span className="font-medium text-destructive">{seat.name} couldn&apos;t answer:</span>{" "}
            <span className="text-muted-foreground">{seat.error}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || retrying !== null}
            onClick={() => void retryMember(seat.id)}
          >
            <Icon name="RotateCw" className="mr-1 size-3.5" />
            {retrying === seat.id ? "Retrying…" : "Retry"}
          </Button>
        </div>
      ))}

      <EditSeatDialog
        seat={editing}
        isLead={editing !== null && editing.id === view.leadId}
        canRemove={view.seats.length > MIN_SEATS}
        routing={routing}
        pending={mutating || busy}
        onClose={() => setEditingId(null)}
        onApply={async (change) => {
          if (await applyEdit(change)) setEditingId(null);
        }}
      />

      <AddSeatDialog
        open={addingOpen}
        existing={view.seats.map((seat) => seat.execution)}
        routing={routing}
        pending={mutating || busy}
        onClose={() => setAddingOpen(false)}
        onAdd={async (execution) => {
          if (await applyEdit({ kind: "add", execution })) setAddingOpen(false);
        }}
      />
    </div>
  );
}

function EditSeatDialog({
  seat,
  isLead,
  canRemove,
  routing,
  pending,
  onClose,
  onApply,
}: {
  seat: RoomSeat | null;
  isLead: boolean;
  canRemove: boolean;
  routing: ExperimentalProviderModelPickerProps["routing"];
  pending: boolean;
  onClose: () => void;
  onApply: (change: RoomChange) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Pick | null>(null);

  useEffect(() => {
    setDraft(seat ? (seat.execution as Pick) : null);
  }, [seat]);

  const changed = seat !== null && draft !== null && !sameExecution(seat.execution, draft);

  return (
    <Dialog open={seat !== null} onOpenChange={(open) => open || onClose()}>
      <DialogContent>
        {seat !== null && draft !== null && (
          <>
            <DialogHeader>
              <DialogTitle>
                {seat.name}
                {isLead ? " · Lead" : ""}
              </DialogTitle>
              <DialogDescription>
                Change the model or thinking level. Switching to a different model starts fresh from the chat so far.
              </DialogDescription>
            </DialogHeader>
            <div className="rounded-md border border-border p-1">
              <ProviderModelPicker value={draft} onChange={setDraft} routing={routing} />
            </div>
            <DialogFooter className="flex-wrap gap-2 sm:justify-between">
              <div className="flex items-center gap-2">
                {canRemove && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    disabled={pending}
                    onClick={() => void onApply({ kind: "remove", memberId: seat.id })}
                  >
                    Remove
                  </Button>
                )}
                {!isLead && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() => void onApply({ kind: "lead", memberId: seat.id })}
                  >
                    Make lead
                  </Button>
                )}
              </div>
              <Button
                type="button"
                disabled={pending || !changed}
                onClick={() => void onApply({ kind: "change", memberId: seat.id, execution: draft })}
              >
                {pending ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddSeatDialog({
  open,
  existing,
  routing,
  pending,
  onClose,
  onAdd,
}: {
  open: boolean;
  existing: readonly Execution[];
  routing: ExperimentalProviderModelPickerProps["routing"];
  pending: boolean;
  onClose: () => void;
  onAdd: (execution: Execution) => Promise<void>;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [choice, setChoice] = useState<Pick | null>(null);
  const existingRef = useRef(existing);
  existingRef.current = existing;

  useEffect(() => {
    if (!open) {
      setChoice(null);
      return;
    }
    let active = true;
    rpc.call("another", { besides: null, seats: [...existingRef.current] }).then(
      (suggested) => {
        if (active) setChoice(suggested as Pick);
      },
      fail,
    );
    return () => {
      active = false;
    };
  }, [open, rpc]);

  return (
    <Dialog open={open} onOpenChange={(next) => next || onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a model</DialogTitle>
          <DialogDescription>It reads the council chat so far before joining in.</DialogDescription>
        </DialogHeader>
        <div className="rounded-md border border-border p-1">
          {choice !== null ? (
            <ProviderModelPicker value={choice} onChange={setChoice} routing={routing} />
          ) : (
            <div className="px-2 py-2 text-sm text-muted-foreground">Loading models…</div>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={pending || choice === null} onClick={() => choice && void onAdd(choice)}>
            {pending ? "Adding…" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
