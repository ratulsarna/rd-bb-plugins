import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { allowedHost, normalizeQuery, photoWidth, plainText, readCommons, readNominatim, readPhoton, tileUrl, USER_AGENT } from "../core/web";
import { WEB_MIGRATIONS, Gate, createWebSource } from "../web-source";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function source(routes: Record<string, () => Response>, enabled = true) {
  const db = new Database(":memory:");
  for (const s of WEB_MIGRATIONS) db.exec(s);
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init });
    const hit = Object.entries(routes).find(([prefix]) => u.startsWith(prefix));
    if (!hit) throw new Error(`no route for ${u}`);
    return hit[1]();
  }) as typeof fetch;
  let on = enabled;
  const web = createWebSource({ db, enabled: () => on, fetch: fake });
  return { web, calls, db, setEnabled: (v: boolean) => (on = v) };
}

const json = (body: unknown, type = "application/json") => () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": type } });
const png = () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });

const commonsBody = {
  query: {
    pages: [
      { index: 2, title: "File:Second.jpg", imageinfo: [{ mime: "image/jpeg", thumburl: "https://upload.wikimedia.org/b.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:Second.jpg", extmetadata: {} }] },
      { index: 1, title: "File:Diagram.svg", imageinfo: [{ mime: "image/svg+xml", thumburl: "https://upload.wikimedia.org/a.png", descriptionurl: "https://commons.wikimedia.org/wiki/File:Diagram.svg" }] },
      {
        index: 0,
        title: "File:Lighthouse at dusk.jpg",
        imageinfo: [
          {
            mime: "image/jpeg",
            thumburl: "https://upload.wikimedia.org/thumb/l.jpg",
            thumbwidth: 800,
            thumbheight: 533,
            descriptionurl: "https://commons.wikimedia.org/wiki/File:Lighthouse_at_dusk.jpg",
            extmetadata: {
              Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Ana">Ana P&eacute;rez</a> &amp; friends' },
              LicenseShortName: { value: "CC BY-SA 4.0" },
              LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" },
            },
          },
        ],
      },
    ],
  },
};

describe("web allowlist", () => {
  it("allows only https on the listed hosts", () => {
    expect(allowedHost("https://tile.openstreetmap.org/1/0/0.png")).toBe("tile.openstreetmap.org");
    expect(allowedHost("http://tile.openstreetmap.org/1/0/0.png")).toBeNull();
    expect(allowedHost("https://evil.example/tile.openstreetmap.org")).toBeNull();
    expect(allowedHost("https://tile.openstreetmap.org.evil.example/")).toBeNull();
    expect(allowedHost("https://user:pw@upload.wikimedia.org/x")).toBeNull();
    expect(allowedHost("https://upload.wikimedia.org:8443/x")).toBeNull();
    expect(allowedHost("not a url")).toBeNull();
  });

  it("builds tile URLs only for real tiles", () => {
    expect(tileUrl(3, 7, 0)).toBe("https://tile.openstreetmap.org/3/7/0.png");
    expect(tileUrl(3, 8, 0)).toBeNull();
    expect(tileUrl(20, 0, 0)).toBeNull();
    expect(tileUrl(1.5, 0, 0)).toBeNull();
    expect(tileUrl("1", 0, 0)).toBeNull();
  });

  it("normalizes queries and rounds photo widths", () => {
    expect(normalizeQuery("  Ferry   Building ")).toBe("ferry building");
    expect(normalizeQuery("")).toBeNull();
    expect(normalizeQuery("x".repeat(201))).toBeNull();
    expect([undefined, 300, 800, 900, 5000].map(photoWidth)).toEqual([800, 480, 800, 1280, 1280]);
  });
});

