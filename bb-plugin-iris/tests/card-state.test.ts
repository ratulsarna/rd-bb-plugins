import { afterEach, expect, it, vi } from "vitest";
import { CardRuntime, compile } from "../core/program";
import { deferred } from "./server-fake";
import { bindInputs, cardState, readCardState } from "../ui/card-state";

const runtime = () => new CardRuntime(compile('<state count={1} /><state label={"old"} />'));

function backend() {
  return {
    read: vi.fn<() => Promise<Record<string, unknown> | null>>().mockResolvedValue(null),
    write: vi.fn(async (_state: Record<string, unknown>) => true),
    report: vi.fn(),
  };
}

afterEach(() => { vi.useRealTimers(); });

it("reads a reply of 40 cards in bounded groups, keeping empty results in their own slots", async () => {
  const load = vi.fn(async (keys: string[]) => keys.map((key) => key === "17" ? null : { id: key }));
  const ids = Array.from({ length: 40 }, (_, n) => String(n));
  const results = await Promise.all(ids.map((key) => readCardState(key, load)));
  expect(results.map((state) => state?.id ?? null)).toEqual(ids.map((key) => key === "17" ? null : key));
  expect(load.mock.calls.map(([keys]) => keys.length)).toEqual([16, 16, 8]);
  await readCardState("17", load);
  expect(load).toHaveBeenCalledTimes(4);
});

it("refuses an incomplete batch without poisoning later reads", async () => {
  const failed = ["a", "b"].map((key) => readCardState(key, async () => [{ wrong: true }]));
  expect((await Promise.allSettled(failed)).map((r) => r.status)).toEqual(["rejected", "rejected"]);
  await expect(readCardState("a", async () => [{ right: true }])).resolves.toEqual({ right: true });
});

it("merges a last-moment edit with a late initial read, even when leaving immediately", async () => {
  const db = backend();
  db.read.mockResolvedValue({ count: 9, label: "saved" });
  const card = runtime();
  const binding = bindInputs(card, cardState("early", db));
  card.setState("count", 2);
  await binding.disconnect();
  expect(db.write).toHaveBeenCalledExactlyOnceWith({ count: 2, label: "saved" });
});

it("coalesces a drag, preserves concurrent agent changes, and ignores live redraws", async () => {
  vi.useFakeTimers();
  const db = backend();
  const card = runtime();
  const binding = bindInputs(card, cardState("drag", db));
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 60; i++) card.setState("count", i);
  db.read.mockResolvedValue({ count: 7, label: "new" });
  await binding.restore();
  expect(card.snapshot()).toEqual({ count: 59, label: "new" });
  expect(db.write).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  card.update(card.program);
  await vi.advanceTimersByTimeAsync(1000);
  await binding.disconnect();
  expect(db.write).toHaveBeenCalledExactlyOnceWith({ count: 59, label: "new" });
});

it("saves the first component-only change and removes saved progress on reset", async () => {
  const db = backend();
  const card = new CardRuntime(compile(""));
  const store = cardState("quiz", db);
  const binding = bindInputs(card, store);
  card.setState("@progress", 3);
  await store.flush();
  expect(db.write).toHaveBeenCalledWith({ "@progress": 3 });
  card.reset();
  await binding.disconnect();
  expect(db.write).toHaveBeenLastCalledWith({});
});

it("orders a mini-app reopen behind the previous mount's final save", async () => {
  const db = backend();
  const previous = cardState("app", db);
  await previous.read(vi.fn());
  const pending = deferred<boolean>();
  db.write.mockReturnValueOnce(pending.promise);
  previous.save(() => ({ storage: { choice: "B" } }));
  const flushed = previous.flush();
  const next = cardState("app", db);
  const opened = next.read(vi.fn());
  await Promise.resolve();
  expect(db.read).toHaveBeenCalledTimes(1);
  pending.resolve(true);
  await Promise.all([flushed, opened]);
  expect(db.read).toHaveBeenCalledTimes(2);
  expect(db.write).toHaveBeenCalledExactlyOnceWith({ storage: { choice: "B" } });
});

it("reports a failed load and never overwrites unseen data with defaults", async () => {
  const db = backend();
  db.read.mockRejectedValue(new Error("Offline"));
  const card = runtime();
  const binding = bindInputs(card, cardState("read-error", db));
  card.setState("count", 2);
  await binding.disconnect();
  expect(db.write).not.toHaveBeenCalled();
  expect(db.report).toHaveBeenCalled();
});

it("reports both refused and failed saves, and allows the next edit to save", async () => {
  const db = backend();
  db.write.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("Disconnected"));
  const card = runtime();
  const store = cardState("save-error", db);
  const binding = bindInputs(card, store);
  db.read.mockResolvedValue({ count: 1, label: "old" });
  for (const value of [2, 3, 4]) {
    card.setState("count", value);
    await store.flush();
    if (value < 4) {
      await binding.restore();
      expect(card.getState("count")).toBe(value);
    }
  }
  await binding.disconnect();
  expect(db.report).toHaveBeenCalledTimes(2);
  expect(db.write).toHaveBeenLastCalledWith({ count: 4, label: "old" });
});

it("retries an unavailable read before saving and keeps untouched fields", async () => {
  const db = backend();
  db.read.mockRejectedValueOnce(new Error("Offline")).mockResolvedValue({ count: 4, label: "kept" });
  const card = runtime();
  const binding = bindInputs(card, cardState("recovered", db));
  card.setState("count", 5);
  await binding.disconnect();
  expect(db.write).toHaveBeenCalledExactlyOnceWith({ count: 5, label: "kept" });
});

it("keeps saved inputs for the rest of a streaming reply even if the user leaves early", async () => {
  const db = backend();
  db.read.mockResolvedValue({ count: 4, label: "old choice" });
  const card = new CardRuntime(compile("<state count={1} />"));
  const binding = bindInputs(card, cardState("stream", db));
  card.setState("count", 5);
  await binding.disconnect();
  expect(db.write).toHaveBeenCalledExactlyOnceWith({ count: 5, label: "old choice" });
  card.update(compile('<state count={1} /><state label={"default"} />'));
  expect(card.answers()).toEqual({ count: 5, label: "old choice" });
});

it("retries a failed read on unmount without a second edit", async () => {
  const db = backend();
  const offline = new Error("Offline");
  db.read.mockRejectedValueOnce(offline).mockRejectedValueOnce(offline).mockResolvedValue({ count: 4, label: "saved" });
  const card = runtime();
  const store = cardState("retry", db);
  const binding = bindInputs(card, store);
  card.setState("count", 6);
  await store.flush();
  expect(db.write).not.toHaveBeenCalled();
  await binding.disconnect();
  expect(db.write).toHaveBeenCalledExactlyOnceWith({ count: 6, label: "saved" });
});

it("rejects an oversize key before it can spoil other cards' reads", async () => {
  const load = vi.fn(async (keys: string[]) => keys.map((id) => ({ id })));
  const valid = readCardState("ok", load);
  await expect(readCardState("x".repeat(301), load)).rejects.toThrow();
  await expect(valid).resolves.toEqual({ id: "ok" });
  expect(load).toHaveBeenCalledExactlyOnceWith(["ok"]);
});
