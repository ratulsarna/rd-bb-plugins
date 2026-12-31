import { useEffect, useState } from "react";
import {
  experimental_ProviderModelPicker as ProviderModelPicker, useRpc,
  type ExperimentalProviderModelPickerProps, type ExperimentalProviderModelPickerValue as Pick,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import type { rpcContract } from "../server";
import { MAX_SEATS } from "./wire";

export const fail = (error: unknown) => void toast.error(error instanceof Error ? error.message : String(error));

/** Who sits in a council. `host` is the chat whose agent already has the first seat, or null. */
export function useSeats(host: string | null) {
  const rpc = useRpc<typeof rpcContract>();
  const [seats, setSeats] = useState<Pick[] | null>(null);
  useEffect(() => {
    rpc.call("suggest", { besides: host }).then((result) => setSeats(result.seats as Pick[]), fail);
  }, [rpc, host]);
  return [seats, setSeats] as const;
}

/** One model picker per seat. Without a host the first of them leads; with one, they are its guests. */
export function SeatPickers({ host, seats, onChange, routing }: {
  host: string | null;
  seats: readonly Pick[];
  onChange(seats: Pick[]): void;
  routing?: ExperimentalProviderModelPickerProps["routing"];
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [adding, setAdding] = useState(false);
  const hosted = host === null ? 0 : 1;
  const add = () => {
    setAdding(true);
    rpc.call("another", { besides: host, seats: [...seats] })
      .then((next) => onChange([...seats, next as Pick]), fail)
      .finally(() => setAdding(false));
  };
  return (
    <>
      {seats.map((seat, index) => (
        <div key={index} className="flex items-center justify-between gap-1 rounded-md border border-border py-1 px-1">
          <ProviderModelPicker
            value={seat}
            onChange={(next) => onChange(seats.map((one, at) => (at === index ? next : one)))}
            {...(routing === undefined ? {} : { routing })}
          />
          {hosted + index === 0 && <span className="pr-1 text-sm text-muted-foreground">leads</span>}
          {hosted + seats.length > 2 && hosted + index > 0 && (
            <Button
              type="button" variant="ghost" size="sm" className="w-8 px-0" aria-label="Remove" disabled={adding}
              onClick={() => onChange(seats.filter((_, at) => at !== index))}
            >
              <Icon name="X" />
            </Button>
          )}
        </div>
      ))}
      {hosted + seats.length < MAX_SEATS && (
        <Button type="button" variant="ghost" size="sm" className="mr-auto" disabled={adding} onClick={add}>
          {adding ? "Adding…" : "Add one more"}
        </Button>
      )}
    </>
  );
}

/** On the New thread screen, once Council is the chosen model. */
export function NewCouncil({ projectId }: { projectId: string | null }) {
  const rpc = useRpc<typeof rpcContract>();
  const [seats, setSeats] = useSeats(null);
  if (seats === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-1 pb-1.5">
      <SeatPickers
        host={null} seats={seats}
        {...(projectId === null ? {} : { routing: { kind: "project" as const, projectId } })}
        onChange={(next) => {
          setSeats(next);
          rpc.call("remember", { seats: next }).catch((error: unknown) => {
            setSeats(seats);
            fail(error);
          });
        }}
      />
    </div>
  );
}
