import { afterEach, beforeEach, expect, it } from "vitest";
import {
  experimental_captureBridgeJsonRpcOutput as captureOutput,
  experimental_formatConformanceReport as formatReport,
  experimental_runBridgeConformance as runConformance,
  type CapturedBridgeJsonRpcOutput,
} from "@get-bb/plugin-sdk/provider-bridge/testing";
import { handleLine } from "../src/bridge";
import type { Call, News } from "../src/wire";

let output: CapturedBridgeJsonRpcOutput;
beforeEach(() => void (output = captureOutput()));
afterEach(() => output.restore());

/** Stands in for the bb server: answers the bridge's tool calls from a script. */
function server(news: News[]) {
  const calls: Call[] = [];
  const answer = (message: Record<string, unknown>) => {
    if (message.method !== "item/tool/call") return false;
    const call = (message.params as { arguments: Call }).arguments;
    calls.push(call);
    const reply =
      call.op === "start" ? { turn: `t${calls.length}` }
      : call.op === "poll" ? { news: news.slice(call.cursor) }
      : { added: true };
    handleLine(JSON.stringify({
      jsonrpc: "2.0", id: message.id,
      result: { success: true, contentItems: [{ type: "inputText", text: JSON.stringify(reply) }] },
    }));
    return true;
  };
  return { answer };
}

it("keeps bb's bridge rules", async () => {
  const bb = server([
    { type: "seats", state: { seats: [{ name: "Opus", model: "Opus 5.6", threadId: null, doing: "thinking" }] } },
    { type: "text", id: "m1", text: "Hello " },
    { type: "text", id: "m1", text: "there" },
    { type: "textEnd", id: "m1" },
    { type: "done", status: "completed" },
  ]);
  const report = await runConformance({
    transport: {
      send: handleLine,
      takeMessages: () => output.takeMessages().filter((message) => !bb.answer(message as unknown as Record<string, unknown>)),
    },
    providerId: "council",
    session: {
      cwd: process.cwd(),
      promptInput: [{ type: "text", text: "hello", mentions: [] }],
      zeroWorkPromptInput: [{ type: "text", text: "nothing", mentions: [] }],
      providerOptions: { permissionMode: "full" },
    } as Parameters<typeof runConformance>[0]["session"],
    timeoutMs: 4_000,
  });
  output.restore();
  expect(report.results.filter((result) => result.status === "fail"), formatReport(report)).toEqual([]);
}, 40_000);
