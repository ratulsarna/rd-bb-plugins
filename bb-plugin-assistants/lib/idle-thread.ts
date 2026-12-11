import type { BbPluginApi } from "@get-bb/plugin-sdk";

type Row = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["list"]>>[number];
type Entry = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["queuedMessages"]["list"]>>[number];

function isReminder(entry: Entry): entry is Entry & { sendAt: number } {
  return entry.initiator === "user" && entry.payload.kind === "inline" && entry.editable && !entry.groupWithNext &&
    entry.sendAt !== null && entry.sendAt > Date.now() && entry.content.every((b) => b.type === "text");
}

export async function requireIdle(bb: BbPluginApi, row: Row, action: "Refresh" | "Switch", movingHelpers = false) {
  const { activity } = row;
  const refuse = (why: string) => {
    throw new Error(`${row.title ?? row.id} ${why}. ${action} again once it is idle.`);
  };
  if (row.status === "error") refuse(action === "Refresh" ? "has a failed turn a refresh would take Retry from" : "has a failed turn");
  if (row.status !== "idle") refuse("is in a turn");
  if (row.hasPendingInteraction) refuse("is waiting for your answer");
  if (activity.activeBackgroundCommandCount + activity.activeBackgroundAgentCount + activity.activeWorkflowCount > 0)
    refuse("is running background work");
  if (action === "Switch" && (activity.activeGoalCount || activity.activePlanModeCount)) refuse("has an active goal or plan");
  // The summary hides waiting messages behind failed ones and bb's own notices.
  const queue = await bb.sdk.threads.queuedMessages.list({ threadId: row.id });
  const reminders = [];
  for (const entry of queue) {
    if (movingHelpers && entry.initiator === "system" && entry.content.every((block) =>
      block.type === "text" && block.text.includes("These threads are no longer children of this thread:"))) continue;
    if (action === "Switch" && isReminder(entry)) reminders.push(entry);
    else refuse("has messages waiting");
  }
  return reminders;
}