describe("provider answers", () => {
  it("reads Photon and Nominatim, rejecting impossible coordinates", () => {
    expect(readPhoton({ features: [{ geometry: { coordinates: [-122.39, 37.79] }, properties: { name: "Ferry Building", city: "San Francisco", country: "United States" } }] })).toEqual({
      lat: 37.79,
      lng: -122.39,
      label: "Ferry Building, San Francisco, United States",
    });
    expect(readPhoton({ features: [{ geometry: { coordinates: [200, 37] } }] })).toBeNull();
    expect(readPhoton({ features: [] })).toBeNull();
    expect(readNominatim([{ lat: "45.81", lon: "15.98", display_name: "Zagreb, Croatia" }])).toEqual({ lat: 45.81, lng: 15.98, label: "Zagreb, Croatia" });
    expect(readNominatim("nope")).toBeNull();
  });

  it("picks the best-ranked Commons bitmap and reads its credit as plain text", () => {
    const pick = readCommons(commonsBody);
    expect(pick?.thumb).toBe("https://upload.wikimedia.org/thumb/l.jpg");
    expect(pick?.title).toBe("Lighthouse at dusk");
    expect(pick?.author).toBe("Ana Pérez & friends");
    expect(pick?.license).toBe("CC BY-SA 4.0");
    expect(pick?.page).toBe("https://commons.wikimedia.org/wiki/File:Lighthouse_at_dusk.jpg");
  });

  it("accepts thumbnails from thumb.wikimedia.org, where Commons now serves them", () => {
    const body = { query: { pages: [{ index: 0, title: "File:x.jpg", imageinfo: [{ mime: "image/jpeg", thumburl: "https://thumb.wikimedia.org/wikipedia/commons/thumb/x.jpg/960px-x.jpg?utm_source=commons.wikimedia.org", descriptionurl: "https://commons.wikimedia.org/wiki/File:x.jpg" }] }] } };
    expect(readCommons(body)?.thumb).toContain("https://thumb.wikimedia.org/");
  });

  it("refuses a Commons answer whose image lives on another host", () => {
    const body = { query: { pages: [{ index: 0, title: "File:x.jpg", imageinfo: [{ mime: "image/jpeg", thumburl: "https://evil.example/x.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:x.jpg" }] }] } };
    expect(readCommons(body)).toBeNull();
  });

  it("strips tags and decodes entities", () => {
    expect(plainText("<b>A</b>&nbsp;&#169; &#x263A; <script>x</script>")).toBe("A © ☺ x");
    expect(plainText("")).toBeUndefined();
  });
});

