import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { chromium } from "playwright-core";
import { loadRequests } from "../core/check.ts";
import { rendererPage } from "./renderer.mjs";

const [input, output, size = "720"] = process.argv.slice(2);
const width = Number(size);
const ext = extname(input ?? "").toLowerCase();
if (![".iris", ".html", ".tsx", ".jsx"].includes(ext) || !output?.endsWith(".png") || !Number.isInteger(width) || width < 280 || width > 1920) {
  throw new Error("Usage: npm run preview -- <card.iris|page.html|app.tsx> <output.png> [width 280–1920]");
}
const kind = ext === ".iris" ? undefined : ext === ".html" ? "html" : "react";
const source = await readFile(input, "utf8");
if (!kind && loadRequests(source).length) throw new Error("Preview requires a self-contained card. Check load() data in BB with bb iris check.");
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
const timeout = setTimeout(() => void browser.close(), 20_000);
try {
  const { page, render, check } = await rendererPage(browser, { width, examples: [{ source, kind }] });
  await render();
  await page.locator(kind ? "iframe, .iris-error" : "[data-iris-root]").first().waitFor({ state: "attached" });
  await page.waitForLoadState("networkidle");
  await check();
  const height = await page.locator("#root").evaluate((el) => Math.ceil(el.getBoundingClientRect().bottom) + 8);
  await page.screenshot({ path: output, clip: { x: 0, y: 0, width, height: Math.min(height, 2048) }, fullPage: true });
  console.log(`Saved ${output} at ${width}px${height > 2048 ? " (cropped to 2048px tall)" : ""}`);
} finally {
  clearTimeout(timeout);
  await browser.close();
}
