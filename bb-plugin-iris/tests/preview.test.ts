import { describe, expect, it, vi } from "vitest";
import { PREVIEW_ALLOW, PREVIEW_SANDBOX, allowsFraming, isBbItself, isLoopback, loopbackTarget, pathOf, placeFor, previewProblems, previewScale, readAddress, startAt, viewedLocally, withPath } from "../core/preview";
import { createPreview } from "../server/preview";
import { fakeBb } from "./server-fake";

const HOME = { page: "http://127.0.0.1:4100/threads/1", server: "http://127.0.0.1:4100/api/v1/plugins/iris/http/c/apps.js" };
const AWAY = { page: "https://bb.example.net/threads/1", server: "https://bb.example.net/api/x.js" };

describe("which addresses may be framed", () => {
  it.each([
    ["http://localhost:3000", "http://localhost:3000/"],
    ["localhost:5173/settings", "http://localhost:5173/settings"],
    ["3000", "http://localhost:3000/"],
    [":8080/a", "http://localhost:8080/a"],
    [3000, "http://localhost:3000/"],
    ["http://0.0.0.0:3000", "http://localhost:3000/"],
    ["http://[::1]:3000/", "http://[::1]:3000/"],
    ["https://app.example.com/x?y=1", "https://app.example.com/x?y=1"],
  ])("takes %s", (raw, href) => {
    const a = readAddress(raw);
    expect(a.ok && a.url.href).toBe(href);
  });

  it.each(["javascript:alert(1)", "JAVASCRIPT:alert(1)", "java\nscript:alert(1)", "data:text/html,hi", "blob:http://localhost/1", "file:///etc/passwd", "about:blank", "//example.com", "http:example.com", "http://example.com", "http://192.168.1.5:3000", "http://169.254.169.254/latest", "http://user:pw@localhost:3000", "http://localhost:3000@evil.example", "https://user@example.com", "http://localhost\\@evil.example", "http://loc\u200balhost:3000", "http://localhost.evil.example:3000", "ftp://localhost", "", "x".repeat(3000)])("refuses %j", (raw) => {
    expect(readAddress(raw).ok).toBe(false);
  });

  it("reads every spelling of this machine as this machine, and nothing else", () => {
    for (const h of ["localhost", "LOCALHOST", "a.localhost", "127.0.0.1", "127.9.9.9", "[::1]", "localhost."]) expect(isLoopback(h), h).toBe(true);
    for (const u of ["http://127.1:3000", "http://2130706433:3000", "http://0x7f.1:3000", "http://[::ffff:127.0.0.1]:3000"]) expect(readAddress(u), u).toMatchObject({ ok: true, loopback: true });
    for (const h of ["localhost.example.com", "127.0.0.1.example.com", "128.0.0.1", "notlocalhost", "10.0.0.1"]) expect(isLoopback(h), h).toBe(false);
  });
});

describe("where bb is", () => {
  it("frames localhost only when both the page and its server are local", () => {
    expect(placeFor({ url: "http://localhost:3000" }, HOME)).toMatchObject({ ok: true, remote: false });
    expect(viewedLocally(AWAY)).toBe(false);
    // An app shell can be served from a local name while its server is elsewhere.
    expect(viewedLocally({ page: "http://localhost/", server: "https://bb.example.net/x.js" })).toBe(false);
    expect(viewedLocally({ page: "app://bundle/index.html", server: "http://127.0.0.1:4100/x.js" })).toBe(true);
    expect(viewedLocally({ page: "app://bundle/index.html", server: null })).toBe(false);
    expect(viewedLocally({ page: "http://192.168.1.5:4100/" })).toBe(false);
  });

  it("asks for a shared address elsewhere, and uses it when there is one", () => {
    expect(placeFor({ url: "http://localhost:3000" }, AWAY)).toMatchObject({ ok: false, why: "away", message: expect.stringMatching(/another device.*remoteUrl/) });
    const p = placeFor({ url: "http://localhost:3000", remoteUrl: "https://app.example.org" }, AWAY);
    expect(p).toMatchObject({ ok: true, remote: true });
    expect(p.ok && p.url.host).toBe("app.example.org");
    expect(placeFor({ url: "http://localhost:3000", remoteUrl: "https://app.example.org" }, HOME)).toMatchObject({ ok: true, remote: false });
  });

  it("treats a thread on another machine like another device", () => {
    expect(placeFor({ url: "http://localhost:3000" }, { ...HOME, threadHere: false })).toMatchObject({ ok: false, why: "away", message: expect.stringMatching(/machine this thread works on/) });
    expect(placeFor({ url: "http://localhost:3000" }, { ...HOME, threadHere: null })).toMatchObject({ ok: true });
  });

  it("never mixes http into an https page", () => {
    expect(placeFor({ url: "http://localhost:3000" }, { page: "https://localhost:4100/" })).toMatchObject({ ok: false, why: "insecure" });
    expect(placeFor({ url: "https://localhost:3000" }, { page: "https://localhost:4100/" })).toMatchObject({ ok: true });
  });

  it.each(["http://127.0.0.1:4100", "http://localhost:4100", "http://localhost:4100/api/v1/threads", "https://localhost:4100", "http://[::1]:4100", "http://127.0.0.2:4100", "http://x.localhost:4100", "4100"])("never frames bb itself: %s", (url) => {
    expect(placeFor({ url }, HOME)).toMatchObject({ ok: false, why: "own" });
  });

  it("knows bb behind a shared address and on a default port", () => {
    expect(placeFor({ remoteUrl: "https://bb.example.net/files/x.html" }, AWAY)).toMatchObject({ ok: false, why: "own" });
    expect(isBbItself(new URL("http://localhost"), { page: "http://127.0.0.1:80/" })).toBe(true);
    // The page and the server can differ; both are bb.
    expect(placeFor({ url: "http://localhost:4100" }, { page: "app://x/", server: HOME.server })).toMatchObject({ ok: false, why: "own" });
  });

  it("tells the agent about its own mistakes only", () => {
    expect(previewProblems({ url: "http://localhost:3000" })).toEqual([]);
    expect(previewProblems({})[0]).toMatch(/needs url/);
    expect(previewProblems({ url: "http://example.com" })[0]).toMatch(/https unless/);
    expect(previewProblems({ url: "http://localhost:3000", remoteUrl: "http://localhost:3000" })[0]).toMatch(/other devices can reach/);
  });
});

