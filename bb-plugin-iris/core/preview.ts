// AppPreview's rules: which address may be framed, from where, and why not otherwise. Pure, so
// every refusal is tested without a browser. The view (chunks/apps/app-preview.tsx) loads nothing
// that placeFor() has not allowed, and the server probe (server/preview.ts) asks nothing that
// loopbackTarget() has not.

export type PreviewDevice = "phone" | "tablet" | "desktop";
export const PREVIEW_DEVICES: Record<PreviewDevice, { label: string; icon: string; width: number; height: number }> = {
  phone: { label: "Phone", icon: "smartphone", width: 390, height: 844 },
  tablet: { label: "Tablet", icon: "tablet", width: 820, height: 1180 },
  desktop: { label: "Desktop", icon: "monitor", width: 1280, height: 800 },
};

export function previewDevice(v: unknown): PreviewDevice {
  const w = String(v ?? "").trim().toLowerCase();
  if (/^(phone|mobile|iphone|android)$/.test(w)) return "phone";
  if (/^(tablet|ipad)$/.test(w)) return "tablet";
  return "desktop";
}

/**
 * What the framed page may do: run its scripts, submit its forms and keep its own origin (without
 * it a dev server's module scripts, storage and hot reload are refused). Nothing else: no popups,
 * no downloads, no dialogs, no moving the window around it. Keeping its origin is safe only
 * because placeFor() never lets that origin be bb's.
 */
export const PREVIEW_SANDBOX = "allow-scripts allow-forms allow-same-origin";
/** Every permission a page could ask for, refused. */
export const PREVIEW_ALLOW = ["camera", "microphone", "geolocation", "display-capture", "clipboard-read", "clipboard-write", "payment", "usb", "serial", "hid", "bluetooth", "midi", "fullscreen", "autoplay", "encrypted-media", "publickey-credentials-get", "publickey-credentials-create", "identity-credentials-get", "screen-wake-lock", "web-share", "xr-spatial-tracking", "local-network-access"].map((p) => `${p} 'none'`).join("; ");

/** localhost, *.localhost, 127.0.0.0/8 and ::1, as the URL parser writes them. */
export function isLoopback(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "[::1]" || h === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(h);
}

export type Address = { ok: true; url: URL; loopback: boolean } | { ok: false; problem: string };

