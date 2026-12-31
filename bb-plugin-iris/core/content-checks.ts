// Checks on what a component's data says, beyond prop types: a quiz answer
// that points past its options, a scene object with an unknown type. check()
// reports these so the agent fixes them before the person sees a gap.
import { normalizeScene } from "./graphics";
import { normalizeCards, normalizeQuiz, normalizeSteps } from "./learn";
import { isPendingValue } from "./evaluate";
import { normalizeTour } from "./tour";
import { parseCast } from "./terminal";
import { normalizeProcesses } from "./devservers";
import { redlineProblems } from "./redline";
import { normalizeBoard } from "./board";
import { readStrings } from "./l10n";
import { cellProblems } from "./compute";
import { businessSpan, cronProblems, normalizeZones, parseDay, readHolidays, readHour } from "./time";
import { normalizeRelease } from "./release";
import { SUMMARY_PROPS, normalizeReleaseSummary } from "./release-summary";
import { normalizeProposals } from "./proposals";
import { readAudit } from "./a11y";
import { readGeo } from "./geo";
import { normalizeKanban } from "./kanban";
import { normalizeBudget } from "./budget";
import { forecast } from "./forecast";
import { normalizeSheet } from "./sheet";
import { parseProfile } from "./flame";
import { schemaDiff } from "./schemadiff";
import { parseSchema } from "./schema";
import { normalizePlan } from "./queryplan";
import { normalizeExchange, normalizeWaterfall } from "./http";
import { evalReport } from "./evalreport";
import { normalizeTrace } from "./trace";
import { bisectState } from "./bisect";
import { blastRadius } from "./blast";
import { testHistory } from "./testhistory";
import { normalizeDecisions } from "./decisions";
import { readTheme } from "./themepreview";
import { readContext } from "./context";
import { normalizePairs } from "./compare";
import { readAutomations } from "./automations";
import { readCatchItems, readSince } from "./catchup";
import { readInbox } from "./inbox";
import { readPullRequests } from "./pullrequests";
import { normalizeClaims } from "./claims";
import { runHistory } from "./runhistory";
import { distribution } from "./distribution";
import { sourceProblems } from "./sources";
import { normalizeTradeoffs } from "./tradeoffs";
import { normalizeUsage } from "./usage-limits";
import { normalizeMachines } from "./machines";
import { normalizeLanes } from "./thread-timeline";
import { commandProblems } from "./command";
import { normalizeLog } from "./action-log";
import { normalizeWork } from "./workgraph";
import { normalizeSizes } from "./treemap";
import { parseDiff } from "./diffreview";
import { normalizeGraph } from "./gitgraph";
import { readApi } from "./openapi";
import { readEnv } from "./envcheck";
import { readCrashes } from "./crashes";
import { previewProblems } from "./preview";
import { readFlow } from "./screenflow";
import { readCurves } from "./motion";
import { qrProblems } from "./qr";
import { normalizeChapters, normalizeNotes, normalizeTranscript } from "./players";

/** props are the evaluated props; text is what is written between a raw, text or markdown component's tags. */
type ContentCheck = (props: Record<string, unknown>, text?: string) => string[];

const when = (key: string, fn: (v: unknown) => string[]): ContentCheck => (props) => (props[key] === undefined || isPendingValue(props[key]) ? [] : fn(props[key]));

/** Some of these props given and none of them still loading: the data is all there to check. */
const ready = (props: Record<string, unknown>, keys: string[]) => keys.some((k) => props[k] !== undefined) && !keys.some((k) => isPendingValue(props[k]) || (Array.isArray(props[k]) && (props[k] as unknown[]).some(isPendingValue)));

/**
 * What a view says when it shows only part of the data (the first 2,000 rows, the busiest
 * thread): worth a warning, never an error.
 */
const NOTICE = /^(showing |shows the first |stopped after |the trace has |stacks deeper than |frames thinner than |spans nested deeper than |bb has no context reading|only skipped commits)/;
export const isNotice = (problem: string): boolean => NOTICE.test(problem);

