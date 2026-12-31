// Modified for Ratul's Iris fork. See NOTICE.
// The documents iris-app and iris-react frames load. Pure strings, so the
// security properties (policy first, nothing breaks out of a script) are
// tested directly in tests/react-app.test.ts.

export type AppKind = "html" | "react";

export const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";

/** JSON that is safe anywhere inside a <script> element. */
export const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const BRIDGE = (storage: Record<string, string>, kind: AppKind, nonce: string) => `
<script>
(() => {
  const post = (type, data) => parent.postMessage({ __iris: true, type, data }, "*");
  // This runs before any of the page's code. It hands the parent a private port (with this
  // document's nonce, so no other document's port passes), bound here so the page can never reach
  // it, and reports every trusted click inside the frame over it: the parent lets a page insert,
  // copy or open a link only right after one. The iris.* requests go over the same port, so each
  // arrives after the click that caused it. Everything the reports read is taken now, before the
  // page could patch it.
  const channel = new MessageChannel();
  const toParent = MessagePort.prototype.postMessage.bind(channel.port1);
  const getter = (proto, name) => Function.prototype.call.bind(Object.getOwnPropertyDescriptor(proto, name).get);
  const keyOf = getter(KeyboardEvent.prototype, "key");
  const detailOf = getter(UIEvent.prototype, "detail");
  parent.postMessage({ __iris: true, type: "port", data: ${scriptJson(nonce)} }, "*", [channel.port2]);
  const ask = (type, data) => toParent({ type, data });
  // A click from the keyboard (Enter or Space on a button, detail 0) counts only once the person
  // has clicked or tabbed inside the frame since it got focus: a page that takes focus on its own
  // must not turn keys typed for bb into clicks. A touch that turns into a scroll makes no click.
  let handled = false;
  // blur does not bubble, so a non-capturing listener on window fires only when the frame itself loses focus.
  addEventListener("blur", () => { handled = false; });
  addEventListener("keydown", (e) => { if (e.isTrusted && keyOf(e) === "Tab") handled = true; }, true);
  addEventListener("keydown", (e) => {
    if (e.isTrusted && keyOf(e) === "Escape" && !e.defaultPrevented) ask("exitFullscreen");
  });
  addEventListener("click", (e) => {
    if (!e.isTrusted) return;
    if (detailOf(e) > 0) handled = true;
    else if (!handled) return;
    toParent({ type: "input" });
  }, true);
  // Heights go out only when they change, so a resize that lands on the same height stays quiet.
  let lastHeight = -1;
  const height = (h) => { if (h !== lastHeight) { lastHeight = h; post("height", h); } };
  const store = ${scriptJson(storage)};
  const shim = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); post("storage", store); },
    removeItem: (k) => { delete store[k]; post("storage", store); },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; post("storage", store); },
    key: (i) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; },
  };
  try { Object.defineProperty(window, "localStorage", { value: shim, configurable: true }); } catch {}
  window.iris = {
    every: (ms, draw) => {
      let frame, timer;
      const queue = () => { frame = requestAnimationFrame(() => {
        timer = setTimeout(queue, ms);
        draw(Date.now());
      }); };
      queue();
      return () => { clearTimeout(timer); cancelAnimationFrame(frame); };
    },
    send: (text) => ask("action", { kind: "send", args: [String(text)] }),
    insert: (text) => ask("action", { kind: "insert", args: [String(text)] }),
    copy: (text) => ask("action", { kind: "copy", args: [String(text)] }),
    openUrl: (url) => ask("action", { kind: "openUrl", args: [String(url)] }),
    submit: (value) => ask("submit", value === undefined ? null : JSON.parse(JSON.stringify(value))),
  };
  ${
    kind === "react"
      ? // The kit's root has no margins to collapse, so its box is the content's height, and it can shrink.
        `const size = () => { const r = document.getElementById("root"); height(Math.ceil(r ? r.getBoundingClientRect().height : document.documentElement.scrollHeight)); };`
      : // The body's own box, not the document's scroll height: that never drops below the frame's
        // current height, so a short page would keep the first 320 px for good. A page that sizes
        // its body to the viewport keeps its height as before.
        `const mb = (el) => parseFloat(getComputedStyle(el).marginBottom) || 0;
  const size = () => {
    const b = document.body;
    if (!b) return height(Math.ceil(document.documentElement.scrollHeight));
    let h = b.getBoundingClientRect().bottom + mb(b);
    for (const c of b.children) { const r = c.getBoundingClientRect(); if (r.width || r.height) h = Math.max(h, r.bottom + mb(c) + mb(b)); }
    // Content past the frame's bottom (a fixed-height body, deep overflow) still shows: then the scroll height counts.
    const sh = document.documentElement.scrollHeight;
    height(Math.ceil(sh > innerHeight + 1 ? Math.max(h + scrollY, sh) : h + scrollY));
  };
  addEventListener("error", (e) => post("error", String(e.message || e)));`
  }
  const ro = new ResizeObserver(size);
  ${
    kind === "react"
      ? // Only the app's root: the document's box follows the frame's own height, so watching it
        // echoes every resize the parent makes back as another report.
        `addEventListener("DOMContentLoaded", () => { const r = document.getElementById("root"); ro.observe(r || document.documentElement); size(); });`
      : `ro.observe(document.documentElement);
  addEventListener("DOMContentLoaded", () => { if (document.body) ro.observe(document.body); size(); });`
  }
  addEventListener("load", size);
  addEventListener("message", (e) => {
    if (e.source !== parent || !e.data) return;
    if (e.data.__irisMeasure) { lastHeight = -1; size(); }
    if (e.data.__irisTheme) {
      const s = document.getElementById("iris-theme");
      if (s) s.textContent = e.data.__irisTheme;
    }
  });
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (a) { e.preventDefault(); const h = a.getAttribute("href"); if (/^https:/.test(h)) ask("action", { kind: "openUrl", args: [h] }); }
  });
  // A picture in the page opens full screen on a click, with the page's other pictures beside it.
  // One the page uses for something else (inside a control, with its own cursor, too small to be a
  // picture, or under data-no-view) stays the page's own.
  const TAKEN = "a,button,label,summary,select,[onclick],[contenteditable],[tabindex],[draggable=true],[data-no-view],[role=button],[role=option],[role=radio],[role=checkbox],[role=switch],[role=tab],[role=link],[role=menuitem],[role=slider]";
  const isShot = (im) => /^data:image[/]/i.test(im.currentSrc || im.src) && im.naturalWidth > 0;
  const opens = (im) => {
    if (!isShot(im) || im.closest(TAKEN)) return false;
    const r = im.getBoundingClientRect();
    return r.width >= 120 && r.height >= 80 && (im.__irisView || getComputedStyle(im).cursor === "auto");
  };
  const imageOf = (e) => (e.target && e.target.tagName === "IMG" ? e.target : null);
  document.addEventListener("mouseover", (e) => {
    const im = imageOf(e);
    if (im && !im.__irisView && opens(im)) { im.__irisView = true; im.style.cursor = "zoom-in"; }
  });
  addEventListener("click", (e) => {
    const im = imageOf(e);
    if (!im || !e.isTrusted || e.defaultPrevented || !opens(im)) return;
    const shots = [...document.images].filter((x) => isShot(x) && (x === im || !x.closest("[data-no-view]")));
    const from = Math.max(0, Math.min(shots.indexOf(im) - 30, shots.length - 60));
    const part = shots.slice(from, from + 60);
    ask("images", { index: part.indexOf(im), images: part.map((x) => ({ src: x.currentSrc || x.src, alt: x.alt || "" })) });
  });
})();
</script>`;

