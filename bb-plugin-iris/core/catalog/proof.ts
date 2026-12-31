// Components drawn by chunks/proof.tsx.
import { component, p, type ComponentSpec } from "./spec";

export const PROOF: readonly ComponentSpec[] = [
  component({
    name: "Claims",
    group: "Evidence",
    summary:
      "Statements checked one by one: each with a verdict (confirmed, refuted, partly, unproven), its evidence, who checked it and what is true instead. Refuted and unproven come first. For criteria of being done use Acceptance; for defects by severity use Findings.",
    props: {
      items: p.list(
        "Or a JSON or CSV load(). verdict also reads true/false, supported, wrong, mixed; a missing or unsupported one shows as unproven. evidence is a path (a.ts:12-20), an https link, \"$ command\", a quote or words",
        "{claim, verdict, evidence?: string | {quote?, file?, line?, url?, command?, output?} | list, by?, at?, correction?, note?}[]",
        { required: true },
      ),
      order: p.oneOf(["attention", "given"], "attention: refuted, unproven, partly, then confirmed", { def: "attention" }),
      title: p.str("What was checked"),
    },
    children: "none",
    example: `<Card title="Is the setup guide right?" icon="scan-search">
<Claims items={[
  { claim: "The server reads \`PORT\` from the environment", verdict: "confirmed", evidence: "src/server.ts:14" },
  { claim: "Uploads are limited to 10 MB", verdict: "refuted", correction: "The limit is 25 MB since version 3.2", evidence: { file: "src/upload.ts", line: 31, quote: "const MAX_BYTES = 25 * 1024 * 1024" } },
  { claim: "Every route needs a session", verdict: "partly", note: "All but \`/health\` and \`/metrics\`", evidence: { command: "npm test -- routes", output: "42 passed" }, by: "the route tests" },
  { claim: "Backups run every night", verdict: "unproven", note: "No schedule in the repository; it may live in the hosting panel" },
]} />
</Card>`,
    aliases: ["FactCheck", "ClaimCheck", "Verdicts"],
    heavy: true,
  }),
  component({
    name: "RunHistory",
    group: "Evidence",
    summary:
      "One job, or several, run after run: a strip of runs colored by result and as tall as they took, the streak, the success rate, where it broke and what changed there. A run opens to its details. For pass and fail per test use TestHistory.",
    props: {
      runs: p.any("gh run list --json conclusion,status,number,displayTitle,headSha,startedAt,updatedAt,url,workflowName output, a loaded JSON or JSON Lines file, {job: runs}, or a list, oldest first unless dated: {result, at?, duration? (ms or \"4m 12s\"), commit?, note?, url?, message?, job?, label?}"),
      file: p.str("JSON or JSON Lines file the job appends to; read live"),
      limit: p.num("Latest runs kept per job, up to 100", { def: 30 }),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Nightly jobs" icon="activity">
<RunHistory runs={{
  "End to end tests": [
    { label: "#201", at: "2026-10-26T02:00", result: "passed", duration: "11m 20s" }, { label: "#202", at: "2026-10-27T02:00", result: "passed", duration: "11m 42s" },
    { label: "#203", at: "2026-10-28T02:00", result: "failed", duration: "6m 5s", note: "Browser image update" }, { label: "#204", at: "2026-10-29T02:00", result: "passed", duration: "11m 31s", note: "Pin the browser image" },
    { label: "#205", at: "2026-10-30T02:00", result: "passed", duration: "12m 2s" }, { label: "#206", at: "2026-10-31T02:00", result: "canceled", duration: "2m 10s" },
    { label: "#207", at: "2026-11-01T02:00", result: "passed", duration: "11m 50s" }, { label: "#208", at: "2026-11-02T02:00", result: "failed", duration: "14m 48s", commit: "4f2c9e1", note: "Move sessions to the new store", message: "login.spec.ts: timed out waiting for the dashboard" },
    { label: "#209", at: "2026-11-03T02:00", result: "failed", duration: "14m 52s", commit: "a07be33" }, { label: "#210", at: "2026-11-04T02:00", result: "failed", duration: "15m 1s", commit: "a07be33" },
  ],
  "Database backup": [
    { at: "2026-10-26T03:00", result: "passed", duration: "3m 2s" }, { at: "2026-10-27T03:00", result: "passed", duration: "3m 5s" }, { at: "2026-10-28T03:00", result: "passed", duration: "3m 4s" }, { at: "2026-10-29T03:00", result: "passed", duration: "3m 11s" }, { at: "2026-10-30T03:00", result: "passed", duration: "3m 9s" },
    { at: "2026-10-31T03:00", result: "passed", duration: "3m 15s" }, { at: "2026-11-01T03:00", result: "passed", duration: "3m 14s" }, { at: "2026-11-02T03:00", result: "passed", duration: "3m 20s" }, { at: "2026-11-03T03:00", result: "passed", duration: "3m 22s" }, { at: "2026-11-04T03:00", result: "passed", duration: "3m 21s" },
  ],
}} />
</Card>`,
    aliases: ["JobHistory", "WorkflowRuns", "BuildHistory", "RunStrip"],
    heavy: true,
  }),
  component({
    name: "Distribution",
    group: "Charts",
    summary:
      "How values spread: every point when there are few, a histogram for more, a box from quantiles, with median, p90 and outliers marked. Two series share one scale, with the change in median and p90 in words. Never smoothed.",
    props: {
      values: p.list("One series of raw values", "(number | {value, label?})[]"),
      series: p.any("Several, baseline first: {label: values}, [{label, values}] or [{label, median, p25?, p75?, p90?, min?, max?, count?}]; rows with value and by; or hyperfine JSON"),
      value: p.str("For rows: the field with the number"),
      by: p.str("For rows: the field that names the series"),
      type: p.oneOf(["auto", "strip", "histogram", "box"], "auto: points up to 40 values, then a histogram, a box past 4 series", { def: "auto" }),
      overlay: p.bool("Lay two histograms over each other"),
      better: p.oneOf(["lower", "higher"], "Colors the change"),
      format: p.fmt(),
      unit: p.str("Written after each number, without format"),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Search response time" icon="timer">
<Distribution better="lower" format="ms" series={{
  "Before the index": [212, 224, 231, 238, 240, 247, 252, 255, 259, 264, 268, 271, 280, 288, 296, 305, 318, 334, 352, 471],
  "With the index": [96, 101, 104, 108, 110, 112, 113, 117, 119, 121, 124, 126, 129, 133, 138, 142, 151, 158, 169, 288],
}} />
</Card>`,
    aliases: ["Histogram", "BoxPlot", "StripPlot", "Percentiles"],
    heavy: true,
  }),
  component({
    name: "Sources",
    group: "Evidence",
    summary:
      "What an answer rests on: numbered sources with site or file, date and age, a quote and what each supports. Write the answer between the tags and cite with [1] or [1, 3]; a tap on a number goes to its source.",
    props: {
      items: p.list(
        "Numbered in order, or by n. status: unreachable or outdated, only when you found it so. A string is an address or a path",
        "(string | {title, url?, file?, line?, site?, author?, date?, quote?, supports?, status?, statusNote?, n?})[]",
        { required: true },
      ),
      title: p.str("Caption"),
    },
    children: "markdown",
    childrenDoc: "The answer, with [1] where it leans on a source",
    example: `<Card title="Can we drop the polyfill?" icon="file-text">
<Sources items={[
  { title: "Browser support table", url: "https://example.com/compat/structured-clone", date: "2026-09-14", quote: "Available in every current browser since March 2022.", supports: "Browser support" },
  { title: "Our browser policy", file: "docs/browsers.md", line: 12, date: "2026-02", quote: "We support the last two major versions.", supports: "The versions we have to cover" },
  { title: "Polyfill notes", url: "https://example.com/polyfills/notes", date: "2021", status: "outdated", statusNote: "written before the browsers shipped it", supports: "Why it was added" },
]}>
Yes. Every browser we support has shipped \`structuredClone\` since 2022 [1], and the policy covers only the last two versions [2]. The polyfill was added for browsers that are now out of range [2, 3].
</Sources>
</Card>`,
    aliases: ["References", "Citations", "Bibliography", "SourceList"],
    heavy: true,
  }),
  component({
    name: "Tradeoffs",
    group: "Planning",
    summary:
      "Two to five options compared in words: why each works, its risks, the effort, how easily it is undone and when it would be the better choice, one recommended. With bind the person picks one, also in an iris_ask picker with Submit. For scores and weights use Decision; to pick some of many use Proposals.",
    props: {
      options: p.list("Same questions for each; a text or a list of short points", "{name, detail?, why?, risks?, effort?, undo?, when?, recommended?: boolean, value?}[]", { required: true }),
      recommend: p.str("Name of the recommended one, instead of recommended"),
      bind: p.bind("Optional state that gets the picked option's value (default its name)", { required: false }),
      label: p.str("The question"),
    },
    children: "none",
    example: `<Card title="Sending the sign-up emails" icon="scale">
<state approach="" />
<Tradeoffs bind="approach" label="How should we send the emails?" options={[
  { name: "Background queue", recommended: true, why: ["Sign-up answers at once", "Failed emails are retried"], risks: "One more process to watch", effort: "About a day", undo: "Easy: turn the worker off and send inline again", when: "Email volume keeps growing" },
  { name: "Send inline", why: "Nothing new to run", risks: ["A slow provider slows sign-up", "A failed email is lost"], effort: "An hour", undo: "Nothing to undo", when: "Only a few emails go out each day" },
  { name: "Hosted service", why: "Templates and delivery reports included", risks: "Addresses leave our servers", effort: "Two days, plus a contract", undo: "Hard once templates live there", when: "Marketing needs to edit the emails" },
]} />
</Card>`,
    aliases: ["ProsAndCons", "ProsCons", "OptionsCompared"],
    heavy: true,
  }),
];
