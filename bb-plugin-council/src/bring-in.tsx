import { useState, useSyncExternalStore } from "react";
import { experimental_VoiceInputTextarea as VoiceInputTextarea, useRpc, type BbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { rpcContract } from "../server";
import { SeatPickers, fail, useSeats } from "./pick-seats";

const OPEN_QUESTION = "What do you make of where this chat has got to? What would you do differently?";

export interface Request {
  threadId: string;
  environmentId: string | null;
  navigate: BbNavigate;
}

let request: Request | null = null;
const listeners = new Set<() => void>();
export function bringIn(next: Request | null) {
  request = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function BringIn() {
  const current = useSyncExternalStore(subscribe, () => request);
  return (
    <Dialog open={current !== null} onOpenChange={(open) => open || bringIn(null)}>
      <DialogContent>{current !== null && <Form key={current.threadId} {...current} />}</DialogContent>
    </Dialog>
  );
}

function Form({ threadId, environmentId, navigate }: Request) {
  const rpc = useRpc<typeof rpcContract>();
  const [guests, setGuests] = useSeats(threadId);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const ready = guests !== null && !busy && !recording;

  const start = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const council = await rpc.call("open", { sourceThreadId: threadId, guests, message: question.trim() || OPEN_QUESTION });
      bringIn(null);
      navigate.toThread(council.threadId, { split: true });
    } catch (error) {
      fail(error);
      setBusy(false);
    }
  };

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
    >
      <DialogHeader>
        <DialogTitle>Bring in others</DialogTitle>
        <DialogDescription>They read this chat first. The agent you have here joins too, and leads.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-2">
        {guests !== null && (
          <SeatPickers
            host={threadId} seats={guests} onChange={setGuests}
            {...(environmentId === null ? {} : { routing: { kind: "environment" as const, environmentId } })}
          />
        )}
      </div>
      <VoiceInputTextarea
        value={question}
        onValueChange={setQuestion}
        onVoiceInputActiveChange={setRecording}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void start();
        }}
        rows={4}
        aria-label="Your question"
        placeholder="What do you want to ask them? Leave it empty to hear what they'd do differently."
        className="w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-base outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm"
      />
      <DialogFooter>
        <Button type="submit" disabled={!ready}>{busy ? "Starting…" : "Start"}</Button>
      </DialogFooter>
    </form>
  );
}
