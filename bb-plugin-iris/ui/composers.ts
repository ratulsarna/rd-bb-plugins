import { useLayoutEffect } from "react";
import { useComposers, type PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";

let visible: readonly PluginComposerApi[] = [];

export function ComposerBridge() {
  const composers = useComposers();
  useLayoutEffect(() => {
    visible = composers;
    return () => {
      visible = [];
    };
  }, [composers]);
  return null;
}

export function insertInThread(threadId: string | null, text: string) {
  if (!threadId) {
    toast.message(text);
    return;
  }
  const composer = visible.find((c) => c.scope.kind === "thread" && c.scope.threadId === threadId);
  if (!composer) {
    toast.error("Open the card's thread to add this to its draft.");
    return;
  }
  composer.insert(text, { at: "end", block: true });
  composer.focus();
}
