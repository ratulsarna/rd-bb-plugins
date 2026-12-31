import { describe, expect, it } from "vitest";
import { clockLabel, countdownText, readSpan, readWhen, spanText } from "../core/when";

const now = new Date(2026, 4, 14, 22, 30).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 4, d, h, m).getTime();

describe("when", () => {
  it("reads spans", () => {
    expect(readSpan("41s")).toBe(41_000);
    expect(readSpan("1h 30m")).toBe(5_400_000);
    expect(readSpan("90 min")).toBe(5_400_000);
    expect(readSpan("00:01:20")).toBe(80_000);
    expect(readSpan(250)).toBe(250);
    for (const v of ["soon", "", null, -4, "3 bananas", "5 minutes from now"]) expect(readSpan(v)).toBeNull();
  });

  it("reads instants in the forms tools and people write", () => {
    expect(readWhen("2026-05-14T18:00:00Z", now)).toBe(Date.UTC(2026, 4, 14, 18));
    expect(readWhen(1_778_000_000, now)).toBe(1_778_000_000_000);
    expect(readWhen(1_778_000_000_000, now)).toBe(1_778_000_000_000);
    expect(readWhen(1_778_000_000_000_000, now)).toBe(1_778_000_000_000);
    expect(readWhen("21:40", now)).toBe(at(14, 21, 40));
    expect(readWhen("23:10", now)).toBe(at(13, 23, 10));
    expect(readWhen("yesterday 18:00", now)).toBe(at(13, 18));
    expect(readWhen("yesterday", now)).toBe(at(13, 0));
    expect(readWhen("2h ago", now)).toBe(now - 7_200_000);
    expect(readWhen("2h", now)).toBe(now - 7_200_000);
    expect(readWhen("in 15 min", now)).toBe(now + 900_000);
    expect(readWhen("2026-05-14", now)).toBe(at(14, 0));
  });

  it("gives null for what isn't a time", () => {
    for (const v of ["", "later", "25:00", "0001-01-01T00:00:00Z", 0, -1, Number.NaN, {}, null, undefined]) expect(readWhen(v, now)).toBeNull();
  });

  it("labels instants and spans", () => {
    expect(clockLabel(at(14, 21, 40), now)).toBe("9:40 PM");
    expect(clockLabel(at(13, 21, 40), now)).toBe("yesterday 9:40 PM");
    expect(clockLabel(at(15, 9), now)).toBe("tomorrow 9:00 AM");
    expect(clockLabel(at(2, 9), now)).toBe("May 2, 9:00 AM");
    expect(spanText(8000)).toBe("8 s");
    expect(spanText(12_000_000)).toBe("3 h 20 min");
    expect(spanText(3 * 86_400_000)).toBe("3 d");
    expect(countdownText(75_000)).toBe("1 min 15 s");
    expect(countdownText(150_000)).toBe("2 min");
    expect(countdownText(-5)).toBe("0 s");
  });
});
