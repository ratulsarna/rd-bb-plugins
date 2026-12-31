// Modified for Ratul's Iris fork. See NOTICE.
import { BB_SOURCES } from "./bb-data";
// Everything agents are told about Iris, generated from the catalog so the
// prompt, the validator and the renderers can never disagree. Kept small on
// purpose, since every session pays for it: the rules, the most used
// components with what each prop takes, the rest that cards use with their prop
// names, and a keyword search for everything else. Types, meanings and examples
// load on demand through iris_docs and iris_examples. Each section stays under
// 4,096 characters, so none crowds out the rest.

import { CATALOG, GROUPS, type ComponentSpec, type PropSpec } from "./catalog";
import { reactGuide } from "./react-kit";
import { RECIPES_FAMILY, recipesText } from "./recipes";

export const SECTION_LIMIT = 4096;

export type Stance = "eager" | "balanced";

export function mainInstructions(stance: Stance): string {
  const when = stance === "eager"
    ? "Use cards for numbers, comparisons, plans, results and next steps."
    : "Use a card when interaction or a visual helps. Keep short answers in prose.";
  return `# Iris
BB renders \`\`\`iris fences as live UI. ${when} Put cards in the final message. State the conclusion once and let the card show the evidence.

## Syntax: JSX
- Tags are components: <Card title="Tests">...</Card>. Strings in quotes, the rest in braces: value={486} onClick={() => ...}.
- <state seats={10} /> declares values inputs change; <let total={seats * 29} /> derives values. Inputs bind by name: <Slider bind="seats" />.
- Expressions are JavaScript (arrows, ternaries, template strings, JSX inside): {rows.map((r) => <Item title={r.name} />)}. Put spaces around < and >.
- Helpers: fmt(x, "usd"|"percent"|"ms"|"bytes"|"duration"|"compact"|"date"), round(x, d), sum(list, key), avg, median, sortBy(list, key, "desc"), groupBy, countBy, unique, range(n), plural(n, "test").
- Files: load("$BB_THREAD_STORAGE/tests.json") reads JSON, JSONL, CSV or TSV from the workspace or thread storage; {raw: true} gives text, {fallback: x} gives x on failure. load("plugin:<id>/<name>") reads a bb plugin's data; load("bb:thread") and other bb: sources read bb's live data (iris_docs(["bb"])).
- Handlers assign state (onClick={() => count += 1}) or act: insert(text) appends to this thread’s draft, send(text) sends the given text directly, copy(text), openFile(path, line), openUrl(url), explain(topic).
- Text between tags is Markdown; Mermaid, code, diffs, logs and traces go verbatim inside them.

## Rules
- One Card per idea. <Card state="live"> re-reads its load() files every 2 s (plugin: 10 s) for running jobs. A card you keep rewriting: save it to a file, then ::iris{file="$BB_THREAD_STORAGE/status.iris"} on its own line follows it; iris_pin keeps one beside the chat.
- Use iris_status for a requested progress card.
- Fit the component to the data; Table is the fallback. Before/after values: Delta. Checks: Acceptance. Review notes: Findings. Colors: Swatches. Options to pick: Variants. Shots by device or theme: Screens. Before/after shots: Compare.
- TeX math goes in <Math> ($inline$, $$display$$), never in Text or code.
- Never retype data a file holds: save tool output to $BB_THREAD_STORAGE and load() it.
- Show only facts you have: no invented severities, statuses, tones or numbers, and no fact twice in a card.
- A question you need answered goes through ask mode (iris_ask for a rich pick). Choices and FollowUps only offer optional next steps after an answer.
- \`\`\`iris-react holds a TSX module whose default export is a React component, for apps with real logic (games, simulators, editors): sandboxed, no fetch or external dependencies. Import from "react", "lucide-react" (icons) and "iris" (the kit: iris_docs(["React"])).
- \`\`\`iris-app holds a full HTML page for canvas, WebGL and custom visuals: sandboxed, no fetch or external dependencies, theme CSS vars (--background --foreground --primary --border --iris-1..8), window.iris.insert/send/copy. For visual updates in either app, const stop = window.iris.every(ms, now => draw(now)).
- For HTML with external assets or a Markdown file, use the iris-preview skill. Previews have network access, no Iris actions.
- Call iris_docs for a component new in this thread. Run iris_check before sending a block with load(), inputs or anything unusual, and on any iris-react app.

## Example
\`\`\`iris
<state seats={10} plan="Pro" />
<let price={(plan == "Pro" ? 29 : 12) * seats} />
<Card title="Estimate">
  <Row>
    <Segmented bind="plan" options={["Basic", "Pro"]} />
    <Slider bind="seats" min={1} max={50} label="Seats" />
  </Row>
  <Metric label="Per month" value={price} format="usd" />
</Card>
\`\`\``;
}

