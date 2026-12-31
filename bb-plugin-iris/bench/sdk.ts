import { useSyncExternalStore } from "react";
export * from "../site/sdk-shim";

let revision = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const composers: never[] = [];

export function useComposers() {
  useSyncExternalStore(subscribe, () => revision);
  return composers;
}

export function changeDraft() {
  revision++;
  for (const listener of listeners) listener();
  return listeners.size;
}
