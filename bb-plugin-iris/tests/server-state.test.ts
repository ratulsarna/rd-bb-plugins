import { describe, expect, it } from "vitest";
import { cardStateKey, createState } from "../server/state";
import { MAX_KV_BYTES } from "../server/cache";
import { fakeBb } from "./server-fake";

const cardKey = "thr_a:turn1:parent|item:msg_1#iris#0";

describe("card state", () => {
  it("saves and reads a card's own state", async () => {
    const { bb, kv } = fakeBb();
    const state = createState(bb.storage.kv);
    expect(await state.set(cardKey, { seats: 12 })).toEqual({ ok: true });
    expect(kv.get(`state:${cardKey}`)).toEqual({ seats: 12 });
    expect(await state.get(cardKey)).toEqual({ state: { seats: 12 } });
  });

  it("never reads or writes a thread's pins or agent-set values through a card key", async () => {
    const { bb, kv } = fakeBb();
    const state = createState(bb.storage.kv);
    kv.set("state:pins:thr_a", { pins: [{ id: "build", title: "Build", source: "<Card />", by: "person", at: 1 }] });
    kv.set("state:pin:thr_a", { source: "<Card />" });
    kv.set("state:cardset:thr_a:item:msg_1#iris#0", { seats: 3 });
    for (const key of ["pins:thr_a", "pin:thr_a", "cardset:thr_a:item:msg_1#iris#0"]) {
      expect(cardStateKey(key)).toBe(false);
      expect(await state.get(key)).toEqual({ state: null });
      expect(await state.set(key, { pins: [] })).toEqual({ ok: false });
    }
    // Untouched.
    expect(kv.get("state:pins:thr_a")).toMatchObject({ pins: [{ id: "build" }] });
    expect(kv.get("state:pin:thr_a")).toEqual({ source: "<Card />" });
    expect(kv.get("state:cardset:thr_a:item:msg_1#iris#0")).toEqual({ seats: 3 });
  });

  it("reads the agent's pending values until the card saves its own", async () => {
    const { bb, kv } = fakeBb();
    const state = createState(bb.storage.kv);
    kv.set("state:cardset:thr_a:item:msg_1#iris#0", { seats: 20 });
    expect(await state.get(cardKey)).toEqual({ state: { seats: 20 } });
    await state.set(cardKey, { seats: 5 });
    expect(await state.get(cardKey)).toEqual({ state: { seats: 5 } });
  });

  it("measures state in UTF-8 bytes, under bb's 256 KB row limit", async () => {
    const { bb, kv } = fakeBb();
    const state = createState(bb.storage.kv);
    // 70,000 emoji: 140,000 UTF-16 characters (under the old 200,000-character check) but 280 KB of UTF-8.
    const emoji = "\u{1F600}".repeat(70_000);
    expect(emoji.length).toBeLessThan(200_000);
    expect(await state.set(cardKey, { note: emoji })).toEqual({ ok: false });
    expect(kv.has(`state:${cardKey}`)).toBe(false);
    const fits = "a".repeat(MAX_KV_BYTES - 100);
    expect(await state.set(cardKey, { note: fits })).toEqual({ ok: true });
  });
});
