import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { rendererPage } from "./renderer.mjs";

const timer = {
  kind: "html",
  source: `<section style="position:fixed;inset:0"><button onclick="iris.send('Confirm 12 seats')">Choose</button>
    <button onclick="iris.insert('12 seats')">Insert</button><output>0</output></section><script>
    const counter = document.querySelector("output");
    const handle = setInterval(() => {}, 100);
    if (handle <= 0) throw new Error("Expected a native interval ID");
    clearTimeout(handle);
    iris.every(25, () => counter.textContent++);
  </script>`,
};
const counter = {
  kind: "react",
  source: `import { useState } from "react";
    export default function Counter() {
      const [n, set] = useState(0);
      return <button onClick={() => set(n + 1)}>Votes {n}</button>;
    }`,
};

async function apps(browser, width) {
  const viewport = { kind: "html", source: '<style>body{min-height:100vh}</style><main>Viewport-sized app</main>' };
  const examples = [timer, viewport, ...Array(10).fill(timer), counter];
  const { page, render, check } = await rendererPage(browser, { width, examples });
  await render();
  const first = page.locator("[data-iris-root]").first();
  const last = page.locator("[data-iris-root]").last();
  const ticks = first.frameLocator("iframe").locator("output");
  await ticks.filter({ hasText: /[1-9]/ }).waitFor();
  const initial = await ticks.textContent();
  await page.evaluate(() => scrollTo(0, 175));
  await ticks.filter({ hasNotText: new RegExp(`^${initial}$`) }).waitFor();
  assert.equal(await last.locator("iframe").count(), 0);
  assert.ok(await page.locator("iframe").count() < examples.length);
  await first.evaluate((el) => {
    const draft = document.createElement("input");
    draft.placeholder = "Unsent draft";
    el.before(draft);
    el.after(draft.cloneNode());
  });
  await first.getByRole("button", { name: "Open app full screen" }).click();
  await first.frameLocator("iframe").getByText("Insert").focus();
  await page.keyboard.press("Tab");
  assert.equal(await page.locator('input[placeholder="Unsent draft"]:focus').count(), 0);
  await first.getByRole("button", { name: "Exit full screen" }).focus();
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.locator('input[placeholder="Unsent draft"]:focus').count(), 0);
  await first.frameLocator("iframe").getByText("Choose").click();
  await first.getByText("Confirm 12 seats").waitFor();
  await first.getByRole("button", { name: "Don't send" }).click();
  await first.getByRole("button", { name: "Exit full screen" }).click();
  await first.getByRole("button", { name: "Open app full screen" }).click();
  await first.frameLocator("iframe").getByText("Insert").click();
  await first.getByRole("button", { name: "Open app full screen" }).waitFor();
  assert.equal(await page.evaluate(() => window.composer.text), "12 seats");
  await page.getByPlaceholder("Unsent draft").last().focus();
  assert.equal(await page.locator('input[placeholder="Unsent draft"]:focus').count(), 1);
  const second = page.locator("[data-iris-root]").nth(1);
  const height = async () => (await second.locator("iframe").boundingBox()).height;
  const inline = await height();
  await second.getByRole("button", { name: "Open app full screen" }).click();
  assert.ok(await height() > inline);
  await second.getByRole("button", { name: "Exit full screen" }).click();
  await second.getByRole("button", { name: "Open app full screen" }).waitFor();
  assert.equal(await height(), inline);
  await last.scrollIntoViewIfNeeded();
  const votes = last.frameLocator("iframe").getByRole("button");
  await votes.click();
  await votes.filter({ hasText: "Votes 1" }).waitFor();
  const stopped = await ticks.textContent();
  const y = await page.evaluate(() => scrollY);
  await last.getByRole("button", { name: "Open app full screen" }).click();
  const expanded = await last.locator("iframe").boundingBox();
  assert.equal(expanded.width, width);
  assert.ok(expanded.height > 800);
  await votes.click();
  await page.keyboard.press("Escape");
  await last.getByRole("button", { name: "Open app full screen" }).waitFor();
  assert.equal(await votes.textContent(), "Votes 2");
  assert.equal(await page.evaluate(() => scrollY), y);
  assert.equal(await ticks.textContent(), stopped);
  await first.scrollIntoViewIfNeeded();
  await ticks.filter({ hasNotText: new RegExp(`^${stopped}$`) }).waitFor();
  assert.equal(await height(), inline);
  await check();
  await page.close();
  console.log(`Passed at ${width}px: deferred apps, pause/resume, send confirmation, full screen and preserved state`);
}

