export const FRAME_MIN_HEIGHT = 80;
export const FRAME_MAX_HEIGHT = 2000;
export const FRAME_HEIGHT_BEFORE_FIRST_REPORT = 224;

export interface FrameTheme {
  appearance: "light" | "dark";
  variables: Readonly<Record<string, string>>;
}

type VariableFromAppToken = readonly [variable: string, appToken: string];

const APP_VARIABLES: readonly VariableFromAppToken[] = [
  ["--background", "--background"],
  ["--foreground", "--foreground"],
  ["--muted", "--muted"],
  ["--muted-foreground", "--muted-foreground"],
  ["--subtle-foreground", "--subtle-foreground"],
  ["--card", "--card"],
  ["--card-foreground", "--foreground"],
  ["--popover", "--popover"],
  ["--popover-foreground", "--popover-foreground"],
  ["--primary", "--primary"],
  ["--primary-foreground", "--primary-foreground"],
  ["--secondary", "--secondary"],
  ["--secondary-foreground", "--secondary-foreground"],
  ["--accent", "--accent"],
  ["--accent-foreground", "--accent-foreground"],
  ["--border", "--border"],
  ["--input", "--input"],
  ["--ring", "--ring"],
  ["--surface-raised", "--surface-raised-solid"],
  ["--surface-recessed", "--surface-recessed-solid"],
  ["--brand", "--timeline-accent"],
  ["--destructive", "--destructive"],
  ["--destructive-foreground", "--destructive-foreground"],
  ["--destructive-text", "--destructive-text"],
  ["--warning", "--warning"],
  ["--warning-text", "--warning-text"],
  ["--success", "--success"],
  ["--attention", "--attention"],
  ["--diff-added", "--diff-added"],
  ["--diff-removed", "--diff-removed"],
  ["--shadow-xs", "--shadow-xs"],
  ["--shadow-sm", "--shadow-sm"],
  ["--shadow-md", "--shadow-md"],
  ["--shadow-lg", "--shadow-lg"],
  ["--radius", "--radius"],
  ["--font-sans", "--font-sans"],
  ["--font-mono", "--font-mono"],
  ["--chart-1", "--timeline-accent"],
];

const CHART_SERIES_AFTER_THE_ACCENT = {
  light: ["#0d9488", "#d97706", "#9333ea", "#e11d48", "#65a30d"],
  dark: ["#2dd4bf", "#fbbf24", "#c084fc", "#fb7185", "#a3e635"],
};

export function frameTheme(
  appearance: FrameTheme["appearance"],
  readToken: (name: string) => string,
): FrameTheme {
  const variables: Record<string, string> = {};
  for (const [name, token] of APP_VARIABLES) {
    const value = readToken(token).trim();
    if (value.length > 0) variables[name] = value;
  }
  CHART_SERIES_AFTER_THE_ACCENT[appearance].forEach((color, index) => {
    variables[`--chart-${index + 2}`] = color;
  });
  return { appearance, variables };
}

const HOST_CONTEXT_CHANGED_METHOD = "ui/notifications/host-context-changed";
const OPEN_LINK_METHOD = "ui/open-link";
const SIZE_CHANGED_METHOD = "ui/notifications/size-changed";

