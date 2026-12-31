import { useSyncExternalStore } from "react";

let revision = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const composer = {
  scope: { kind: "thread", threadId: "preview" },
  text: "",
  insert(text: string) { this.text += text; },
  focus() {},
};
const composers = [composer];

export function useComposers() {
  useSyncExternalStore(subscribe, () => revision);
  return composers;
}

export function changeDraft() {
  revision++;
  for (const listener of listeners) listener();
  return listeners.size;
}

const rpc = { call: async () => ({ state: null, pins: [] }) };
const host = { subscribe: () => () => {} };
export const useRpc = () => rpc;
export const useSdk = () => host;
export const useRealtime = () => {};
export const useBbNavigate = () => host;
export const useSettings = () => ({ values: {} });
export const experimental_useAppPanel = () => null;
export const experimental_useQuestionFormHost = () => null;
export const experimental_useTimelineViewport = () => null;
export const experimental_useExperiment = () => false;
export const experimental_FilePreview = () => null;
export const experimental_useRpcKeyedQuery = () => ({});
export const experimental_saveFile = () => false;
export const experimental_copyToClipboard = () => false;
export const Markdown = ({ content }: { content: string }) => content;
export const experimental_SourceCode = Markdown;
export const experimental_Diff = ({ patch }: { patch: string }) => patch;
export const experimental_WideBlock = ({ children }: { children: React.ReactNode }) => children;
