import type { BbPluginApi } from "@get-bb/plugin-sdk";

export const ORACLE_REPORT = `Your manager receives your final answer as a notification. Keep the same review depth.
For routine work aim for 400 characters in the final answer. Include the item, verdict, every material correction or decision, and what to do next. If that is the whole review, just answer.
If only the supporting detail is long, first post the complete review in ONE progress message (commentary) headed "Full review" on its own line. Immediately run \`bb assistants report-link\`. Include its exact @thread link in your short final answer. If it fails, give the full review in the final answer.
Always give blockers, failures, unresolved questions, requests for approval and safety concerns in full in the final answer. If shortening risks losing anything the manager must act on, use the full answer. Keep bb's normal delivery. Do not send a duplicate message.`;

export async function reportLink(bb: BbPluginApi, threadId: string): Promise<string> {
  // A steer can land between writing a review and requesting its link.
  const events = await bb.sdk.threads.events.list({
    threadId, order: "desc", limit: "8",
    types: ["item/completed", "client/turn/requested", "turn/started", "turn/completed"],
  });
  for (const event of events) {
    if (event.type !== "item/completed") break;
    const { item } = event.data;
    if (item.type === "reasoning") continue;
    if (item.type === "agentMessage" && !item.parentToolCallId && /^Full review\r?\n\s*\S/.test(item.text))
      return `@thread:${threadId}#msg=${event.seq}`;
    break;
  }
  throw new Error("No current full review found. Give the full report in your final answer.");
}
