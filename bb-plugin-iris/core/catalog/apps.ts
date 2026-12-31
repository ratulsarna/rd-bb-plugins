// Components drawn by chunks/apps.tsx: a project's settings, its crashes, the app itself running
// in the card, a journey through its screens, how it moves, and a code to open it on a phone.
import { component, p, type ComponentSpec } from "./spec";

// The example's screens are tiny inline SVGs, so the gallery and tests need no files.
const screen = (body: string) =>
  `data:image/svg+xml;utf8,${`<svg xmlns='http://www.w3.org/2000/svg' width='300' height='600'><rect width='300' height='600' fill='rgb(247,247,249)'/>${body}</svg>`.replace(/</g, "%3C").replace(/>/g, "%3E")}`;
const bar = (x: number, y: number, w: number, h: number, fill: string, r = 6) => `<rect x='${x}' y='${y}' width='${w}' height='${h}' rx='${r}' fill='${fill}'/>`;
const INK = "rgb(40,42,54)";
const SOFT = "rgb(214,216,226)";
const BLUE = "rgb(72,96,226)";
const top = bar(24, 60, 120, 20, INK);
const button = bar(24, 528, 252, 44, BLUE, 22);
const cart = screen(top + [110, 196, 282].map((y) => bar(24, y, 252, 72, "white", 14) + bar(38, y + 14, 44, 44, SOFT, 10) + bar(96, y + 20, 110, 10, INK) + bar(96, y + 40, 70, 9, SOFT)).join("") + button);
const pay = screen(top + bar(24, 110, 252, 130, INK, 16) + bar(42, 200, 130, 12, SOFT) + [266, 324].map((y) => bar(24, y, 252, 44, "white", 12) + bar(40, y + 17, 120, 10, SOFT)).join("") + button);
const done = screen(`<circle cx='150' cy='220' r='46' fill='rgb(46,160,103)'/><path d='M130 221l14 14 28-30' fill='none' stroke='white' stroke-width='8'/>` + bar(80, 296, 140, 18, INK) + bar(60, 328, 180, 10, SOFT) + button);
const declined = screen(`<circle cx='150' cy='220' r='46' fill='rgb(214,69,65)'/><path d='M134 204l32 32m0-32l-32 32' fill='none' stroke='white' stroke-width='8'/>` + bar(70, 296, 160, 18, INK) + bar(60, 328, 180, 10, SOFT) + button);

