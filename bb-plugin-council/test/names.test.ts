import { describe, expect, it } from "vitest";
import { addressOf, isPass, seatNames } from "../src/names";

describe("seat names", () => {
  it("uses the word people say, not the maker or the version", () => {
    expect(seatNames(["Opus 5.6", "GPT-6.3-Astra", "Qwen4 Max"])).toEqual(["Opus", "Astra", "Qwen"]);
    expect(seatNames(["GPT-6.1 Terra", "Claude Haiku 5.5", "DeepSeek V4.1 Flash 1214"])).toEqual(["Terra", "Haiku", "DeepSeek"]);
    expect(seatNames(["GPT-5.5", "MiniMax-M3", "GLM-5.3-Flash"])).toEqual(["GPT", "MiniMax", "GLM"]);
  });
  it("tells two of the same apart, and copes with a name it can't read", () => {
    expect(seatNames(["Opus 5.6", "Opus 5.5", "4.1"])).toEqual(["Opus", "Opus 2", "Guest"]);
  });
});

describe("who a message is for", () => {
  const names = ["Opus", "Astra", "Opus 2"];
  const named = (...called: string[]) => ({ to: "named", names: called });
  it.each([
    ["Should Mira save the recording?", { to: "room" }],
    ["I think Opus is right", { to: "room" }],
    ["What's an opusculum?", { to: "room" }],
    ["mail me at ratul@astral.dev", { to: "room" }],
    ["@Opus why 7 days?", named("Opus")],
    ["why 7 days, @astra?", named("Astra")],
    ["Astra check how big it is", named("Astra")],
    ["Okay Astra, check it", named("Astra")],
    ["Opus and Astra, which one?", named("Opus", "Astra")],
    ["@Opus 2 what do you say", named("Opus 2")],
    ["@Astra tell @Astra", named("Astra")],
    ["Discuss: how should it turn on?", { to: "discussion" }],
    ["the switch thing, @discuss", { to: "discussion" }],
    ["We should discuss pricing later", { to: "room" }],
    ["", { to: "room" }],
    ["[bb message from thread:thr_abc123]\n\nAstra check it", named("Astra")],
  ])("%s", (text, expected) => expect(addressOf(text, names)).toEqual(expected));
});

describe("quiet passes", () => {
  const names = ["Opus", "Astra"];
  it.each([
    ["", true],
    ["[PASS]", true],
    ["  [pass]  ", true],
    ["👍", true],
    [" 👍🏽 Astra. ", true],
    ["👌 @Opus", true],
    ["👍 Agree with opus, nothing to add.", true],
    ["[PASS] wait, one real bug here.", false],
    ["👍 Opus, but fix the timeout.", false],
    ["I'd keep only the words. 👍 to the rest.", false],
    ["👍 Opus, but the retention window is wrong: people edit notes for weeks, so 7 days loses audio.", false],
  ])("%s", (reply, expected) => expect(isPass(reply, names)).toBe(expected));
});