/** What iris_ask carries: when to ask with a picker and how it answers. */
export const ASK_INSTRUCTIONS =
  "# iris_ask\nA waiting picker for rich answers. Pass `source` (Iris markup: <state> per answer, inputs bound to them, then <Submit />), `react` (an iris-react module that calls iris.submit(value) from a click) or `html` (a full page that calls window.iris.submit(value)). Prefer `source`: it draws natively in every bb client, the phone app too; `react` and `html` need a sandboxed frame some clients lack. It returns the submitted JSON, or a cancellation. Keep it to one decision. Pickers that fit: Variants for designs to compare, Rank for an order, MarkUp to point at an image, DocReview for a spec, ColorInput for a color, Decision for weighing options. Example source: <state pick=\"B\" note=\"\" />\\n<Radio bind=\"pick\" label=\"Which layout?\" options={[{ value: \"A\", label: \"Sidebar\" }, { value: \"B\", label: \"Tabs\", detail: \"Recommended\" }]} />\\n<TextArea bind=\"note\" label=\"Anything to change?\" />\\n<Submit />";

export const CODE_WORK_INSTRUCTIONS = `# Iris for code work
Show tool output through its Iris component, loading the file the tool saved in $BB_THREAD_STORAGE:
- tests: vitest run --reporter=json --outputFile=$BB_THREAD_STORAGE/tests.json (or jest, JUnit XML), then <Tests results={load("$BB_THREAD_STORAGE/tests.json")} />
- a build or command log: cmd > $BB_THREAD_STORAGE/build.log 2>&1, then <Logs text={load("$BB_THREAD_STORAGE/build.log", {raw: true})} command="npm run build" exit={2} />
- lint or type errors: eslint -f json, tsc --noEmit --pretty false, SARIF, ruff check --output-format json, then <Findings items={load(...)} /> (tsc output loads with {raw: true})
- coverage: <Coverage report={load(".../lcov.info", {raw: true})} />; before and after timings: <Benchmark results={[{name, before, after}]} />; an error with a stack: <StackTrace trace={...} />; crash groups: <Crashes groups={...} />
- code: <Snippet path="src/a.ts" from={10} to={40} />, never pasted; a change you describe: <Diff path="src/a.ts">unified patch</Diff>
- a CI run: gh run view <id> --json name,displayTitle,status,conclusion,jobs,url > $BB_THREAD_STORAGE/run.json, then <Pipeline run={load("$BB_THREAD_STORAGE/run.json")} />; a job's results over time: gh run list --json, then <RunHistory runs={load(...)} />
- a long job, live: <LiveLog file="$BB_THREAD_STORAGE/job.log" command="cmd" />; its progress: have it rewrite $BB_THREAD_STORAGE/progress.json as {"done": 412, "total": 640, "label": "Tests", "eta": 95} (seconds), then <LiveProgress file=... />
- big query results or CSVs: <DataGrid rows={load("$BB_THREAD_STORAGE/q.csv")} />
- a release in flight: keep $BB_THREAD_STORAGE/release.json current (version, build, checks, blockers), then <Release file=... />
Tests or a build that fully passed need one sentence and no block.

These read bb live, no props needed:
- this checkout: <Changes /> (target="uncommitted" or a sha, paths={["src/"]}), <Commits />, <PullRequest />, <DiffReview /> to comment on; the project's: <PullRequests /> (what blocks each), <Environments />, <GitGraph />
- since the person last looked: <CatchUp />; all that waits on them: <Inbox />; subthreads: <Threads /> (ids={[...]}), when each worked or waited: <ThreadTimeline />; plan quota: <UsageLimits />; <Machines />

Also made for one job (read their docs): Claims, statements you checked, each with a verdict; Sources, pages and files an answer rests on; ActionLog, what you changed outside the repo and its undo; Command, one the person should run themselves; AppPreview, a web app running on localhost; Tradeoffs, options compared in words; WorkGraph, tasks that wait on each other; ScreenFlow, the path through an app's screens; EnvCheck, settings set where; Treemap, what takes space.`;