async function scrollPastApps(browser) {
  const examples = Array(18).fill({ kind: "html", source: '<main style="height:160px">Ready</main>' });
  const { page, render, check } = await rendererPage(browser, { examples });
  await page.addInitScript(() => {
    if (window === window.top) addEventListener("DOMContentLoaded", () => {
      Object.assign(document.getElementById("root").style, { height: "320px", overflowY: "auto" });
    });
  });
  await render();
  const cards = page.locator("[data-iris-root]");
  const near = cards.nth(2);
  await near.frameLocator("iframe").getByText("Ready").waitFor({ state: "attached" });
  assert.ok((await near.boundingBox()).y > 320);
  const middle = cards.nth(9);
  await middle.evaluate(async (el) => {
    el.scrollIntoView();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const root = document.getElementById("root");
    root.scrollTop = root.scrollHeight;
  });
  await cards.last().frameLocator("iframe").getByText("Ready").waitFor();
  assert.equal(await middle.locator("iframe").count(), 0);
  await middle.scrollIntoViewIfNeeded();
  await middle.frameLocator("iframe").getByText("Ready").waitFor();
  await check();
  await page.close();
  console.log("Passed: early loading in a nested timeline, rapid scroll and stopping on an app");
}

async function switchDesigns(browser) {
  const source = `<Variants label="Layout">
    <Variant label="List" html='<main style="height:460px">List view</main>' />
    <Variant label="Grid" html='<main style="height:460px">Grid view</main>' />
  </Variants>`;
  const { page, render, check } = await rendererPage(browser, { examples: [{ source }] });
  await render();
  const preview = page.frameLocator("iframe");
  await preview.getByText("List view").waitFor();
  await page.waitForFunction(() => document.querySelector("iframe").clientHeight >= 460);
  await page.evaluate(() => {
    const root = document.getElementById("root");
    window.heights = [root.offsetHeight];
    new ResizeObserver(() => window.heights.push(root.offsetHeight)).observe(root);
  });
  await page.getByRole("radio", { name: "Grid" }).click();
  await preview.getByText("Grid view").waitFor();
  await page.keyboard.press("ArrowLeft");
  await preview.getByText("List view").waitFor();
  assert.equal(await page.evaluate(() => new Set(window.heights).size), 1);
  await check();
  await page.close();
  console.log("Passed: switching equal-height HTML designs keeps the preview height");
}

async function documents(browser, width) {
  const source = `<main style="height:185px">
    <button style="position:absolute;top:4px;right:4px" onclick="this.textContent++">0</button>
    <output></output></main><script src="https://fixtures.invalid/labels.js"></script>`;
  const preview = { kind: "preview", source };
  const examples = [preview, { ...preview, status: "streaming" }, { ...preview, status: "unclosed" }];
  const { page, render, check } = await rendererPage(browser, { width, examples });
  await page.route("https://fixtures.invalid/labels.js", (route) => route.fulfill({
    contentType: "application/javascript",
    body: 'document.querySelector("output").textContent = "Remote label"',
  }));
  await render();
  const frame = page.frameLocator("iframe");
  await frame.getByText("Remote label").waitFor();
  await page.getByText("Writing visualization…").waitFor();
  assert.equal(await page.locator("pre").textContent(), source);
  assert.equal(await page.locator("iframe").count(), 1);
  assert.equal(await frame.locator("body").evaluate(() => typeof window.iris), "undefined");
  await page.waitForFunction(() => document.querySelector("iframe").clientHeight === 185);
  const count = frame.getByRole("button");
  await count.click();
  await page.getByRole("button", { name: "Show source" }).click();
  assert.equal(await page.locator("pre").count(), 2);
  await page.getByRole("button", { name: "Hide source" }).click();
  await page.getByRole("button", { name: "Open preview full screen" }).click();
  assert.ok((await page.locator("iframe").boundingBox()).height > 800);
  await count.click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Open preview full screen" }).waitFor();
  assert.equal((await page.locator("iframe").boundingBox()).height, 185);
  await page.evaluate(() => document.documentElement.style.setProperty("--border", "#abcdef"));
  await page.frame({ url: "about:srcdoc" }).waitForFunction(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--border").trim() === "#abcdef");
  assert.equal(await count.textContent(), "2");
  await check();
  await page.close();
  console.log(`Passed at ${width}px: preview network, partial code, controls, full screen and live theme`);
}

const browser = await chromium.launch();
try {
  await switchDesigns(browser);
  for (const width of [390, 1366]) {
    await apps(browser, width);
    await documents(browser, width);
  }
  await scrollPastApps(browser);
  const { page, render, check } = await rendererPage(browser);
  await render("many&n=40");
  assert.equal(await page.locator("[data-iris-root]").count(), 40);
  assert.equal(await page.evaluate(() => window.changeDraft()), 1);
  await check();
  console.log("Passed: forty cards share one composer subscription");
} finally {
  await browser.close();
}