export const CONTENT_CHECKS: Record<string, ContentCheck> = {
  WorkGraph: (props) => (props.tasks === undefined || isPendingValue(props.tasks) || (Array.isArray(props.tasks) && props.tasks.some(isPendingValue)) ? [] : normalizeWork(props.tasks, typeof props.unit === "string" ? props.unit : undefined).problems),
  Treemap: when("sizes", (v) => normalizeSizes(v).problems),
  DiffReview: (props, text) => {
    const patch = props.patch !== undefined ? props.patch : text?.trim() ? text : undefined;
    return typeof patch === "string" && patch.trim() ? parseDiff(patch).problems : [];
  },
  GitGraph: (props) => (props.commits === undefined || isPendingValue(props.commits) ? [] : normalizeGraph(props.commits, { base: typeof props.base === "string" ? props.base : undefined }).problems),
  ApiExplorer: when("spec", (v) => readApi(v).problems),
  Quiz: when("questions", (v) => normalizeQuiz(v).problems),
  Flashcards: when("cards", (v) => normalizeCards(v).problems),
  Walkthrough: when("steps", (v) => normalizeSteps(v).problems),
  Scene: when("objects", (v) => normalizeScene(v).problems),
  CodeTour: when("steps", (v) => normalizeTour(v).problems),
  Redline: (props) => redlineProblems(isPendingValue(props.before) ? undefined : props.before, isPendingValue(props.after) ? undefined : props.after),
  TerminalReplay: when("cast", (v) => parseCast(v).problems),
  DevServers: when("processes", (v) => normalizeProcesses(v).problems),
  Whiteboard: (props) => (isPendingValue(props.items) || isPendingValue(props.arrows) ? [] : normalizeBoard(props.items, props.arrows).problems),
  StringsTable: (props) => {
    const v = props.strings;
    if (v === undefined || isPendingValue(v) || (v && typeof v === "object" && Object.values(v).some(isPendingValue))) return [];
    const locales = Array.isArray(props.locales) ? props.locales.map(String) : undefined;
    return readStrings(v, { source: typeof props.source === "string" ? props.source : undefined, locales }).problems;
  },
  Cells: when("cells", cellProblems),
  TimeZones: (props) => {
    if (isPendingValue(props.zones)) return [];
    const out = normalizeZones(props.zones, props.hours).problems;
    if (props.at !== undefined && readHour(props.at) === null) out.push(`at "${String(props.at)}" is not a time (use "15:00" or 15)`);
    if (props.date !== undefined && !parseDay(props.date)) out.push(`date "${String(props.date)}" is not a date (YYYY-MM-DD)`);
    return out;
  },
  Cron: (props) => cronProblems(props.expr, props.tz),
  DateDiff: (props) => {
    if ([props.from, props.to, props.holidays].some(isPendingValue)) return [];
    const { list, problems } = readHolidays(props.holidays);
    try {
      businessSpan(String(props.from ?? ""), String(props.to ?? ""), { holidays: list });
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
    return problems;
  },
  Release: when("release", (v) => normalizeRelease(v).problems),
  // The props as given; a file may fill the rest, so a card with one is checked only for what it says.
  ReleaseSummary: (props) => {
    if (SUMMARY_PROPS.some((k) => isPendingValue(props[k]))) return [];
    const inline = Object.fromEntries(SUMMARY_PROPS.filter((k) => props[k] !== undefined).map((k) => [k, props[k]]));
    if (!Object.keys(inline).length) return [];
    const problems = normalizeReleaseSummary(inline).problems;
    return props.file === undefined ? problems : problems.filter((p) => !/needs a name, version or headline/.test(p));
  },
  Proposals: when("items", (v) => (Array.isArray(v) && v.some(isPendingValue) ? [] : normalizeProposals(v).problems)),
  AccessibilityAudit: when("report", (v) => readAudit(v).problems),
  GeoHeatmap: (props) => (props.data === undefined || isPendingValue(props.data) ? [] : readGeo(props.data, props).problems),
  Board: (props) => (isPendingValue(props.items) ? [] : normalizeKanban(props.items, isPendingValue(props.columns) ? undefined : props.columns).problems),
  Budget: (props) => (props.file !== undefined || [props.lines, props.points, props.by].some(isPendingValue) ? [] : normalizeBudget(props.lines, props).problems),
  Forecast: (props) => ([props.points, props.dates].some(isPendingValue) ? [] : forecast(props).problems),
  Sheet: (props) => (props.rows === undefined || isPendingValue(props.rows) || isPendingValue(props.columns) ? [] : normalizeSheet(props.rows, props.columns).problems),
  Flamegraph: (props) => (props.profile === undefined || isPendingValue(props.profile) ? [] : parseProfile(props.profile, props.unit).problems),
  SchemaDiff: (props, text) => {
    const sql = typeof props.sql === "string" ? props.sql : text?.trim() ? text : undefined;
    if ([props.sql, props.before, props.after].some(isPendingValue) || (sql === undefined && props.before === undefined && props.after === undefined)) return [];
    return schemaDiff({ sql, before: props.before, after: props.after }).problems;
  },
  ErDiagram: (props) => (ready(props, ["schema", "tables", "relations"]) ? parseSchema({ schema: props.schema, format: props.format === "auto" ? undefined : props.format, tables: props.tables, relations: props.relations }).problems : []),
  QueryPlan: when("plan", (v) => normalizePlan(v).problems),
  HttpExchange: (props) => (ready(props, ["request", "response", "entry"]) ? normalizeExchange({ request: props.request, response: props.response, entry: props.entry, ms: props.ms }).problems : []),
  Waterfall: when("har", (v) => normalizeWaterfall(v).problems),
  EvalReport: (props) => (ready(props, ["runs", "baseline"]) && props.runs !== undefined ? evalReport(props.runs, props.baseline, props.tolerance).problems : []),
  AgentTrace: when("spans", (v) => normalizeTrace(v).problems),
  Bisect: (props) => (ready(props, ["commits", "log"]) ? bisectState({ commits: props.commits, log: props.log, current: props.current }).problems : []),
  BlastRadius: (props) => (ready(props, ["changed", "imports", "tests"]) ? blastRadius({ changed: props.changed, imports: props.imports, tests: props.tests, depth: props.depth }).problems : []),
  TestHistory: (props) => (ready(props, ["runs"]) ? testHistory(props.runs, props.labels).problems : []),
  DecisionLog: when("items", (v) => normalizeDecisions(v).problems),
  ThemePreview: when("vars", (v) => readTheme(v).problems),
  ContextMeter: when("thread", (v) => readContext(v).problems),
  CompareGrid: when("pairs", (v) => normalizePairs(v).problems),
  VideoPlayer: (props) => [...when("chapters", (v) => normalizeChapters(v).problems)(props), ...when("notes", (v) => normalizeNotes(v).problems)(props)],
  AudioPlayer: when("transcript", (v) => normalizeTranscript(v).problems),
  UsageLimits: (props) => (ready(props, ["items"]) ? normalizeUsage(props.items).problems : []),
  Machines: (props) => (ready(props, ["items"]) ? normalizeMachines(props.items).problems : []),
  ThreadTimeline: (props) => (ready(props, ["items"]) ? normalizeLanes(props.items).problems : []),
  Command: (props, text) => (text?.trim() ? commandProblems(text) : isPendingValue(props.command) ? [] : commandProblems(props.command)),
  ActionLog: (props) => (ready(props, ["items"]) ? normalizeLog(props.items).problems : []),
  VideoCompare: when("notes", (v) => normalizeNotes(v).problems),
  PullRequests: when("items", (v) => readPullRequests(v, Date.now()).problems),
  CatchUp: (props) => {
    if (isPendingValue(props.since) || isPendingValue(props.items)) return [];
    const since = readSince(props.since, Date.now());
    return [...(since.ok ? [] : [since.error]), ...readCatchItems(props.items, Date.now()).problems];
  },
  Inbox: when("items", (v) => readInbox(v, Date.now()).problems),
  Automations: (props) => (props.items === undefined || isPendingValue(props.items) || isPendingValue(props.tz) ? [] : readAutomations(props.items, { now: Date.now(), tz: props.tz }).problems),
  Claims: (props) => (ready(props, ["items"]) ? normalizeClaims(props.items).problems : []),
  RunHistory: (props) => (ready(props, ["runs"]) ? runHistory(props.runs).problems : []),
  Distribution: (props) => (ready(props, ["values", "series"]) ? distribution({ values: props.values, series: props.series, value: typeof props.value === "string" ? props.value : undefined, by: typeof props.by === "string" ? props.by : undefined }).problems : []),
  Sources: (props, text) => (ready(props, ["items"]) ? sourceProblems(props.items, text) : []),
  Tradeoffs: (props) => (ready(props, ["options"]) ? normalizeTradeoffs(props.options, props.recommend).problems : []),
  EnvCheck: (props) => (isPendingValue(props.vars) || (props.vars && typeof props.vars === "object" && Object.values(props.vars).some(isPendingValue)) ? [] : readEnv(props.vars, props).problems),
  Crashes: when("groups", (v) => readCrashes(v).problems),
  AppPreview: (props) => ([props.url, props.remoteUrl].some(isPendingValue) ? [] : previewProblems(props)),
  ScreenFlow: when("steps", (v) => readFlow(v).problems),
  MotionCurve: when("curves", (v) => readCurves(v).problems),
  QrCode: (props) => ([props.url, props.text].some(isPendingValue) ? [] : qrProblems(props)),
};