/**
 * Components the code-work section teaches by use. The index leaves them out: listing them twice
 * is what a session would pay for. Tests hold each to an actual mention there.
 */
export const TAUGHT: ReadonlySet<string> = new Set([
  "Coverage", "Benchmark", "StackTrace", "Crashes", "Pipeline", "RunHistory", "LiveLog", "LiveProgress", "Release", "Changes", "Commits", "PullRequest", "DiffReview", "PullRequests",
  "Environments", "GitGraph", "CatchUp", "Inbox", "Threads", "ThreadTimeline", "UsageLimits", "Machines", "Claims", "Sources", "ActionLog", "Command", "AppPreview", "Tradeoffs", "WorkGraph",
  "ScreenFlow", "EnvCheck", "Treemap",
]);

function propLine(name: string, p: PropSpec): string {
  const type = p.values ? p.values.join("|") : p.type === "list" || p.type === "object" ? (p.shape ?? p.type) : p.type === "handler" ? "() => ..." : p.type === "state" ? '"stateName"' : p.type === "element" ? "<element/>" : p.type === "format" ? "format" : p.type;
  return `${name}${p.required ? "*" : ""}: ${type}${p.def !== undefined ? ` = ${JSON.stringify(p.def)}` : ""}. ${p.doc}`;
}

export function componentReference(c: ComponentSpec): string {
  const kids = c.children === "none" ? "" : c.children === "raw" ? " [verbatim content]" : c.children === "nodes" ? " [children]" : c.children === "markdown" ? " [markdown]" : " [text]";
  const props = Object.entries(c.props).map(([n, p]) => propLine(n, p));
  return `<${c.name}>${kids} ${c.summary}${props.length ? `\n  ${props.join("\n  ")}` : ""}`;
}

export interface IndexSection {
  /** What this part of the index holds. */
  part: "detailed" | "families";
  groups: string[];
  text: string;
}

/**
 * Components left out of the always-on index: none of them has shown up in real cards, and none
 * is a picker input or named by the instructions. They stay documented and usable; agents find
 * them with iris_docs({query}). A new component joins the index on its own, as one name in its
 * family's line; take one out of this list once cards start using it.
 */
export const SEARCH_ONLY: ReadonlySet<string> = new Set([
  "Icon", "Empty", "Json", "Sparkline", "Heatmap", "CalendarHeatmap", "EvalReport", "AgentTrace", "ContextMeter", "ToolCall",
  "Flamegraph", "Bisect", "BlastRadius", "TestHistory", "Roadmap", "Calendar", "Rating", "Hotspots", "Map", "PhotoSearch",
  "DeviceFrame", "TypeSpecimen", "Annotate", "ThemePreview", "Flashcards", "Walkthrough", "Timer", "Shader", "Sheet", "HttpExchange",
  "Waterfall", "ErDiagram", "QueryPlan", "SchemaDiff", "Redline", "Whiteboard", "StringsTable", "FileTree", "AssetGallery", "PdfViewer",
  "FontPreview", "Cells", "TimeZones", "Cron", "DateDiff", "AccessibilityAudit", "GeoHeatmap", "Forecast",
  "Automations", "Distribution", "MotionCurve", "QrCode", "ApiExplorer", "FunctionPlot", "Scene", "Quiz", "VideoCompare", "AudioPlayer", "TerminalReplay", "DevServers",
]);

/** What the search-only components cover, so an agent knows to search. */
const SEARCH_TOPICS = "maps, spreadsheets, notebooks, PDFs, flame graphs, traces, schemas, OpenAPI, calendars, time zones, scheduled jobs, histograms, easing curves, QR codes, 3D, quizzes";

/**
 * Rarely used components whose props need iris_docs before use anyway: the index names them
 * without their props.
 */
export const NAME_ONLY: ReadonlySet<string> = new Set(["CodeTour", "Budget", "Estimate", "CompareGrid", "DecisionLog", "ReleaseSummary", "VideoPlayer"]);

