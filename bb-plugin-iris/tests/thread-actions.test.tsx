import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { ComposerBridge } from "../ui/composers";
import { useActions } from "../ui/env";
import { CardRuntime, compile } from "../core/program";

const { send, error, other, here, listComposers } = vi.hoisted(() => {
  const composer = (threadId: string) => ({
    scope: { kind: "thread", threadId },
    draft: { text: "Unsent notes", mentions: [], attachments: ["notes.png"] },
    replace: vi.fn(),
    submit: vi.fn(),
    insert: vi.fn(),
    focus: vi.fn(),
  });
  const other = composer("other");
  const here = composer("here");
  return { send: vi.fn(), error: vi.fn(), other, here, listComposers: vi.fn(() => [other, here]) };
});

vi.mock("react", async (load) => ({
  ...await load<typeof import("react")>(),
  useLayoutEffect: (mount: () => void) => mount(),
}));

vi.mock("@get-bb/plugin-sdk/app", () => ({
  useComposers: listComposers,
  useSdk: () => ({ threads: { send } }),
  useBbNavigate: () => ({}),
  useRpc: () => ({}),
}));
vi.mock("sonner", () => ({ toast: { error, message: vi.fn() } }));

function perform(threadId: string | null, kind: "send" | "insert" | "explain") {
  function Card() {
    const actions = useActions({ threadId, runtime: new CardRuntime(compile("")) });
    actions.perform([{ $iris: "action", kind, args: ["Check the diff"] }]);
    return null;
  }
  renderToStaticMarkup(<Card />);
}

beforeEach(() => {
  vi.clearAllMocks();
  renderToStaticMarkup(<ComposerBridge />);
});

it.each(["here", "offscreen"])("sends just the card text to %s without borrowing a draft", (threadId) => {
  perform(threadId, "send");
  expect(send).toHaveBeenCalledWith({ threadId, mode: "queue-if-active", input: [{ type: "text", text: "Check the diff", mentions: [] }] });
  for (const c of [other, here]) {
    expect(c.replace).not.toHaveBeenCalled();
    expect(c.submit).not.toHaveBeenCalled();
  }
});

it("keeps a gallery demo out of open threads", () => {
  perform(null, "send");
  perform(null, "insert");
  expect(send).not.toHaveBeenCalled();
  expect(other.submit).not.toHaveBeenCalled();
  expect(other.insert).not.toHaveBeenCalled();
});

it("appends to the intended draft and never falls back to another thread", async () => {
  perform("here", "insert");
  expect(here.insert).toHaveBeenCalledWith("Check the diff", { at: "end", block: true });
  perform("offscreen", "explain");
  await Promise.resolve();
  expect(other.insert).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalled();
});

it("keeps the draft intact when sending fails", async () => {
  send.mockRejectedValueOnce(new Error("Offline"));
  perform("here", "send");
  await vi.waitFor(() => expect(error).toHaveBeenCalled());
  expect(here.replace).not.toHaveBeenCalled();
  expect(here.submit).not.toHaveBeenCalled();
});

it("reads the composer list once for the window regardless of how many cards render", () => {
  for (let i = 0; i < 40; i++) perform("here", "insert");
  expect(here.insert).toHaveBeenCalledTimes(40);
  expect(listComposers).toHaveBeenCalledTimes(1);
});