describe("web source", () => {
  it("fetches a tile once with Iris's User-Agent, then serves it from the cache", async () => {
    const { web, calls } = source({ "https://tile.openstreetmap.org/": png });
    const a = await web.tile(2, 1, 1);
    const b = await web.tile(2, 1, 1);
    expect(a).toEqual({ ok: true, dataUrl: `data:image/png;base64,${PNG.toString("base64")}` });
    expect(b).toEqual(a);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://tile.openstreetmap.org/2/1/1.png");
    expect((calls[0].init?.headers as Record<string, string>)["user-agent"]).toBe(USER_AGENT);
    expect(calls[0].init?.redirect).toBe("manual");
  });

  it("does nothing when lookups are off", async () => {
    const { web, calls } = source({ "https://": png }, false);
    expect(await web.tile(0, 0, 0)).toMatchObject({ ok: false, code: "off" });
    expect(await web.geocode(["Paris"])).toMatchObject({ ok: false, code: "off" });
    expect(await web.photo("cat", 800)).toMatchObject({ ok: false, code: "off" });
    expect(calls).toHaveLength(0);
  });

  it("rejects wrong content types, redirects and oversized bodies", async () => {
    const { web } = source({
      "https://tile.openstreetmap.org/0/": () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }),
      "https://tile.openstreetmap.org/1/": () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
      "https://tile.openstreetmap.org/2/": () => new Response(new Uint8Array(600 * 1024), { status: 200, headers: { "content-type": "image/png" } }),
    });
    expect(await web.tile(0, 0, 0)).toMatchObject({ ok: false, error: expect.stringContaining("text/html") });
    expect(await web.tile(1, 0, 0)).toMatchObject({ ok: false, error: expect.stringContaining("redirect") });
    expect(await web.tile(2, 0, 0)).toMatchObject({ ok: false, error: expect.stringContaining("more than 512 KB") });
  });

  it("geocodes through Photon, falls back to Nominatim, and caches misses too", async () => {
    let photonUp = true;
    const { web, calls } = source({
      "https://photon.komoot.io/": () =>
        photonUp
          ? json({ features: [{ geometry: { coordinates: [15.98, 45.81] }, properties: { name: "Zagreb", country: "Croatia" } }] }, "application/geo+json")()
          : new Response("down", { status: 503, headers: { "content-type": "text/plain" } }),
      "https://nominatim.openstreetmap.org/": json([]),
    });
    const r = await web.geocode(["Zagreb", " zagreb "]);
    expect(r).toEqual({ ok: true, results: [{ lat: 45.81, lng: 15.98, label: "Zagreb, Croatia" }, { lat: 45.81, lng: 15.98, label: "Zagreb, Croatia" }] });
    expect(calls).toHaveLength(1);
    photonUp = false;
    const miss = await web.geocode(["Nowhere at all"]);
    expect(miss).toEqual({ ok: true, results: [null] });
    expect(calls.map((c) => new URL(c.url).hostname)).toEqual(["photon.komoot.io", "photon.komoot.io", "nominatim.openstreetmap.org"]);
    await web.geocode(["Nowhere at all"]);
    expect(calls).toHaveLength(3);
  });

  it("caps how many places one call may name", async () => {
    const { web } = source({});
    expect(await web.geocode(Array.from({ length: 26 }, (_, k) => `p${k}`))).toMatchObject({ ok: false, code: "invalid" });
  });

  it("finds a Commons photo, fetches its thumbnail from upload.wikimedia.org and caches both", async () => {
    const { web, calls } = source({
      "https://commons.wikimedia.org/w/api.php": json(commonsBody),
      "https://upload.wikimedia.org/": () => new Response(PNG, { status: 200, headers: { "content-type": "image/jpeg" } }),
    });
    const r = await web.photo("Lighthouse at dusk", 800);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.photo.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(r.photo).toMatchObject({ title: "Lighthouse at dusk", author: "Ana Pérez & friends", license: "CC BY-SA 4.0" });
    const again = await web.photo("lighthouse  at dusk", 760);
    expect(again).toEqual(r);
    expect(calls.map((c) => new URL(c.url).hostname)).toEqual(["commons.wikimedia.org", "upload.wikimedia.org"]);
    expect(new URL(calls[0].url).searchParams.get("gsrsearch")).toBe("lighthouse at dusk filetype:bitmap");
  });

  it("says so when Commons has nothing, and refuses an image that is not a bitmap", async () => {
    const { web } = source({
      "https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&generator=search&gsrnamespace=6&gsrsearch=none": json({ batchcomplete: true }),
      "https://commons.wikimedia.org/": json(commonsBody),
      "https://upload.wikimedia.org/": () => new Response("<svg/>", { status: 200, headers: { "content-type": "image/svg+xml" } }),
    });
    expect(await web.photo("none", 800)).toMatchObject({ ok: false, code: "not_found" });
    expect(await web.photo("lighthouse", 800)).toMatchObject({ ok: false, error: expect.stringContaining("image/svg+xml") });
  });

  it("bounds geocode total time with an overall deadline and returns partial results without caching aborted misses", async () => {
    const db = new Database(":memory:");
    for (const s of WEB_MIGRATIONS) db.exec(s);
    let abortedFetches = 0;
    const called: string[] = [];
    const slowFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      called.push(u);
      if (u.includes("q=zagreb")) {
        return json({ features: [{ geometry: { coordinates: [15.98, 45.81] }, properties: { name: "Zagreb", country: "Croatia" } }] }, "application/geo+json")();
      }
      // Hang until aborted by the overall geocode deadline.
      return await new Promise<Response>((_, reject) => {
        const onAbort = () => {
          abortedFetches++;
          reject(new DOMException("aborted", "AbortError"));
        };
        if (init?.signal?.aborted) return onAbort();
        init?.signal?.addEventListener("abort", onAbort, { once: true });
      });
    }) as typeof fetch;

    // Deadline > Photon's 250 ms gap so SlowOne enters fetch and gets aborted in flight,
    // while SlowTwo and SlowThree are never fetched at all.
    const web = createWebSource({ db, enabled: () => true, fetch: slowFetch, requestTimeoutMs: 5_000, geocodeDeadlineMs: 400 });
    const started = Date.now();
    const res = await web.geocode(["Zagreb", "SlowOne", "SlowTwo", "SlowThree"]);
    const elapsed = Date.now() - started;

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.results[0]).toEqual({ lat: 45.81, lng: 15.98, label: "Zagreb, Croatia" });
    expect(res.results.slice(1)).toEqual([null, null, null]);
    expect(elapsed).toBeLessThan(1_500);
    expect(abortedFetches).toBeGreaterThanOrEqual(1);
    // Later places after the deadline were never fetched.
    expect(called.some((u) => u.includes("slowthree"))).toBe(false);
    // Aborted misses must not be stored in SQLite web_cache.
    const cachedSlow = db.prepare("SELECT key FROM web_cache WHERE key LIKE 'geo:slow%'").all();
    expect(cachedSlow).toEqual([]);
  });

  it("aborts during the per-host rate-limit gap when the geocode deadline expires before the next request", async () => {
    const db = new Database(":memory:");
    for (const s of WEB_MIGRATIONS) db.exec(s);
    const called: string[] = [];
    const fastFetch = (async (url: string | URL | Request) => {
      called.push(String(url));
      return json({ features: [{ geometry: { coordinates: [15.98, 45.81] }, properties: { name: "Zagreb", country: "Croatia" } }] }, "application/geo+json")();
    }) as typeof fetch;
    // Photon gap is 250 ms; a 100 ms deadline expires during the gap before "Split" ever fetches.
    const web = createWebSource({ db, enabled: () => true, fetch: fastFetch, geocodeDeadlineMs: 100 });
    const res = await web.geocode(["Zagreb", "Split"]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.results[0]).toEqual({ lat: 45.81, lng: 15.98, label: "Zagreb, Croatia" });
    expect(res.results[1]).toBeNull();
    expect(called.some((u) => u.includes("split"))).toBe(false);
  });

  it("propagates caller AbortSignal to geocode immediately", async () => {
    const db = new Database(":memory:");
    for (const s of WEB_MIGRATIONS) db.exec(s);
    const abort = new AbortController();
    const hangingFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      return await new Promise<Response>((_, reject) => {
        const onAbort = () => reject(new DOMException("aborted", "AbortError"));
        if (init?.signal?.aborted) return onAbort();
        init?.signal?.addEventListener("abort", onAbort, { once: true });
      });
    }) as typeof fetch;
    const web = createWebSource({ db, enabled: () => true, fetch: hangingFetch, requestTimeoutMs: 10_000, geocodeDeadlineMs: 20_000 });
    setTimeout(() => abort.abort(), 40);
    const started = Date.now();
    const res = await web.geocode(["NeverAnswers"], abort.signal);
    expect(res).toMatchObject({ ok: false, code: "failed" });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("decouples concurrent geocode callers so one aborting does not poison or block the other", async () => {
    const db = new Database(":memory:");
    for (const s of WEB_MIGRATIONS) db.exec(s);
    const resolvers = new Map<string, { resolve: (res: Response) => void; aborted: boolean }>();
    let fetchCount = 0;
    const controlledFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      fetchCount++;
      const q = new URL(String(url)).searchParams.get("q") ?? "";
      return await new Promise<Response>((resolve, reject) => {
        const entry = { resolve, aborted: false };
        resolvers.set(q, entry);
        init?.signal?.addEventListener(
          "abort",
          () => {
            entry.aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          },
          { once: true },
        );
      });
    }) as typeof fetch;

    const web = createWebSource({ db, enabled: () => true, fetch: controlledFetch, requestTimeoutMs: 10_000, geocodeDeadlineMs: 20_000 });

    // Direction A: Caller 1 starts "Paris", Caller 2 joins; Caller 1 aborts -> Caller 2 still succeeds with 1 upstream fetch.
    const a1 = new AbortController();
    const a2 = new AbortController();
    const p1 = web.geocode(["Paris"], a1.signal);
    const p2 = web.geocode(["Paris"], a2.signal);
    await new Promise((r) => setTimeout(r, 15));
    expect(fetchCount).toBe(1);
    a1.abort();
    expect(await p1).toMatchObject({ ok: false, code: "failed" });
    expect(resolvers.get("paris")?.aborted).toBe(false);
    resolvers.get("paris")!.resolve(
      json({ features: [{ geometry: { coordinates: [2.35, 48.85] }, properties: { name: "Paris", country: "France" } }] }, "application/geo+json")(),
    );
    expect(await p2).toEqual({ ok: true, results: [{ lat: 48.85, lng: 2.35, label: "Paris, France" }] });

    // Wait past Photon's 250 ms gap so London enters fetch cleanly.
    await new Promise((r) => setTimeout(r, 270));

    // Direction B: Caller 1 starts "London", Caller 2 joins and aborts -> Caller 2 returns promptly without blocking on Caller 1.
    const b1 = new AbortController();
    const b2 = new AbortController();
    const q1 = web.geocode(["London"], b1.signal);
    const q2 = web.geocode(["London"], b2.signal);
    await new Promise((r) => setTimeout(r, 15));
    const abortAt = Date.now();
    b2.abort();
    expect(await q2).toMatchObject({ ok: false, code: "failed" });
    expect(Date.now() - abortAt).toBeLessThan(200);
    expect(resolvers.get("london")?.aborted).toBe(false);
    resolvers.get("london")!.resolve(
      json({ features: [{ geometry: { coordinates: [-0.12, 51.5] }, properties: { name: "London", country: "United Kingdom" } }] }, "application/geo+json")(),
    );
    expect(await q1).toEqual({ ok: true, results: [{ lat: 51.5, lng: -0.12, label: "London, United Kingdom" }] });

    // Direction C: All waiters abort -> underlying fetch aborts immediately.
    await new Promise((r) => setTimeout(r, 270));
    const c1 = new AbortController();
    const c2 = new AbortController();
    const r1 = web.geocode(["Berlin"], c1.signal);
    const r2 = web.geocode(["Berlin"], c2.signal);
    await new Promise((r) => setTimeout(r, 15));
    c1.abort();
    expect(resolvers.get("berlin")?.aborted).toBe(false);
    c2.abort();
    expect(await r1).toMatchObject({ ok: false, code: "failed" });
    expect(await r2).toMatchObject({ ok: false, code: "failed" });
    expect(resolvers.get("berlin")?.aborted).toBe(true);
  });

  it("does not burn hourly quota or reset Gate.last when aborted during the gap sleep", async () => {
    const gate = new Gate({ concurrent: 1, gapMs: 120, perHour: 2 }, () => Date.now());
    const t0 = Date.now();
    await gate.run(async () => "first");

    // Start a second caller that aborts 30 ms into the 120 ms gap.
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 30);
    await expect(gate.run(async () => "aborted", abort.signal)).rejects.toThrow("timed out");

    // Third caller should still have its quota slot (perHour: 2) and finish near t0 + 120 ms,
    // not pushed out by another 120 ms from the aborted caller's exit time.
    const res = await gate.run(async () => "second");
    const elapsed = Date.now() - t0;
    expect(res).toBe("second");
    expect(elapsed).toBeLessThan(210);
  });

  it("evicts an aborted sole waiter from geoInflight synchronously so an immediate retry starts a fresh fetch", async () => {
    const db = new Database(":memory:");
    for (const s of WEB_MIGRATIONS) db.exec(s);
    let calls = 0;
    const splitFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls++;
      if (calls === 1) {
        return await new Promise<Response>((_, reject) => {
          const onAbort = () => reject(new DOMException("aborted", "AbortError"));
          if (init?.signal?.aborted) return onAbort();
          init?.signal?.addEventListener("abort", onAbort, { once: true });
        });
      }
      return json(
        { features: [{ geometry: { coordinates: [16.44, 43.51] }, properties: { name: "Split", country: "Croatia" } }] },
        "application/geo+json",
      )();
    }) as typeof fetch;

    const web = createWebSource({ db, enabled: () => true, fetch: splitFetch, requestTimeoutMs: 10_000, geocodeDeadlineMs: 20_000 });
    const c1 = new AbortController();
    const first = web.geocode(["Split"], c1.signal);
    await new Promise((r) => setTimeout(r, 15));
    expect(calls).toBe(1);

    // Abort sole waiter and immediately start a new geocode in the same tick.
    c1.abort();
    const second = web.geocode(["Split"]);

    expect(await first).toMatchObject({ ok: false, code: "failed" });
    expect(await second).toEqual({ ok: true, results: [{ lat: 43.51, lng: 16.44, label: "Split, Croatia" }] });
    expect(calls).toBe(2);
  });

  it("removes an aborted queued waiter from Gate without leaking queued count or slots", async () => {
    const gate = new Gate({ concurrent: 1, gapMs: 0, perHour: 10 }, Date.now);
    let releaseFirst!: () => void;
    const first = gate.run(() => new Promise<string>((r) => (releaseFirst = () => r("first"))));
    const abortSecond = new AbortController();
    const second = gate.run(async () => "second", abortSecond.signal);
    const third = gate.run(async () => "third");
    expect(gate.load).toEqual({ running: 1, queued: 2 });

    abortSecond.abort();
    await expect(second).rejects.toThrow("timed out");
    expect(gate.load).toEqual({ running: 1, queued: 1 });

    releaseFirst();
    expect(await first).toBe("first");
    expect(await third).toBe("third");
    expect(gate.load).toEqual({ running: 0, queued: 0 });
  });
});