/**
 * The components agents use most, with what each prop takes, so writing one needs no lookup.
 * Every prop is listed (tests hold this to the catalog); the hint says what the prop takes.
 * Defaults and value lists come from the catalog.
 */
export const DETAILED: Record<string, Record<string, string>> = {
  Card: { title: "", subtitle: "", icon: "Lucide name", status: "short text, top right", state: "live re-reads its load() files every 2 s", tone: "", footer: "<element/>: notes, buttons", source: "the data's origin, shown in the footer" },
  Table: {
    rows: "objects, or lists with columns",
    columns: "keys, or {key, label, format, align, width, tone: (v, row) => tone, render: (v, row) => <el/>}",
    search: "filter box",
    sort: '"key", or "-key" descending',
    pageSize: "",
    dense: "",
    onRowClick: "(row) => openFile(row.file)",
    bind: "state for the clicked row",
    fit: "false keeps a Table that reads as checks or before and after",
  },
  List: { items: "{title, detail, icon, value, tone, badge, onClick}, or Item children", numbered: "real sequences only", divided: "" },
  Metric: { label: "", value: "", format: "", unit: 'e.g. "tests"', delta: "change, with an arrow", deltaFormat: "", better: "which way is good", note: "line under the value", trend: "number[] for a sparkline", tone: "" },
  KeyValue: { items: "{label: value}, [label, value] pairs, or {label, value, tone, format}", columns: "pairs per row" },
  Tabs: { bind: "state with the open tab's label; children are Tab(label* icon badge)" },
  Image: { src: "path or https URL", alt: "", caption: "", width: "max px", fit: "" },
  Acceptance: {
    criteria: "{name, status: passed|failed|blocked|untested|claimed, note, evidence: a path, path:line or URL}; a matrix adds cells: {[column]: status or {status, note, evidence}}",
    columns: 'e.g. ["iPhone", "Mac"]',
    title: "",
  },
  Findings: { items: "a loaded eslint, tsc, SARIF or ruff report, or {severity: critical|high|medium|low|info, title, file, line, detail, fix, status: open|fixed|rejected}", title: "" },
  Tests: { results: "a loaded vitest, jest, JUnit or Swift report, or {name, status: passed|failed|skipped, message, file, line, duration}", passed: "", failed: "", skipped: "totals when results lists only some", show: "", title: "" },
  Delta: { rows: "{label, before, after, better: up|down|none, format}", better: "for rows that don't say", format: "ms, bytes, percent, usd...", from: "", to: "", title: "" },
  Compare: { images: "reference first; paths, URLs or {src, label}", mode: "", threshold: "diff sensitivity, 0 to 255", title: "" },
  Gallery: { images: "paths, URLs or {src, caption, alt}; up to 60", columns: "", aspect: "", title: "", fit: "false keeps device shots a grid" },
  Screens: { shots: "{screen, column, src, caption, status}: a row per screen, a column per device, theme or locale", columns: "column order", title: "" },
};

/** One prop as the detailed index shows it: name, * if required, default and values, then the hint. */
function detailProp(name: string, p: PropSpec, hint: string): string {
  const def = p.def === undefined ? "" : typeof p.def === "string" ? `"${p.def}"` : String(p.def);
  const values = p.values && name !== "tone" ? (p.def === undefined ? p.values : [p.def, ...p.values.filter((v) => v !== p.def)]).join("|") : "";
  const shown = values ? (p.def === undefined ? `: ${values}` : `=${values}`) : def ? `=${def}` : "";
  return `${name}${p.required ? "*" : ""}${shown}${hint ? ` (${hint})` : ""}`;
}

/** A detailed component's index line: every prop with what it takes. */
export function detailLine(name: string): string {
  const c = CATALOG.find((x) => x.name === name);
  if (!c) throw new Error(`${name} is not a component`);
  const hints = DETAILED[name] ?? {};
  return `- ${name}: ${Object.entries(c.props).map(([n, p]) => detailProp(n, p, hints[n] ?? "")).join("; ")}`;
}

