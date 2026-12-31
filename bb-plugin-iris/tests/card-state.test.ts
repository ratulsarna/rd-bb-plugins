import { afterEach, expect, it, vi } from "vitest";
import { CardRuntime, compile } from "../core/program";
import { deferred } from "./server-fake";
import { bindInputs, cardState } from "../ui/card-state";

const runtime = () => new CardRuntime(compile('<state count={1} /><state label={"old"} />'));

function backend() {
  return {
    read: vi.fn<() => Promise<Record<string, unknown> | null>>().mockResolvedValue(null),
    write: vi.fn(async (_state: Record<string, unknown>) => true),
    report: vi.fn(),
  };
}

afterEach(() => { vi.useRealTimers(); });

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
  db.read.mockRejectedValueOnce(new Error("Offline"));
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
