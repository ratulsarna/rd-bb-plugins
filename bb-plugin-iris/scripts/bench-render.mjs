// Builds bench/render.tsx next to the built site and measures it in headless Chromium.
// Usage: PW=<path to playwright> node scripts/bench-render.mjs [runs] [scenario ...]
// Prints one JSON line per scenario: medians of CDP task, script, layout and style time,
// React Profiler render time and commits, and wall time until the scenario finished.
import { build } from "esbuild";
import { createServer } from "node:http";
import { readFile, writeFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const site = join(root, "site-dist");
const runs = Number(process.argv[2] ?? 5);
const scenarios = process.argv.slice(3).length ? process.argv.slice(3) : ["stream", "many", "idle", "typing"];
const pw = createRequire(import.meta.url)(process.env.PW ?? "playwright");

await build({
  absWorkingDir: root,
  entryPoints: { "bench-render": "bench/render.tsx" },
  outdir: site,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  minify: !process.env.PROFILE,
  jsx: "automatic",
  loader: { ".css": "text", ".json": "json" },
  alias: { "@get-bb/plugin-sdk/app": "./bench/sdk.ts", sonner: "./site/sonner-shim.ts", zod: "./site/zod-shim.ts", "react-dom/client": "react-dom/profiling" },
  define: { __BB_PLUGIN_ID__: '"iris"', __IRIS_VERSION__: '"bench"', "process.env.NODE_ENV": '"production"' },
  chunkNames: "js/bench-[name]-[hash]",
  logLevel: "warning",
});
const css = (await readdir(site)).filter((f) => /^(bb|iris)-.*\.css$/.test(f));
await writeFile(join(site, "bench.html"), `<!doctype html><html class="dark"><head><meta charset="utf-8">${css.map((f) => `<link rel="stylesheet" href="${f}">`).join("")}<style id="bb-app-theme"></style></head><body><div id="root" data-iris-root></div><script type="module" src="bench-render.js"></script></body></html>`);

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  try {
    const body = await readFile(join(site, path === "/" ? "index.html" : path));
    res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const port = server.address().port;

const browser = await pw.chromium.launch();
const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
async function once(s) {
  const page = await (await browser.newContext({ viewport: { width: 900, height: 900 } })).newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  if (process.env.PROFILE) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  }
  const q = s === "idle" || s === "typing" ? "many&n=40" : s;
  await page.goto(`http://127.0.0.1:${port}/bench.html?s=${q}`);
  await page.waitForFunction(() => window.__bench?.done && window.__bench.wallMs > 0, null, { timeout: 120_000 });
  const metric = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  let m = await metric();
  let base = { TaskDuration: 0, ScriptDuration: 0, LayoutDuration: 0, RecalcStyleDuration: 0 };
  let subscribers;
  if (s === "typing") {
    await page.waitForTimeout(1000);
    await page.evaluate(() => Object.assign(window.__bench, { commits: 0, renderMs: 0 }));
    base = await metric();
    subscribers = await page.evaluate(async () => {
      let count;
      for (let i = 0; i < 60; i++) {
        count = window.changeDraft();
        await new Promise(requestAnimationFrame);
      }
      return count;
    });
    m = await metric();
  }
  if (s === "interact") {
    // 60 slider steps, each a state change that redraws the card.
    await page.waitForSelector("input[type=range]");
    await page.focus("input[type=range]");
    await page.evaluate(() => Object.assign(window.__bench, { commits: 0, renderMs: 0 }));
    base = await metric();
    for (let k = 0; k < 60; k++) {
      await page.keyboard.press("ArrowRight");
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    }
    m = await metric();
  }
  if (s === "hover") {
    // The pointer sweeps across a 200-bar chart, one frame per step.
    await page.waitForSelector("svg rect");
    const box = await page.evaluate(() => {
      const r = [...document.querySelectorAll("svg")].map((e) => e.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0];
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    await page.evaluate(() => Object.assign(window.__bench, { commits: 0, renderMs: 0 }));
    base = await metric();
    for (let k = 0; k < 120; k++) {
      await page.mouse.move(box.x + 20 + ((box.width - 40) * k) / 119, box.y + box.height / 2);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    }
    m = await metric();
  }
  if (s === "idle") {
    // Idle cost: 5 s with 40 cards mounted and nothing happening.
    await page.waitForTimeout(1000);
    base = await metric();
    await page.waitForTimeout(5000);
    m = await metric();
  }
  if (process.env.PROFILE) {
    const { profile } = await cdp.send("Profiler.stop");
    await writeFile(process.env.PROFILE + "-" + s + ".cpuprofile", JSON.stringify(profile));
  }
  const b = await page.evaluate(() => window.__bench);
  const errors = await page.evaluate(() => document.querySelectorAll(".iris-error").length);
  await page.close();
  return {
    ...(subscribers === undefined ? {} : { subscribers }),
    task: (m.TaskDuration - base.TaskDuration) * 1000,
    script: (m.ScriptDuration - base.ScriptDuration) * 1000,
    layout: (m.LayoutDuration - base.LayoutDuration) * 1000,
    style: (m.RecalcStyleDuration - base.RecalcStyleDuration) * 1000,
    react: b.renderMs,
    commits: b.commits,
    wall: b.wallMs,
    heapMB: m.JSHeapUsedSize / 1e6,
    errors,
  };
}
for (const s of scenarios) {
  const all = [];
  for (let r = 0; r < runs; r++) all.push(await once(s));
  const out = { scenario: s, n: runs };
  for (const k of Object.keys(all[0])) {
    const xs = all.map((a) => a[k]);
    out[k] = { median: +median(xs).toFixed(1), min: +Math.min(...xs).toFixed(1), max: +Math.max(...xs).toFixed(1) };
  }
  console.log(JSON.stringify(out));
}
await browser.close();
server.close();