/** One family's line: each indexed component with its prop names, * marking required ones. */
function indexLine(group: string): string {
  const cs = CATALOG.filter((c) => c.group === group && !SEARCH_ONLY.has(c.name) && !TAUGHT.has(c.name) && !(c.name in DETAILED));
  const entry = (c: ComponentSpec) => (NAME_ONLY.has(c.name) ? c.name : `${c.name}(${Object.entries(c.props).map(([n, p]) => n + (p.required ? "*" : "")).join(" ")})`);
  return cs.length ? `${group}: ${cs.map(entry).join(" ")}` : "";
}

/**
 * The always-on component index, in two parts under the per-section cap: the most used components
 * with what each prop takes, then every other component cards use, by family, with prop names.
 * Components no card has used are left to search. A new component adds one name to its family's line.
 */
export function indexSections(): IndexSection[] {
  const detailed = Object.keys(DETAILED);
  const lines = GROUPS.map((group) => ({ group, line: indexLine(group) })).filter((l) => l.line);
  const searchOnly = CATALOG.filter((c) => SEARCH_ONLY.has(c.name)).length;
  const sections: IndexSection[] = [
    {
      part: "detailed",
      groups: [...new Set(detailed.map((n) => CATALOG.find((c) => c.name === n)?.group ?? ""))],
      text: `# Iris components\n* = required; tone is always neutral|info|good|warn|bad. The most used, with what each prop takes:\n${detailed.map(detailLine).join("\n")}\n`,
    },
    {
      part: "families",
      groups: lines.map((l) => l.group),
      text: `# More Iris components\nBy family, with prop names (a bare name: read its docs first). iris_docs(["Chart"]) gives types, meanings and an example; iris_examples(["Planning"]) a family's examples, ["Recipes"] patterns that combine them.\n${lines.map((l) => `${l.line}\n`).join("")}${searchOnly} more by keyword (${SEARCH_TOPICS}): iris_docs({query: "map"}).\n`,
    },
  ];
  for (const s of sections) if (s.text.length > SECTION_LIMIT) throw new Error(`the ${s.part} index is ${s.text.length} characters, over the ${SECTION_LIMIT} cap`);
  return sections;
}

/** Everything a thread a person reads learns, in the order bb gives it: rules, index, code work, iris_ask. */
export function fullInstructions(stance: Stance): string {
  if (stance === "balanced") return mainInstructions(stance) + '\nUse iris_docs with a query to find components or ["Index"] for the catalog. iris_ask waits for a choice. Use a bound input and <Submit />.';
  return [mainInstructions(stance), ...indexSections().map((s) => s.text), CODE_WORK_INSTRUCTIONS, ASK_INSTRUCTIONS].join("\n\n");
}

/** Components a report shows its proof with, in the order the report rules name them. */
export const REPORT_COMPONENTS = ["Acceptance", "Image", "Gallery", "Screens", "Compare", "Tests", "Delta", "Table"];

/**
 * What a visible worker thread learns: the person opens it to read the proof, so its report shows
 * checks, screenshots, tests and numbers as cards. Only iris_check and iris_docs come with it.
 */
export function reportInstructions(): string {
  return `# Iris: your report's proof as cards
This chat draws \`\`\`iris blocks as live cards; the person opens this thread to read your proof. In your final reply, after a first sentence with the verdict, put one block: <Card title="...">, then
- checks and their results: Acceptance, never a "check | result" table
- screenshots: Image, Gallery for a set, Screens by device or theme, Compare for before and after; never a bare file link
- test results: Tests over the runner's report
- before and after numbers: Delta
- other rows: Table.
A one-line result with nothing to prove needs no card. JSX syntax: strings in quotes, the rest in braces. load("$BB_THREAD_STORAGE/tests.json") reads a saved file; never retype one. Show only facts you have. Run iris_check before sending a block with load(); iris_docs(["Name"]) gives any component.
* = required:
${REPORT_COMPONENTS.map(detailLine).join("\n")}
Example:
\`\`\`iris
<Card title="Settings screen">
  <Acceptance criteria={[{ name: "Builds", status: "passed", evidence: "$BB_THREAD_STORAGE/build.log" }, { name: "Dark mode", status: "failed", note: "Header too faint" }]} />
  <Screens shots={[{ screen: "Settings", column: "Dark", src: "$BB_THREAD_STORAGE/dark.png", status: "failed" }]} />
</Card>
\`\`\``;
}

export interface ReferenceSection {
  /** Tool that carries this section. */
  tool: string;
  groups: string[];
  text: string;
}