describe("the path field", () => {
  const base = new URL("http://localhost:3000/start");
  it.each([
    ["/a?b=1#c", "/a?b=1#c"],
    ["a", "/a"],
    ["//evil.example/x", "/evil.example/x"],
    ["/\\evil.example", "/evil.example"],
    ["\\\\evil.example", "/evil.example"],
    ["@evil.example", "/@evil.example"],
    ["javascript:alert(1)", "/javascript:alert(1)"],
    ["../../x", "/x"],
    ["http://localhost:3000/b", "/b"],
    ["https://evil.example/b", "/start"],
    ["http://localhost:3001/b", "/start"],
    ["", "/"],
  ])("keeps %j on the same server", (path, want) => {
    const u = withPath(base, path);
    expect(u.origin).toBe("http://localhost:3000");
    expect(pathOf(u)).toBe(want);
  });

  it("starts at path, or at the address as written", () => {
    expect(startAt(base, "/x").href).toBe("http://localhost:3000/x");
    expect(startAt(base, undefined).href).toBe("http://localhost:3000/start");
  });
});

describe("the frame's rights", () => {
  it("allows scripts, forms and the page's own origin, and nothing more", () => {
    expect(PREVIEW_SANDBOX.split(" ").sort()).toEqual(["allow-forms", "allow-same-origin", "allow-scripts"]);
    expect(PREVIEW_ALLOW.split("; ").every((p) => p.endsWith("'none'"))).toBe(true);
  });

  it("reads framing headers as a browser does", () => {
    const h = (o: Record<string, string>) => new Headers(o);
    const bb = ["http://127.0.0.1:4100"];
    expect(allowsFraming(h({}), bb)).toBe(true);
    expect(allowsFraming(h({ "x-frame-options": "DENY" }), bb)).toBe(false);
    expect(allowsFraming(h({ "x-frame-options": "sameorigin" }), bb)).toBe(false);
    expect(allowsFraming(h({ "content-security-policy": "default-src 'self'; frame-ancestors 'none'" }), bb)).toBe(false);
    expect(allowsFraming(h({ "content-security-policy": "frame-ancestors 'self' http://localhost:*" }), bb)).toBe(false);
    expect(allowsFraming(h({ "content-security-policy": "frame-ancestors http://127.0.0.1:4100", "x-frame-options": "DENY" }), bb)).toBe(true);
    expect(allowsFraming(h({ "content-security-policy": "frame-ancestors 127.0.0.1:*" }), bb)).toBe(true);
    expect(allowsFraming(h({ "content-security-policy": "frame-ancestors *" }), bb)).toBe(true);
    expect(allowsFraming(h({ "content-security-policy": "frame-ancestors *, frame-ancestors 'none'" }), bb)).toBe(false);
  });

  it("scales to the width and the height, never up", () => {
    expect(previewScale("desktop", 640, 2000)).toBe(0.5);
    expect(previewScale("phone", 2000, 422)).toBe(0.5);
    expect(previewScale("phone", 2000, 2000)).toBe(1);
  });
});

