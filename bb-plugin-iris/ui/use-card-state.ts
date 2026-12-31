import { useEffect, useMemo, useRef } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { CardRuntime } from "../core/program";
import type { RpcContract } from "../shared/rpc";
import { bindInputs, cardState, readCardState } from "./card-state";

export function useCardState(key: string | null, report: (message: string) => void = toast.error) {
  const rpc = useRpc<RpcContract>();
  return useMemo(() => {
    if (!key) return null;
    return cardState(key, {
      read: () => readCardState(key, (keys) => rpc.call("state_get", { keys })),
      write: async (state) => (await rpc.call("state_set", { key, state })).ok,
      report,
    });
  }, [key, rpc, report]);
}

export function useSavedInputs(runtime: CardRuntime, threadId: string | null, key: string | null) {
  const store = useCardState(key);
  const binding = useRef<ReturnType<typeof bindInputs> | null>(null);
  useEffect(() => {
    if (!store) return;
    const inputs = bindInputs(runtime, store);
    binding.current = inputs;
    return () => {
      binding.current = null;
      void inputs.disconnect();
    };
  }, [store, runtime]);

  useRealtime("iris-card-state", (payload) => {
    const event = payload as { threadId?: unknown; item?: unknown } | null;
    if (event?.threadId === threadId && typeof event.item === "string" && key?.endsWith(`|${event.item}`)) {
      void binding.current?.restore();
    }
  });
}
