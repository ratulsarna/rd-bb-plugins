import { describe, expect, it } from "vitest";
import { converse, retrySeat, textBlock, type Floor, type Reply, type Seat } from "../src/room";
import type { RetryCue } from "../src/wire";

type Answer = string | Error | (Partial<Reply> & { text: string });

/** A room whose members answer from a script; `heard` is every prompt each was given. */
function room(scripts: Record<string, Answer[]>, delays: Record<string, number[]> = {}, leadName?: string) {
  const seats: Seat[] = Object.keys(scripts).map((name) => ({ id: name.toLowerCase(), name, unheard: [] }));
  const leadId = (leadName ? seats.find((s) => s.name === leadName) : seats[0])!.id;
  const screen: string[] = [];
  const troubles: { name: string; cue: RetryCue }[] = [];
  const heard: Record<string, string[]> = Object.fromEntries(seats.map(({ name }) => [name, []]));
  const active = new Set<string>();
  const state = { cutIn: new AbortController() };
  const floor: Floor = {
    async ask(name, blocks, onText) {
      if (active.has(name)) throw new Error(`${name} was asked twice at once`);
      active.add(name);
      heard[name]!.push(blocks.map((block) => block.text).join(""));
      const answer = scripts[name]!.shift();
      await new Promise((resolve) => setTimeout(resolve, delays[name]?.shift() ?? 1));
      active.delete(name);
      if (answer === undefined) throw new Error(`${name} was asked once too often`);
      if (answer instanceof Error) throw answer;
      const reply = typeof answer === "string" ? { text: answer } : answer;
      if (reply.text !== "") onText?.(reply.text);
      return { answer: reply.text, steps: 0, ...reply };
    },
    speak(name) {
      const line = screen.push(`${name}: `) - 1;
      return { write: (text) => void (screen[line] += text), end: (steps) => void (screen[line] += steps > 0 ? ` [${steps}]` : "") };
    },
    trouble: (name, _error, cue) => {
      troubles.push({ name, cue });
      screen.push(`${name} ✗`);
    },
    doing: () => undefined,
    get movedOn() {
      return state.cutIn.signal;
    },
    record: (name) => `log of ${name}`,
  };
  return {
    state,
    seats,
    leadId,
    screen,
    troubles,
    heard,
    scripts,
    say: (text: string, currentLeadId = leadId) => converse(seats, currentLeadId, [textBlock(text)], floor),
    retry: (memberId: string, cue: RetryCue, currentLeadId = leadId) => retrySeat(seats, currentLeadId, memberId, cue, floor),
  };
}

describe("a question to the whole room", () => {
  it("lets the lead speak first, stays quiet on [PASS], and gives the lead one reconsider when someone adds a point", async () => {
    const it = room(
      {
        Opus: ["Keep it 7 days.", "Good catch — words only is safer."],
        Astra: ["(private) words only", "Save only the words."],
        Qwen: ["(private) hm", "[PASS]"],
      },
      { Opus: [30, 1] },
    );
    await it.say("Save the recording?");
    expect(it.screen).toEqual([
      "Opus: Keep it 7 days.",
      "Astra: Save only the words.",
      "Opus: Good catch — words only is safer.",
    ]);
    expect(it.heard.Opus![1]).toContain("Astra said:\nSave only the words.");
    expect(it.heard.Opus![1]).toContain("Weigh all replies");
  });

  it("keeps the lead quiet on reconsider if nothing changes", async () => {
    const it = room({
      Opus: ["Keep it 7 days.", "[PASS]"],
      Astra: ["(private)", "Worth checking disk size."],
    });
    await it.say("Save the recording?");
    expect(it.screen).toEqual(["Opus: Keep it 7 days.", "Astra: Worth checking disk size."]);
    expect(it.heard.Opus).toHaveLength(2);
  });

  it("skips reconsider when everyone passes quietly", async () => {
    const it = room({
      Opus: ["Keep it 7 days."],
      Astra: ["(private)", "[PASS]"],
      Qwen: ["(private)", "👍 Opus"],
    });
    await it.say("Save the recording?");
    expect(it.screen).toEqual(["Opus: Keep it 7 days."]);
    expect(it.heard.Opus).toHaveLength(1);
  });

  it("has the others think before they see the lead's answer, and never shows those thoughts", async () => {
    const it = room({ Opus: ["Keep it 7 days."], Astra: ["SECRET", "[PASS]"] });
    await it.say("Save the recording?");
    expect(it.heard.Astra![0]).toContain("Save the recording?");
    expect(it.heard.Astra![0]).not.toContain("7 days");
    expect(it.heard.Astra![1]).toContain("Keep it 7 days.");
    expect(it.screen.join()).not.toContain("SECRET");
  });

  it("takes reactions from whoever is ready first", async () => {
    const it = room(
      { Opus: ["A", "[PASS]"], Astra: ["-", "Second point."], Qwen: ["-", "First point."] },
      { Astra: [40] },
    );
    await it.say("?");
    expect(it.screen).toEqual(["Opus: A", "Qwen: First point.", "Astra: Second point."]);
  });

  it("has the last one hear what the second one said, so the same point isn't made twice", async () => {
    const it = room({ Opus: ["A", "[PASS]"], Astra: ["-", "Not A, because B."], Qwen: ["-", "[PASS]"] });
    await it.say("?");
    expect(it.heard.Qwen![1]).toContain("Not A, because B.");
  });

  it("lets a non-first seat lead when leadId points to it", async () => {
    const it = room({ Opus: ["-", "[PASS]"], Astra: ["Astra leads first."] }, {}, "Astra");
    await it.say("Who leads?");
    expect(it.screen).toEqual(["Astra: Astra leads first."]);
    expect(it.heard.Astra![0]).toContain("You lead");
  });

  it("carries on with the next member when the lead can't answer, and lets the stand-in reconsider", async () => {
    const it = room({
      Opus: [new Error("limit")],
      Astra: ["-", "I'd say words only.", "Fair point, keep transcripts."],
      Qwen: ["-", "Keep timestamps too."],
    });
    await it.say("?");
    expect(it.screen).toEqual([
      "Opus ✗",
      "Astra: I'd say words only.",
      "Qwen: Keep timestamps too.",
      "Astra: Fair point, keep transcripts.",
    ]);
    expect(it.troubles).toEqual([{ name: "Opus", cue: { kind: "lead" } }]);
  });

  it("records a guest failure without double-calling when prepare fails, and lets Retry finish that part", async () => {
    const it = room({
      Opus: ["A"],
      Astra: [new Error("expired"), "Missed detail: check retries."],
      Qwen: ["-", "[PASS]"],
    });
    await it.say("first question");
    expect(it.screen).toEqual(["Opus: A", "Astra ✗"]);
    expect(it.troubles).toEqual([{ name: "Astra", cue: { kind: "weigh", speaker: "Opus" } }]);

    await it.retry("astra", it.troubles[0]!.cue);
    expect(it.screen).toEqual(["Opus: A", "Astra ✗", "Astra: Missed detail: check retries."]);
    expect(it.heard.Astra!.at(-1)).toContain("first question");
    expect(it.heard.Astra!.at(-1)).toContain("Opus said:\nA");
  });
});

