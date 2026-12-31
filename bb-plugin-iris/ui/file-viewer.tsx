// Modified for Ratul's Iris fork. See NOTICE.
import { experimental_useThread, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { useState } from "react";
import { fileCardTarget } from "../core/file-view";
import { IrisBlock } from "./block";
import { useFileCard } from "./file-card";

export function IrisFileOpener(props: PluginFileOpenerProps) {
  const { source, Original, experimental_lineRange } = props;
  if (!source.threadId || experimental_lineRange) return <Original />;
  return <ThreadFile {...props} threadId={source.threadId} />;
}

function ThreadFile({ path, source, threadId, Original }: PluginFileOpenerProps & { threadId: string }) {
  const state = experimental_useThread(threadId);
  if (state.status === "loading") return <div aria-busy="true" />;
  const target = state.thread && fileCardTarget(path, source, state.thread.environmentId);
  if (!target) return <Original />;
  return <CardFile key={target.stateKey} {...target} Original={Original} />;
}

function CardFile({ file, threadId, stateKey, Original }: NonNullable<ReturnType<typeof fileCardTarget>> & Pick<PluginFileOpenerProps, "Original">) {
  const [preview, setPreview] = useState(false);
  const { source, error } = useFileCard(threadId, preview ? null : file);
  if (preview) return <Original />;
  return (
    <div className="h-full overflow-y-auto p-4" aria-busy={!source && !error}>
      <div className="mb-2 flex justify-end">
        <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setPreview(true)}>Open source in bb</button>
      </div>
      {source && <IrisBlock source={source} streaming={false} threadId={threadId} mode="panel" stateKey={stateKey} fromFile bare />}
      {error && <div role="status" className="text-xs text-muted-foreground">{source ? "Showing the last version. " : ""}Couldn’t read this card. {error}</div>}
    </div>
  );
}