describe("the server's look", () => {
  const setup = (answer: (url: string) => Response | Promise<Response>, hostId = "host_local") => {
    const { bb } = fakeBb();
    Object.assign(bb.server, { loopbackBaseUrl: "http://127.0.0.1:4100", experimental_appUrl: "https://bb.example.net" });
    const fetched: string[] = [];
    const fetch = vi.fn(async (url: unknown) => (fetched.push(String(url)), answer(String(url))));
    const files = { threadRoots: async () => ({ workspace: { path: "/w", hostId }, storage: null, environmentId: "e", projectId: "p" }) };
    const preview = createPreview({ bb, files, fetch: fetch as unknown as typeof globalThis.fetch });
    return { fetched, look: (url: string, load = true) => preview.look({ threadId: "t", url, page: "http://127.0.0.1:4100", load }) };
  };
  const refusedBy = (code: string) => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code } }));

  it("asks nothing until the person loads the page", async () => {
    const s = setup(() => new Response("ok"));
    expect(await s.look("http://localhost:3000", false)).toEqual({ sameMachine: true, own: false, answers: null, frames: null });
    expect(s.fetched).toEqual([]);
  });

  it("says whether the page answers and allows framing, and nothing else", async () => {
    expect(await setup(() => new Response("secret body", { status: 500 })).look("http://localhost:3000")).toEqual({ sameMachine: true, own: false, answers: true, frames: true });
    expect(await setup(() => new Response("", { headers: { "x-frame-options": "DENY" } })).look("http://localhost:3000")).toMatchObject({ answers: true, frames: false });
    expect(await setup(() => refusedBy("ECONNREFUSED")).look("http://localhost:3000")).toMatchObject({ answers: false });
    expect(await setup(() => refusedBy("DEPTH_ZERO_SELF_SIGNED_CERT")).look("https://localhost:3000")).toMatchObject({ answers: null, frames: null });
  });

  it.each(["https://example.com", "http://169.254.169.254/latest", "http://10.0.0.1", "http://x.localhost:3000", "http://localhost.example.com", "file:///etc/hosts", "http://127.0.0.1:4100/api", "http://localhost:4100", "https://bb.example.net/x"])("never asks %s", async (url) => {
    const s = setup(() => new Response("ok"));
    expect(await s.look(url)).toMatchObject({ answers: null, frames: null });
    expect(s.fetched).toEqual([]);
  });

  it("knows bb's own addresses", async () => {
    const s = setup(() => new Response("ok"));
    for (const url of ["http://localhost:4100", "https://bb.example.net/x"]) expect((await s.look(url, false)).own).toBe(true);
  });

  it("does not ask when the thread works on another machine", async () => {
    const s = setup(() => new Response("ok"), "host_other");
    expect(await s.look("http://localhost:3000")).toEqual({ sameMachine: false, own: false, answers: null, frames: null });
    expect(s.fetched).toEqual([]);
  });

  it("follows a redirect on this machine only, and never to bb", async () => {
    const to = (location: string) => (url: string) => (url.endsWith("/done") ? new Response("ok") : new Response(null, { status: 302, headers: { location } }));
    const local = setup(to("/done"));
    expect(await local.look("http://localhost:3000/")).toMatchObject({ answers: true, frames: true });
    expect(local.fetched).toEqual(["http://localhost:3000/", "http://localhost:3000/done"]);
    const out = setup(to("https://example.com/"));
    expect(await out.look("http://localhost:3000/")).toMatchObject({ answers: true, frames: null });
    expect(out.fetched).toHaveLength(1);
    const own = setup(to("http://127.0.0.1:4100/api"));
    expect(await own.look("http://localhost:3000/")).toMatchObject({ frames: false });
    expect(own.fetched).toHaveLength(1);
    const loop = setup(() => new Response(null, { status: 302, headers: { location: "/again" } }));
    expect(await loop.look("http://localhost:3000/")).toMatchObject({ answers: true, frames: null });
    expect(loop.fetched.length).toBeLessThanOrEqual(21);
    // As far as the frame itself would go: bb at the end of a longer chain is still seen.
    const long = setup((url) => new Response(null, { status: 302, headers: { location: url.endsWith("/7") ? "http://127.0.0.1:4100/" : `/${Number(/\/(\d*)$/.exec(url)?.[1] || 0) + 1}` } }));
    expect(await long.look("http://localhost:3000/")).toMatchObject({ frames: false });
  });

  it("accepts only fixed names for this machine", () => {
    expect(loopbackTarget("http://localhost:3000")?.host).toBe("localhost:3000");
    expect(loopbackTarget("http://127.1:3000")?.host).toBe("127.0.0.1:3000");
    expect(loopbackTarget("http://a.localhost:3000")).toBeNull();
  });
});
