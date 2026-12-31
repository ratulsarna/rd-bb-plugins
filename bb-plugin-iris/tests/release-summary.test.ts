import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { CATALOG } from "../core/catalog";
import { SAMPLE_SUMMARY, linkIcon, normalizeReleaseSummary, platformLine, summaryIcon, summaryState } from "../core/release-summary";

describe("ReleaseSummary data", () => {
  it("reads every field, with lists as strings or objects and platforms as a list or keyed object", () => {
    const { model, problems } = normalizeReleaseSummary({
      name: "Acme",
      version: "1.4.0",
      headline: "Faster sync",
      platforms: { web: "released", desktop: { state: "in review", build: "88", url: "https://example.com/d" } },
      highlights: ["One", { title: "Two", detail: "more" }],
      test: "Open the app",
      issues: [{ title: "Slow on old phones", url: "https://example.com/i/1" }],
      links: [{ label: "Release notes", href: "https://example.com/releases/1.4.0" }, "https://example.com/pull/7"],
    });
    expect(problems).toEqual([]);
    expect(model.platforms.map((p) => [p.name, p.status?.label, p.status?.tone, p.build, p.url])).toEqual([
      ["web", "Released", "good", undefined, undefined],
      ["desktop", "In review", "warn", "88", "https://example.com/d"],
    ]);
    expect(model.highlights).toEqual([{ title: "One" }, { title: "Two", detail: "more" }]);
    expect(model.test).toEqual([{ title: "Open the app" }]);
    expect(model.issues[0]).toMatchObject({ title: "Slow on old phones", url: "https://example.com/i/1" });
    expect(model.links.map((l) => [l.label, l.icon])).toEqual([
      ["Release notes", "file-text"],
      ["example.com/pull/7", "git-pull-request"],
    ]);
  });

  it("names problems in plain words", () => {
    expect(normalizeReleaseSummary({ platforms: 3 }).problems.join(" | ")).toMatch(/platforms needs a list.*needs a name, version or headline/);
    expect(normalizeReleaseSummary({ version: "1", highlights: [{}], links: [{ label: "x" }] }).problems).toEqual(["highlight 1 needs text", "link 1 needs an href"]);
  });

  it("adds the platforms up into one state, unless one is given", () => {
    const state = (platforms: unknown[], extra = {}) => summaryState(normalizeReleaseSummary({ version: "1", platforms, ...extra }).model);
    expect(state([{ name: "Web", state: "released" }, { name: "CLI", state: "published" }])).toMatchObject({ tone: "good", label: "Released" });
    expect(state([{ name: "Web", state: "released" }, { name: "iOS", state: "in review" }, { name: "Android", state: "processing" }])).toMatchObject({ tone: "warn", label: "1 of 3 released" });
    expect(state([{ name: "Web", state: "released" }, { name: "iOS", state: "failed" }])).toMatchObject({ tone: "bad", label: "1 of 2 failed" });
    expect(state([{ name: "Web", state: "processing" }])).toMatchObject({ tone: "info", label: "Processing", running: true });
    expect(state([{ name: "Web" }])).toBeNull();
    expect(state([{ name: "Web", state: "failed" }], { state: "rolled back" })).toMatchObject({ label: "Rolled back" });
  });

  it("stays generic: icons for any platform name, and a line that skips the release's own version", () => {
    expect(summaryIcon("CLI")).toBe("square-terminal");
    expect(summaryIcon("VS Code extension")).toBe("layers");
    expect(summaryIcon("Web")).toBe("globe");
    expect(summaryIcon("Desktop")).toBe("monitor");
    expect(summaryIcon("Phone")).toBe("smartphone");
    expect(summaryIcon("Fridge")).toBe("rocket");
    expect(linkIcon("CI run", "https://example.com/actions/runs/1")).toBe("workflow");
    expect(linkIcon("Beta page", "https://example.com/beta")).toBe("flask-conical");
    const { model } = normalizeReleaseSummary(SAMPLE_SUMMARY);
    expect(platformLine(model.platforms[1], model)).toBe("build 418");
    expect(platformLine({ ...model.platforms[1], version: "2.4.1" }, model)).toBe("2.4.1, build 418");
  });
});

describe("ReleaseSummary in a card", () => {
  it("checks the props it is given, and leaves a file's fields to the file", () => {
    const spec = CATALOG.find((c) => c.name === "ReleaseSummary")!;
    expect(check(spec.example).ok).toBe(true);
    expect(check(`<ReleaseSummary version="1.0" platforms={3} />`).ok).toBe(false);
    expect(check(`<ReleaseSummary file="$BB_THREAD_STORAGE/release.json" />`).ok).toBe(true);
    expect(check(`<ReleaseSummary file="$BB_THREAD_STORAGE/release.json" links={[{ label: "PR", href: "https://example.com/pull/1" }]} />`).ok).toBe(true);
    expect(check(`<Shipped name="Acme" version="2.0" />`).ok).toBe(true);
  });
});