/** An address an agent wrote: http or https on this machine, https anywhere else, never with a login in it. */
export function readAddress(raw: unknown, prop = "url"): Address {
  const no = (problem: string): Address => ({ ok: false, problem: `${prop} ${problem}` });
  const t = typeof raw === "number" ? `http://localhost:${raw}` : typeof raw === "string" ? raw.trim() : "";
  if (!t) return no("is empty");
  if (t.length > 2000) return no("is too long");
  if (/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\\]/.test(t)) return no("has spaces, backslashes or invisible characters");
  // "3000", ":3000" and "localhost:3000/a" are how people write a dev server.
  const full = /^:?\d{2,5}(\/|$)/.test(t) ? `http://localhost:${t.replace(/^:/, "")}` : /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(:\d+)?([/?#]|$)/i.test(t) ? `http://${t}` : t;
  if (!/^https?:\/\/[^/?#]/i.test(full)) return no("must be an http or https address, like http://localhost:3000");
  let url: URL;
  try {
    url = new URL(full);
  } catch {
    return no("is not a valid address");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return no("must be an http or https address");
  if (url.username || url.password) return no("has a user name or password in it; leave it out");
  // Servers print 0.0.0.0 for "every interface"; the browser reaches that server at localhost.
  if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "localhost";
  const loopback = isLoopback(url.hostname);
  if (!loopback && url.protocol !== "https:") return no("must be https unless it is on localhost");
  return { ok: true, url, loopback };
}

/** Where bb itself is: the page's address, and the address Iris's own files come from. */
export interface BbPlace {
  page: string;
  server?: string | null;
  /** Whether the thread works on the machine bb's server runs on; unknown reads as yes. */
  threadHere?: boolean | null;
}

const parsed = (s: string | null | undefined): URL | null => {
  try {
    return s ? new URL(s) : null;
  } catch {
    return null;
  }
};
const portOf = (u: URL) => u.port || (u.protocol === "https:" ? "443" : "80");
const isWeb = (u: URL) => u.protocol === "http:" || u.protocol === "https:";

/**
 * Whether this window runs on the machine bb runs on, as far as addresses tell. An app shell's
 * page can be "localhost" while its server is far away, so both must be local.
 */
export function viewedLocally(bb: BbPlace): boolean {
  const known = [parsed(bb.page), parsed(bb.server)].filter((u): u is URL => !!u && isWeb(u));
  return known.length > 0 && known.every((u) => isLoopback(u.hostname));
}

/** Whether an address is bb's own: the same origin, or this machine on bb's port under any of its names. */
export function isBbItself(url: URL, bb: BbPlace): boolean {
  return [parsed(bb.page), parsed(bb.server)].some((u) => !!u && isWeb(u) && (u.origin === url.origin || u.host === url.host || (portOf(u) === portOf(url) && isLoopback(u.hostname) && isLoopback(url.hostname))));
}

export type Place =
  | { ok: true; url: URL; remote: boolean }
  /** wrong: the block is at fault. away: the address is fine, but not from this device. */
  | { ok: false; why: "wrong" | "own" | "away" | "insecure"; message: string };

/** The one address to frame for these props, seen from here, or why there is none. */
export function placeFor(props: { url?: unknown; remoteUrl?: unknown }, bb: BbPlace): Place {
  const has = (v: unknown) => v !== undefined && v !== null && v !== "";
  const wrong = (message: string): Place => ({ ok: false, why: "wrong", message });
  if (!has(props.url) && !has(props.remoteUrl)) return wrong("needs url, like http://localhost:3000");
  const main = has(props.url) ? readAddress(props.url) : null;
  const shared = has(props.remoteUrl) ? readAddress(props.remoteUrl, "remoteUrl") : null;
  if (main && !main.ok) return wrong(main.problem);
  if (shared && !shared.ok) return wrong(shared.problem);
  if (shared?.ok && shared.loopback) return wrong("remoteUrl must be an address other devices can reach, not localhost");
  const viewer = viewedLocally(bb);
  const local = viewer && bb.threadHere !== false;
  const page = parsed(bb.page);
  const pick = main?.ok && (!main.loopback || local) ? main : shared?.ok ? shared : null;
  if (!pick) return { ok: false, why: "away", message: `${main?.ok ? main.url.host : "This address"} is on ${viewer ? "the machine this thread works on, which is not this one" : "the machine the server runs on, and you are viewing bb from another device"}. Here it would point at the wrong place. Ask for a shared address (remoteUrl) to see it.` };
  if (isBbItself(pick.url, bb)) return { ok: false, why: "own", message: `${pick.url.host} is bb itself, which is never shown inside a card.` };
  if (page?.protocol === "https:" && pick.url.protocol === "http:") return { ok: false, why: "insecure", message: `bb is open over https here and ${pick.url.host} is plain http, which the browser won't mix. Ask for a shared https address (remoteUrl).` };
  return { ok: true, url: pick.url, remote: pick === shared };
}

/** The address with another path, always on the same origin: "//elsewhere" and "https://elsewhere" stay paths. */
export function withPath(base: URL, path: string): URL {
  const p = path.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  const same = parsed(p);
  // A pasted full address of the same server gives its path; one of another server is refused by keeping the base.
  if (same && isWeb(same)) return same.origin === base.origin && !same.username && !same.password ? same : base;
  const next = parsed(`${base.origin}/${p.replace(/^[/\\]+/, "")}`);
  return next && next.origin === base.origin ? next : base;
}
export const pathOf = (u: URL): string => `${u.pathname}${u.search}${u.hash}`;

/** The address the props start at: url, with path on top when given. */
export function startAt(url: URL, path: unknown): URL {
  return typeof path === "string" && path.trim() ? withPath(url, path) : url;
}

/** Why these props can't be drawn anywhere, for iris_check. */
export function previewProblems(props: Record<string, unknown>): string[] {
  // Seen from this machine, where a localhost address is right, only the block's own mistakes remain.
  const place = placeFor(props, { page: "http://localhost:1" });
  return !place.ok && place.why === "wrong" ? [place.message] : [];
}

/** The scale that fits a device's page in a box, never above its real size. */
export function previewScale(device: PreviewDevice, width: number, maxHeight: number): number {
  const d = PREVIEW_DEVICES[device];
  return Math.min(1, Math.max(0, width) / d.width, maxHeight / d.height);
}

// ---------- the server's look ----------

export interface PreviewLook {
  /** Whether the thread works on the machine bb's server runs on; null when bb doesn't say. */
  sameMachine: boolean | null;
  /** The address is bb's own server. */
  own: boolean;
  /** Whether something answers there. */
  answers: boolean | null;
  /** Whether the page allows being framed by bb. */
  frames: boolean | null;
}

/** The only addresses the server ever asks: this machine by its fixed names, so no name lookup can lead elsewhere. */
export function loopbackTarget(raw: string): URL | null {
  const a = readAddress(raw);
  return a.ok && a.loopback && (a.url.hostname === "localhost" || a.url.hostname === "[::1]" || /^127\./.test(a.url.hostname)) ? a.url : null;
}

/** Whether a page's headers let another origin frame it. bb's page is always another origin. */
export function allowsFraming(headers: { get(name: string): string | null }, bbOrigins: readonly string[]): boolean {
  const csp = headers.get("content-security-policy") ?? "";
  const lists = csp.split(",").flatMap((policy) => policy.split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]?.toLowerCase() === "frame-ancestors").slice(0, 1).map((d) => d.slice(1)));
  if (lists.length) {
    // frame-ancestors, when present, replaces X-Frame-Options.
    return lists.every((sources) =>
      bbOrigins.some((origin) => {
        const u = parsed(origin);
        return !!u && sources.some((s) => sourceMatches(s, u));
      }),
    );
  }
  const xfo = (headers.get("x-frame-options") ?? "").trim().toLowerCase();
  return !/\b(deny|sameorigin)\b/.test(xfo);
}

function sourceMatches(source: string, page: URL): boolean {
  const s = source.toLowerCase();
  if (s === "*") return true;
  if (/^https?:$/.test(s)) return page.protocol === s || (s === "http:" && page.protocol === "https:");
  const m = /^(?:(https?):\/\/)?([^/:]+|\[[^\]]+\])(?::(\d+|\*))?/.exec(s);
  if (!m) return false;
  if (m[1] && `${m[1]}:` !== page.protocol && !(m[1] === "http" && page.protocol === "https:")) return false;
  const host = m[2].startsWith("*.") ? page.hostname.endsWith(m[2].slice(1)) : page.hostname === m[2];
  return host && (m[3] === "*" || (m[3] ?? portOf(new URL(`${page.protocol}//x`))) === portOf(page));
}