export const APPS: readonly ComponentSpec[] = [
  component({
    name: "EnvCheck",
    group: "Project",
    summary: "Which settings (environment variables, secrets) exist in which environment: set, missing or different, required gaps first. Takes names only; values are dropped and never shown.",
    props: {
      vars: p.any(
        'Rows of {name, <environment>: "present"|"missing"|"different", required?, note?}, or names per environment: {development: ["API_URL"], production: load("prod-names.txt")}. Reads names-only listings and tables CLIs print. Never pass a value, or NAME=value',
        { required: true },
      ),
      environments: p.list("Column order; names the one environment when vars is a single list", "string[]"),
      required: p.any("Names that must exist everywhere, or true for all; ones in no environment get a row"),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Settings before the release" icon="key-round">
<EnvCheck environments={["development", "staging", "production"]} vars={[
  { name: "PAYMENTS_API_KEY", development: "present", staging: "present", production: "missing", required: true, note: "Checkout fails to start without it" },
  { name: "MAIL_SENDER", development: "present", staging: "missing", production: "missing" },
  { name: "DATABASE_URL", development: "present", staging: "present", production: "present", required: true },
  { name: "LOG_LEVEL", development: "present", staging: "different", production: "present" },
  { name: "PUBLIC_APP_URL", development: "present", staging: "present", production: "present", required: true },
]} />
</Card>`,
    aliases: ["EnvVars", "EnvMatrix", "EnvironmentVariables", "ConfigCheck"],
    heavy: true,
  }),
  component({
    name: "Crashes",
    group: "Debug",
    summary: "Crash or error groups ranked by the people they hit, new and regressed first: top frame, users, events, versions, a trend; a row opens to its stack.",
    props: {
      groups: p.any(
        "Rows of {title, frame?, users?, count?, firstVersion?, lastVersion?, firstSeen?, lastSeen?, new?, regressed?, status?: open|resolved|ignored, trend?: number[], stack?, url?}, or a loaded export: an issue list from an error tracker's API, or one row per crash with issue_id and installation_uuid",
        { required: true },
      ),
      version: p.str("The version being judged: groups with it as firstVersion are marked new (one row per crash can't tell)"),
      limit: p.num("Rows before Show more", { def: 20 }),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Crashes in 2.4" icon="bug">
<Crashes version="2.4.0" groups={[
  { title: "TypeError: Cannot read properties of undefined (reading 'total')", frame: "cartTotal in src/cart/total.ts:42", users: 318, count: 1204, firstVersion: "2.4.0", lastVersion: "2.4.1", trend: [0, 0, 4, 18, 44, 61, 83, 97],
    stack: "TypeError: Cannot read properties of undefined (reading 'total')\\n    at cartTotal (src/cart/total.ts:42:18)\\n    at CartSummary (src/cart/summary.tsx:17:9)" },
  { title: "Upload times out on slow networks", frame: "sendChunk in src/upload/send.ts:88", users: 96, count: 140, firstVersion: "2.1.0", lastVersion: "2.4.1", regressed: true, trend: [9, 6, 1, 0, 0, 7, 12, 15] },
  { title: "Image cache runs out of memory", frame: "decode in src/images/cache.ts:120", users: 402, count: 911, firstVersion: "1.9.2", lastVersion: "2.4.1", trend: [52, 48, 50, 47, 55, 49, 51, 46] },
  { title: "Date picker crashes on February 29", frame: "daysIn in src/date/month.ts:9", users: 12, count: 12, firstVersion: "2.0.0", lastVersion: "2.3.0", status: "resolved", trend: [5, 4, 3, 0, 0, 0, 0, 0] },
]} />
</Card>`,
    aliases: ["CrashReport", "CrashList", "CrashGroups", "ErrorGroups"],
    heavy: true,
  }),
  component({
    name: "AppPreview",
    group: "Design",
    summary: "The running web app in the card at phone, tablet and desktop size, with a path field and reload. The person clicks to load it. For a dev server the person should try.",
    props: {
      url: p.str("The dev server, e.g. http://localhost:3000; http only on localhost, https anywhere. Never bb itself"),
      remoteUrl: p.str("A shared https address of the same app, used when bb is open on another device, where localhost would be the wrong machine"),
      path: p.str('Where to start, e.g. "/settings"'),
      device: p.oneOf(["phone", "tablet", "desktop"], "Size it opens at", { def: "desktop" }),
      shot: p.str("A screenshot to show before it is loaded"),
      height: p.num("Tallest the page may get, in px", { def: 620 }),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="The new orders page" icon="app-window">
<AppPreview url="http://localhost:3000" path="/orders" device="desktop" height={440} />
</Card>`,
    aliases: ["WebPreview", "LivePreview", "DevPreview", "PreviewApp"],
    heavy: true,
  }),
  component({
    name: "ScreenFlow",
    group: "Media",
    summary: "A journey through an app as screenshots with labeled arrows, left to right, with branches; each opens full screen. For the path a person takes. Screens compares devices instead.",
    props: {
      steps: p.any(
        '{title, src, id?, note?, action?, next?: id | {to, label?} | (id | {to, label?})[] | null}[], in order. action labels the arrow to the next step ("taps Save"); next names other steps by id or title, several for a branch, null for an end. src is a workspace or thread storage path, an https URL or a data: image',
        { required: true },
      ),
      shape: p.oneOf(["portrait", "landscape"], "Frame shape; default follows the first screenshot"),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Paying for an order" icon="route">
<ScreenFlow steps={[
  { id: "cart", title: "Cart", src: "${cart}", action: "taps Check out" },
  { id: "pay", title: "Payment", src: "${pay}", next: [{ to: "done", label: "card accepted" }, { to: "declined", label: "card declined" }] },
  { id: "done", title: "Order placed", src: "${done}", next: null },
  { id: "declined", title: "Card declined", src: "${declined}", next: { to: "pay", label: "taps Try again" } },
]} />
</Card>`,
    aliases: ["UserFlow", "ScreenshotFlow", "UserJourney", "ClickThrough"],
    heavy: true,
  }),
  component({
    name: "MotionCurve",
    group: "Design",
    summary: "Easing and spring curves moving the same shape side by side, to feel the difference, with Replay, sliders, and code for CSS, Motion and SwiftUI. Picks one in an iris_ask.",
    props: {
      curves: p.any(
        '(string | {label, easing, duration?, note?} | {label, stiffness, damping, mass?} | {label, duration, bounce})[]. A string is a CSS name ("ease-out") or "cubic-bezier(0.2, 0, 0, 1)"; duration in ms',
        { required: true },
      ),
      bind: p.bind("Optional state: the picked curve, or the tuned one when there is one curve. Holds {value: label, type, easing and duration, or stiffness, damping and mass}; start it as null or a label", { required: false }),
      tune: p.bool("Sliders for the selected curve; on for one bound curve", { def: false }),
      code: p.bool("Show the code", { def: true }),
      label: p.str("What is being picked"),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="How the sheet should open" icon="spline">
<MotionCurve curves={[
  { label: "Standard", easing: "cubic-bezier(0.2, 0, 0, 1)", duration: 400 },
  { label: "Snappy", stiffness: 420, damping: 34 },
  { label: "Playful", duration: 500, bounce: 0.35 },
]} />
</Card>`,
    aliases: ["EasingCurve", "Easing", "SpringCurve", "MotionPreview"],
    heavy: true,
  }),
  component({
    name: "QrCode",
    group: "Content",
    summary: "A link or text as a QR code to scan with a phone, with the link written out and a Copy button.",
    props: {
      url: p.str("The link: https, http, mailto, tel, sms or geo. An address the phone can reach, never localhost"),
      text: p.str("Or any text, e.g. a pairing code; it is never treated as a link"),
      level: p.oneOf(["L", "M", "Q", "H"], "Error correction: higher survives more damage and is denser", { def: "M" }),
      title: p.str("Caption"),
      caption: p.str("A line under the title"),
    },
    children: "none",
    example: `<Card title="Try it on your phone" icon="smartphone">
<QrCode url="https://example.com/preview/orders" caption="Point the camera at the code" />
</Card>`,
    aliases: ["QR", "QrLink", "Barcode"],
    heavy: true,
  }),
];
