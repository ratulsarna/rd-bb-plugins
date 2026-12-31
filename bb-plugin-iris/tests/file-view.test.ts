import { describe, expect, it, vi } from "vitest";
import { BUILTIN_PICK, VIEWER_EXTENSIONS, VIEWER_FILENAMES, VIEWER_LIMIT, formatBytes, keepBuiltinPicks, tooLargeText, viewerKind, viewerPath, viewerSource } from "../core/file-view";
import { check } from "../core/check";
import { encode } from "../shared/playground";
import { parseRoute, shareLink } from "../site/route";
import { keepBbPreviewDefault } from "../server/openers";

vi.hoisted(() => Object.assign(globalThis, { __IRIS_VERSION__: "0.0.0-test" }));

describe("which files Iris opens, and as what", () => {
  it("maps each offered extension and lcov.info to a view", () => {
    expect(viewerKind("cards/status.iris")).toBe("card");
    expect(viewerKind("out/q.CSV")).toBe("grid");
    expect(viewerKind("a.tsv")).toBe("grid");
    expect(viewerKind("events.jsonl")).toBe("grid");
    expect(viewerKind("page.har")).toBe("waterfall");
    expect(viewerKind("cpu.cpuprofile")).toBe("flamegraph");
    expect(viewerKind("coverage/lcov.info")).toBe("coverage");
    expect(viewerKind("C:\\cov\\LCOV.info")).toBe("coverage");
    expect(viewerKind("package.json")).toBe("json");
    expect(viewerKind("notes.info")).toBeNull();
    expect(viewerKind("readme.md")).toBeNull();
    // Every registered key has a view.
    for (const ext of VIEWER_EXTENSIONS) expect(viewerKind(`x.${ext}`)).not.toBeNull();
    for (const name of VIEWER_FILENAMES) expect(viewerKind(`dir/${name}`)).not.toBeNull();
  });

  it("names the file as Iris's server resolves it for the thread", () => {
    expect(viewerPath("src/a.csv", { kind: "workspace", threadId: "thr_1" })).toBe("src/a.csv");
    expect(viewerPath("runs/a.csv", { kind: "thread-storage", threadId: "thr_1" })).toBe("$BB_THREAD_STORAGE/runs/a.csv");
    expect(viewerPath("/abs/a.csv", { kind: "host", threadId: "thr_1" })).toBe("/abs/a.csv");
    expect(viewerPath("src/a.csv", { kind: "workspace", threadId: null })).toBeNull();
  });

  it("writes a card for each view that checks clean", () => {
    for (const kind of ["grid", "waterfall", "flamegraph", "coverage", "json"] as const) {
      const src = viewerSource(kind, '$BB_THREAD_STORAGE/odd "name".csv', 500);
      expect(src).toContain('load("$BB_THREAD_STORAGE/odd \\"name\\".csv"');
      const report = check(src);
      expect(report.issues, `${kind}: ${src}`).toEqual([]);
      expect(report.ok).toBe(true);
    }
    expect(viewerSource("grid", "a.csv", 10)).toContain("height={240}");
  });

  it("says a file's size when it is too large to draw", () => {
    expect(formatBytes(512)).toBe("512 bytes");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(9_400_000)).toBe("9.0 MB");
    expect(tooLargeText("big.json", 3 * 1024 * 1024, "json")).toBe("big.json is 3.0 MB. Iris draws files up to 2.0 MB here, so open it in bb's preview instead.");
    expect(VIEWER_LIMIT.grid).toBeGreaterThan(VIEWER_LIMIT.json);
  });
});

describe("bb's preview stays the default", () => {
  it("writes bb's own preview for keys nobody picked, once, and never over a pick", () => {
    const plan = keepBuiltinPicks({ csv: "other/grid", json: "__automatic__" }, ["csv", "json", "har", "tsv"], new Set(["har"]));
    // An explicit Automatic is the person's choice: kept.
    expect(plan.next).toEqual({ csv: "other/grid", json: "__automatic__", tsv: BUILTIN_PICK });
    expect(plan.added).toEqual(["tsv"]);
    expect(plan.handled).toEqual(["csv", "json", "tsv"]);
    expect(keepBuiltinPicks(undefined, ["iris"], new Set()).next).toEqual({ iris: BUILTIN_PICK });
  });

  function prefsFake(byExtension: Record<string, string>, byFilename: Record<string, string> = {}) {
    const prefs: Record<string, { value: Record<string, string>; revision: number }> = {
      "fileOpener.byExtension": { value: byExtension, revision: 3 },
      "fileOpener.byFilename": { value: byFilename, revision: 1 },
    };
    const sets: { key: string; value: Record<string, string>; expectedRevision: number }[] = [];
    const kv = new Map<string, unknown>();
    const fake = {
      bb: {
        storage: { kv: { get: async (k: string) => structuredClone(kv.get(k)), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)) } },
        log: { warn: () => undefined },
        sdk: {
          system: {
            uiPreferences: {
              list: async () => ({ preferences: structuredClone(prefs) }),
              set: async (a: { key: string; value: Record<string, string>; expectedRevision: number }) => {
                sets.push(a);
                prefs[a.key] = { value: a.value, revision: prefs[a.key].revision + 1 };
                return prefs[a.key];
              },
            },
          },
        },
      } as unknown as Parameters<typeof keepBbPreviewDefault>[0],
    };
    return { fake, sets, prefs };
  }

  it("seeds the picks at load and leaves them alone on the next load", async () => {
    const { fake, sets, prefs } = prefsFake({ csv: "other/grid", md: "notes/editor" });
    await keepBbPreviewDefault(fake.bb);
    expect(sets).toHaveLength(2);
    expect(prefs["fileOpener.byExtension"].value).toMatchObject({ csv: "other/grid", md: "notes/editor", json: BUILTIN_PICK, iris: BUILTIN_PICK, har: BUILTIN_PICK });
    expect(prefs["fileOpener.byFilename"].value).toEqual({ "lcov.info": BUILTIN_PICK });
    expect(sets[0].expectedRevision).toBe(3);
    // The person clears a pick back to Automatic: Iris doesn't write it again.
    delete prefs["fileOpener.byExtension"].value.json;
    await keepBbPreviewDefault(fake.bb);
    expect(sets).toHaveLength(2);
  });
});

describe("playground surfaces", () => {
  it("opens a reply's strip or a file from a link, and shares them back", () => {
    expect(parseRoute(`#/play?strip=${encode("see a.png")}`)).toEqual({ page: "play", shared: null, badLink: false, surface: { kind: "strip", text: "see a.png" } });
    expect(parseRoute("#/play?open=coverage%2Flcov.info")).toEqual({ page: "play", shared: null, badLink: false, surface: { kind: "open", path: "coverage/lcov.info" } });
    expect(parseRoute("#/play?strip=%%%")).toMatchObject({ badLink: true });
    expect(shareLink("https://x/", "see a.png", "strip")).toEqual({ ok: true, url: `https://x/#/play?strip=${encode("see a.png")}` });
    expect(shareLink("https://x/", " a/b.csv\n", "open")).toEqual({ ok: true, url: "https://x/#/play?open=a%2Fb.csv" });
  });
});
