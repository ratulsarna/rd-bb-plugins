// Modified for Ratul's Iris fork. See NOTICE.
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { rendererPage } from "./renderer.mjs";

const runs = Number(process.argv[2] ?? 5);
const scenarios = process.argv.slice(3).length ? process.argv.slice(3) : ["stream", "many", "idle", "typing"];
const browser = await chromium.launch();
const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
async function once(s) {
  const { page, render, check } = await rendererPage(browser);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  if (process.env.PROFILE) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  }
  const q = s === "idle" || s === "typing" ? "many&n=40" : s;
  await render(q);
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
  await check();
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
  };
}
try {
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
} finally {
  await browser.close();
}
