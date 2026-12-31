import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { join, dirname, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(root, "dist");
const { outputFiles } = await build({
  absWorkingDir: root,
  entryPoints: { "bench-render": "bench/render.tsx" },
  outdir: output,
  write: false,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  minify: !process.env.PROFILE,
  jsx: "automatic",
  loader: { ".css": "text", ".json": "json" },
  alias: { "@get-bb/plugin-sdk/app": "./bench/sdk.ts", "react-dom/client": "react-dom/profiling" },
  define: { __BB_PLUGIN_ID__: '"iris"', __IRIS_VERSION__: '"bench"', "process.env.NODE_ENV": '"production"' },
  chunkNames: "js/bench-[name]-[hash]",
  logLevel: "warning",
});
const files = new Map(outputFiles.map((file) => [relative(output, file.path), file.contents]));
const manifest = JSON.parse(await readFile(join(output, "lazy/manifest.json"), "utf8"));
files.set("app.css", await readFile(join(output, "app.css")));
files.set("bench.html", `<!doctype html><html class="dark"><head><meta charset="utf-8"><style>@layer theme,base,utilities;</style><link rel="stylesheet" href="app.css">
<style>
:root{color-scheme:dark;--foreground:#eee;--background:#181818;--primary:#80aaff;--primary-foreground:#101621;--card:#222;--card-foreground:var(--foreground);--border:#444;--input:var(--border);--muted:#333;--muted-foreground:#aaa;--destructive:#ff7e82;--success:#73d4a2;--warning:#ffb96a;--font-sans:system-ui;--font-mono:monospace}
@layer base {
*{box-sizing:border-box;border:0 solid var(--border);margin:0;padding:0}
body{font:14px/1.5 var(--font-sans);color:var(--foreground);background:var(--background)}
button,input{color:inherit;font:inherit;background:transparent}
svg{display:block}
}
#root{padding:4px}
</style>
<style id="bb-app-theme"></style></head><body><div id="root" data-bb-plugin="iris"></div><script type="module" src="bench-render.js"></script></body></html>`);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml" };

export async function rendererPage(browser, { width = 900, examples } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, acceptDownloads: false, serviceWorkers: "block" });
  page.setDefaultTimeout(10_000);
  if (examples) await page.addInitScript((values) => {
    if (window === window.top) window.examples = values;
  }, examples);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1).replace(/^api\/v1\/plugins\/iris\/http\/c\//, "");
    if (url.origin !== "http://iris.test") return route.abort();
    const body = files.get(file) ?? (Object.hasOwn(manifest.files, file) ? await readFile(join(output, "lazy", file)) : null);
    if (!body) return route.fulfill({ status: 404 });
    return route.fulfill({ body: Buffer.from(body), contentType: types[extname(file)] });
  });
  return {
    page,
    async render(scenario = "examples") {
      await page.goto(`http://iris.test/bench.html?s=${scenario}`);
      await page.waitForFunction(() => window.__bench?.wallMs > 0, null, { timeout: scenario === "stream" ? 120_000 : 10_000 });
    },
    async check() {
      const errors = await page.locator(".iris-error").allTextContents();
      if (errors.length || problems.length) throw new Error([...errors, ...problems].join("\n"));
    },
  };
}