/** Packs the component reference into sections under the per-section cap. */
export function referenceSections(): ReferenceSection[] {
  const sections: ReferenceSection[] = [];
  let cur: ReferenceSection | null = null;
  const header = (groups: string[]) => `# Iris components: ${groups.join(", ")}\n(* marks a required prop)\n`;
  for (const g of GROUPS) {
    for (const c of CATALOG.filter((x) => x.group === g)) {
      const entry = componentReference(c);
      const groups: string[] = cur ? (cur.groups.includes(g) ? cur.groups : [...cur.groups, g]) : [g];
      const body: string = cur ? `${cur.text.slice(cur.text.indexOf("\n", cur.text.indexOf("\n") + 1) + 1)}\n${entry}` : entry;
      const text: string = header(groups) + body;
      if (cur && text.length <= SECTION_LIMIT) {
        cur.groups = groups;
        cur.text = text;
      } else {
        cur = { tool: "", groups: [g], text: header([g]) + entry };
        sections.push(cur);
      }
    }
  }
  // A family too big for one section continues in the next, which gets a numbered name of its own.
  const seen = new Map<string, number>();
  sections.forEach((s, k) => {
    const base = k === 0 ? "iris_docs" : `iris_examples_${s.groups[0].toLowerCase()}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    s.tool = n === 1 ? base : `${base}_${n}`;
  });
  return sections;
}

/** The bb: live data sources and what each returns. */
export function bbDataGuide(): string {
  return [
    "# bb live data: load(\"bb:<source>\")",
    "bb's own data, read by Iris for the card's thread and re-read every 2 s inside <Card state=\"live\">. Draw it with any component.",
    ...BB_SOURCES.map((s) => `- bb:${s.name}: ${s.summary}`),
    "Example:",
    "```iris",
    "<let t={load(\"bb:thread\")} />",
    "<let kids={load(\"bb:threads?usage=1\")} />",
    "<Card title=\"This session\" state=\"live\">",
    "  <Row>",
    "    <Gauge label=\"Context\" value={t.context ? t.context.percent : 0} format=\"percent\" />",
    "    <Metric label=\"Waiting on you\" value={kids.filter((k) => k.waitingOnYou).length} />",
    "  </Row>",
    "  <Table rows={kids} columns={[\"title\", \"status\", {key: \"waitingOnYou\", label: \"Needs you\"}]} />",
    "</Card>",
    "```",
  ].join("\n");
}

export function docsFor(names: string[]): string {
  const out: string[] = [];
  for (const raw of names) {
    if (raw.trim().toLowerCase() === "index") {
      out.push(...GROUPS.map((group) => `${group}: ${CATALOG.filter((c) => c.group === group).map((c) => c.name).join(" ")}`));
      continue;
    }
    if (/^(react|iris-react|react apps?)$/i.test(raw.trim())) {
      out.push(reactGuide());
      continue;
    }
    if (/^(bb|bb:|bb data|live data)$/i.test(raw.trim())) {
      out.push(bbDataGuide());
      continue;
    }
    const c = CATALOG.find((x) => x.name.toLowerCase() === raw.toLowerCase() || (x.aliases ?? []).some((a) => a.toLowerCase() === raw.toLowerCase()));
    if (!c) {
      const near = searchComponents(raw).slice(0, 6);
      out.push(
        near.length
          ? `${raw}: not an Iris component name. Closest by keyword: ${near.map((x) => `${x.name} (${x.summary.split(". ")[0].replace(/\.$/, "")})`).join("; ")}. iris_docs with a name gives its props`
          : `${raw}: not an Iris component. Components: ${CATALOG.map((x) => x.name).join(", ")}; "React" gives the iris-react guide`,
      );
      continue;
    }
    out.push(`${componentReference(c)}\nExample:\n\`\`\`iris\n${c.example}\n\`\`\``);
  }
  return out.join("\n\n");
}

const STOP = new Set(["a", "an", "and", "the", "of", "for", "to", "in", "on", "with", "or", "by", "as", "is", "it", "show", "shows", "card", "component", "components", "iris"]);
const words = (t: string) => t.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const NAMES = new Set(CATALOG.flatMap((c) => [c.name, ...(c.aliases ?? [])]).map((n) => n.toLowerCase()));

interface SearchEntry {
  c: ComponentSpec;
  order: number;
  names: Set<string>;
  ownWords: string[];
  nameWords: string[];
  group: string;
  summary: string[];
  props: Set<string>;
  docs: string[];
}

let searchIndex: SearchEntry[] | null = null;

/** Every component's searchable words, built once on the first search: the catalog never changes at run time. */
function searchEntries(): SearchEntry[] {
  if (searchIndex) return searchIndex;
  // Compound names split at their capitals (GeoHeatmap: geo, heatmap) before lowercasing.
  const split = (n: string) => words(n.replace(/([a-z0-9])([A-Z])/g, "$1 $2"));
  const unique = (list: string[]) => [...new Set(list)];
  searchIndex = CATALOG.map((c, order) => {
    const raw = [c.name, ...(c.aliases ?? [])];
    return {
      c,
      order,
      names: new Set(raw.map((n) => n.toLowerCase())),
      ownWords: unique(split(c.name)),
      nameWords: unique(raw.flatMap(split)),
      group: c.group.toLowerCase(),
      summary: unique(words(c.summary)),
      props: new Set(Object.keys(c.props).map((n) => n.toLowerCase())),
      docs: unique(Object.values(c.props).flatMap((p) => words(p.doc))),
    };
  });
  return searchIndex;
}

/**
 * Components ranked by how well they match a keyword query: name and aliases first, then the
 * family and summary, then prop names and docs. Every component is searchable, indexed or not.
 */
export function searchComponents(query: string): ComponentSpec[] {
  // A stop word that is the whole query ("card") still counts; a one-character term only as a name ("P").
  const all = words(query);
  const terms = [...new Set(all.length === 1 ? all : all.filter((w) => !STOP.has(w)))].filter((w) => w.length > 1 || NAMES.has(w));
  if (!terms.length) return [];
  // A term matches a word that starts with it (map: maps), or that it starts with (maps: map).
  const hit = (term: string, list: string[]) => list.some((w) => w.startsWith(term) || (term.length > 3 && w.length > 2 && term.startsWith(w)));
  const scored: { e: SearchEntry; score: number }[] = [];
  for (const e of searchEntries()) {
    let score = 0;
    let matched = 0;
    for (const t of terms) {
      // A word of the component's own name beats one of an alias.
      const s = e.names.has(t) ? 12 : hit(t, e.ownWords) ? 9 : hit(t, e.nameWords) ? 8 : e.group === t ? 5 : hit(t, e.summary) ? 3 : e.props.has(t) ? 2 : hit(t, e.docs) ? 1 : 0;
      if (s) matched++;
      score += s;
    }
    // Matching more of the query beats matching one word strongly.
    if (score > 0) scored.push({ e, score: score + (terms.length > 1 ? matched * 4 : 0) });
  }
  return scored.sort((a, b) => b.score - a.score || a.e.order - b.e.order).map((x) => x.e.c);
}

/** iris_docs({query}): the best matches with their props, an example for the first, and the next few by name. */
export function docsSearch(query: string): string {
  const found = searchComponents(query);
  if (!found.length) return `Nothing matches "${query}". Components: ${CATALOG.map((x) => x.name).join(", ")}`;
  const [first, ...rest] = found.slice(0, 4);
  const more = found.slice(4, 10);
  return [
    `Components for "${query}":`,
    `${componentReference(first)}\nExample:\n\`\`\`iris\n${first.example}\n\`\`\``,
    ...rest.map(componentReference),
    ...(more.length ? [`Also: ${more.map((c) => c.name).join(", ")}. iris_docs(["Name"]) gives any of them.`] : []),
  ].join("\n\n");
}

export function examplesForGroups(groups: string[]): string {
  const examples = CATALOG.filter((c) => groups.includes(c.group))
    .map((c) => `${c.name}:\n\`\`\`iris\n${c.example}\n\`\`\``)
    .join("\n\n");
  return groups.includes(RECIPES_FAMILY) ? [examples, `# Recipes\n${recipesText()}`].filter(Boolean).join("\n\n") : examples;
}

/** What iris_examples takes: every component family, then the recipes. */
export function exampleFamilies(): string[] {
  return [...GROUPS.filter((g) => CATALOG.some((c) => c.group === g)), RECIPES_FAMILY];
}