describe("when the user speaks before the round is over", () => {
  it("stops the reactions at once, without waiting for a slow thinker, and nobody misses what was said", async () => {
    const it = room({ Opus: ["A"], Astra: ["-", "[PASS]"], Qwen: ["-", "C"] }, { Qwen: [400] });
    const round = it.say("old question");
    await new Promise((resolve) => setTimeout(resolve, 60));
    const before = Date.now();
    it.state.cutIn.abort();
    await round;
    expect(Date.now() - before).toBeLessThan(100);
    expect(it.screen).toEqual(["Opus: A"]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    it.state.cutIn = new AbortController();
    await it.say("@Qwen new question");
    expect(it.heard.Qwen![1]).toContain("Opus said:\nA");
  });
});

describe("calling on someone", () => {
  it("gets an answer from that one only, and the others hear it the next time they're asked", async () => {
    const it = room({ Opus: ["A busy week."], Astra: ["Fine by me."] });
    await it.say("@Opus why 7 days?");
    expect(it.screen).toEqual(["Opus: A busy week."]);
    await it.say("@Astra and you?");
    expect(it.heard.Astra).toHaveLength(1);
    expect(it.heard.Astra![0]).toContain("why 7 days?");
    expect(it.heard.Astra![0]).toContain("Opus said:\nA busy week.");
  });

  it("gives everyone a look when they found something out, with the way to their steps", async () => {
    const it = room({
      Opus: ["Then I drop the 7 days."],
      Astra: [{ text: "Checking.\n\n14 MB an hour.", answer: "14 MB an hour.", steps: 2 }],
      Qwen: ["[PASS]"],
    });
    await it.say("Astra check how big an hour is");
    expect(it.screen).toEqual(["Astra: Checking.\n\n14 MB an hour. [2]", "Opus: Then I drop the 7 days."]);
    expect(it.heard.Opus![0]).toContain("14 MB an hour.");
    expect(it.heard.Opus![0]).toContain("log of Astra");
  });

  it("never tells anyone the same thing twice", async () => {
    const it = room({ Opus: ["one", "two"], Astra: ["three"] });
    await it.say("@Opus first");
    await it.say("@Opus second");
    await it.say("@Astra third");
    expect(it.heard.Opus![1]).not.toContain("@Opus first");
    expect(it.heard.Astra![0]!.match(/Opus said:\none/g)).toHaveLength(1);
  });
});

describe("a discussion", () => {
  it("ends as soon as nobody has anything new, and the lead sums up", async () => {
    const it = room({ Opus: ["Ask once.", "**We agree** …"], Astra: ["[PASS]"], Qwen: ["[PASS]"] });
    await it.say("Discuss: how does it turn on?");
    expect(it.screen).toEqual(["Opus: Ask once.", "Opus: **We agree** …"]);
  });

  it("is cut off after two rounds when they keep going", async () => {
    const talk = () => Array.from({ length: 9 }, (_, turn) => `more ${turn}`);
    const it = room({ Opus: talk(), Astra: talk(), Qwen: talk() });
    await it.say("@discuss it");
    expect(it.screen).toHaveLength(7);
    expect(it.screen.at(-1)).toMatch(/^Opus/);
  });

  it("lets the next member open and close if the lead fails during discussion", async () => {
    const it = room({
      Opus: [new Error("down")],
      Astra: ["Start with SQLite.", "**We agree** SQLite."],
      Qwen: ["[PASS]"],
    });
    await it.say("@discuss storage");
    expect(it.screen).toEqual(["Opus ✗", "Astra: Start with SQLite.", "Astra: **We agree** SQLite."]);
    expect(it.troubles).toEqual([{ name: "Opus", cue: { kind: "open" } }]);
  });
});