/** Our head always comes first, so the no-network policy applies before anything the agent wrote. */
export function head(theme: string, storage: Record<string, string>, kind: AppKind, css: string, nonce = ""): string {
  return `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><style id="iris-theme">${theme}</style><style>${css}</style>${BRIDGE(storage, kind, nonce)}`;
}

/** `nonce` ties the bridge's port to this document; the parent accepts only a port that carries it. */
export function buildHtmlDoc(source: string, theme: string, storage: Record<string, string>, nonce = ""): string {
  const css = "html,body{margin:0;background:transparent;color:var(--foreground);font-family:var(--font-sans,system-ui,sans-serif);font-size:14px}";
  // The parser folds the page's later <html> and <head> tags into this document.
  return `<!doctype html><html><head>${head(theme, storage, "html", css, nonce)}</head>${source.replace(/^\s*<!doctype[^>]*>/i, "")}`;
}

/** The runtime is checked at build time to hold no </script or <!--; the app travels as a JSON string. */
export function buildReactDoc(runtime: string, code: string, theme: string, storage: Record<string, string>, css: string, nonce = ""): string {
  return `<!doctype html><html><head>${head(theme, storage, "react", css, nonce)}</head><body><div id="root"></div><script>${runtime}</script><script>__irisRun(${scriptJson(code)})</script></body></html>`;
}