export function frameThemeMessage(theme: FrameTheme) {
  return {
    jsonrpc: "2.0" as const,
    method: HOST_CONTEXT_CHANGED_METHOD,
    params: { theme: theme.appearance, styles: { variables: theme.variables } },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function field(value: unknown, name: string): unknown {
  return isRecord(value) ? value[name] : undefined;
}

export function readFrameContentHeight(data: unknown): number | undefined {
  if (field(data, "jsonrpc") !== "2.0") return undefined;
  if (field(data, "method") !== SIZE_CHANGED_METHOD) return undefined;
  const height = field(field(data, "params"), "height");
  return typeof height === "number" && Number.isFinite(height) && height > 0
    ? height
    : undefined;
}

export function readFrameLinkRequest(
  data: unknown,
): { id: string | number; url: string } | undefined {
  if (field(data, "jsonrpc") !== "2.0") return undefined;
  if (field(data, "method") !== OPEN_LINK_METHOD) return undefined;
  const id = field(data, "id");
  const url = field(field(data, "params"), "url");
  if (typeof id !== "string" && typeof id !== "number") return undefined;
  return typeof url === "string" && /^https?:\/\//i.test(url)
    ? { id, url }
    : undefined;
}

export function frameResult(id: string | number) {
  return { jsonrpc: "2.0" as const, id, result: {} };
}

export function clampFrameHeight(height: number): number {
  return Math.min(
    FRAME_MAX_HEIGHT,
    Math.max(FRAME_MIN_HEIGHT, Math.round(height)),
  );
}

export function frameHeight(input: {
  requested: number | null;
  contentHeight: number | undefined;
  remembered: number | undefined;
}): number {
  const { requested, contentHeight, remembered } = input;
  const fitted = contentHeight ?? remembered;
  if (fitted === undefined) {
    return clampFrameHeight(requested ?? FRAME_HEIGHT_BEFORE_FIRST_REPORT);
  }
  return clampFrameHeight(Math.min(fitted, requested ?? FRAME_MAX_HEIGHT));
}

const SCROLLS_WITHOUT_A_SCROLLBAR =
  "html{scrollbar-width:none}html::-webkit-scrollbar{display:none}";
const FOCUS_OUTLINE_INSIDE_THE_ELEMENT =
  ":where(:focus-visible){outline:2px solid var(--ring)}:focus-visible{outline-width:2px!important;outline-offset:-2px!important}";
const BASE_CSS =
  "html{background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}" +
  "body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}" +
  SCROLLS_WITHOUT_A_SCROLLBAR +
  FOCUS_OUTLINE_INSIDE_THE_ELEMENT;

const withoutCssTerminators = (value: string) => value.replace(/[;{}<>]/g, "");

function rootRule(theme: FrameTheme): string {
  const declarations = Object.entries(theme.variables)
    .filter(([name]) => /^--[a-z0-9-]+$/.test(name))
    .map(([name, value]) => `${name}:${withoutCssTerminators(value)};`)
    .join("");
  return `:root{color-scheme:${theme.appearance};${declarations}}`;
}

const BOOTSTRAP_SCRIPT = `(() => {
  const style = document.getElementById("bb-theme");
  const base = ${JSON.stringify(BASE_CSS)};
  let lastHeight;
  let nextId = 0;
  function report(method, params, id) {
    parent.postMessage({jsonrpc: "2.0", method, params, id}, "*");
  }
  function measure() {
    const root = document.documentElement;
    const height = Math.ceil(root.scrollHeight > root.clientHeight ? root.scrollHeight : root.getBoundingClientRect().height);
    if (height === lastHeight) return;
    lastHeight = height;
    report("${SIZE_CHANGED_METHOD}", {height});
  }
  addEventListener("message", event => {
    if (event.source !== parent || !event.data) return;
    if (event.data.__irisMeasure) {
      lastHeight = undefined;
      requestAnimationFrame(measure);
    }
    const {method, params} = event.data;
    if (method !== "${HOST_CONTEXT_CHANGED_METHOD}" || !params?.styles?.variables) return;
    let rule = ":root{color-scheme:" + (params.theme === "light" ? "light" : "dark") + ";";
    for (const [name, value] of Object.entries(params.styles.variables)) {
      if (/^--[a-z0-9-]+$/.test(name)) rule += name + ":" + String(value).replace(/[;{}<>]/g, "") + ";";
    }
    style.textContent = rule + "}" + base;
  });
  document.addEventListener("keydown", event => {
    if (event.isTrusted && !event.defaultPrevented && event.key === "Escape") report("iris/close-preview");
  });
  document.addEventListener("click", event => {
    if (!event.isTrusted || event.defaultPrevented) return;
    const link = event.composedPath().find(el => el.matches?.("a[href]"));
    if (!link) return;
    const ref = link.getAttribute("href");
    event.preventDefault();
    if (ref.startsWith("#")) {
      location.hash = ref;
      return;
    }
    let url;
    try { url = new URL(ref, document.baseURI); } catch { return; }
    if (/^https?:$/.test(url.protocol)) report("${OPEN_LINK_METHOD}", {url: url.href}, "bb-link-" + ++nextId);
  }, true);
  const observer = window.ResizeObserver && new ResizeObserver(measure);
  observer?.observe(document.documentElement);
  document.addEventListener("DOMContentLoaded", () => {
    if (document.body) observer?.observe(document.body);
    measure();
  });
  addEventListener("load", measure);
})();`;

const attribute = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export interface FrameDocumentOptions {
  theme: FrameTheme;
  baseHref: string;
  fontCss?: string;
}

function headMarkup(scan: string, options: FrameDocumentOptions): string {
  const fonts = (options.fontCss ?? "").replace(/<\/?style/gi, "");
  return [
    /<meta\s[^>]*charset/i.test(scan.slice(0, 4096))
      ? ""
      : '<meta charset="utf-8">',
    /<meta\s[^>]*name\s*=\s*["']?viewport/i.test(scan)
      ? ""
      : '<meta name="viewport" content="width=device-width, initial-scale=1">',
    /<base\s/i.test(scan) ? "" : `<base href="${attribute(options.baseHref)}">`,
    fonts.length > 0 ? `<style>${fonts}</style>` : "",
    `<style id="bb-theme">${rootRule(options.theme)}${BASE_CSS}</style>`,
    `<script>${BOOTSTRAP_SCRIPT}</script>`,
  ].join("");
}

function blankNonMarkup(html: string): string {
  const scan = html.replace(
    /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)|<plaintext\b[\s\S]*$/gi,
    (match) => " ".repeat(match.length),
  );
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let at = 0;
  for (const match of scan.matchAll(/<(\/?)template(?:\s[^>]*)?\/?>/gi)) {
    if (!match[1]) {
      if (depth++ === 0) start = match.index;
    } else if (depth > 0 && --depth === 0) {
      const end = match.index + match[0].length;
      parts.push(scan.slice(at, start), " ".repeat(end - start));
      at = end;
    }
  }
  if (depth > 0) {
    parts.push(scan.slice(at, start), " ".repeat(scan.length - start));
    at = scan.length;
  }
  parts.push(scan.slice(at));
  return parts.join("");
}

export function frameDocument(
  html: string,
  options: FrameDocumentOptions,
): string {
  const scan = blankNonMarkup(html);
  const markup = headMarkup(scan, options);
  const headOpen = /<head(?:\s[^>]*)?>/i.exec(scan);
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length;
    return html.slice(0, at) + markup + html.slice(at);
  }
  const htmlOpen = /<html(?:\s[^>]*)?>/i.exec(scan);
  if (htmlOpen) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`;
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) {
    const at = doctype[0].length;
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`;
  }
  return `<!doctype html><head>${markup}</head>${html}`;
}
