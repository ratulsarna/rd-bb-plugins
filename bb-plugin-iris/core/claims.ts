// Claims: statements with a verdict (confirmed, refuted, partly, unproven), the evidence behind it
// and, when a statement is wrong, what is true instead. Reads rows, a loaded JSON or CSV file and
// pipe tables shaped claim | verdict | evidence. A word it doesn't know is never read as confirmed.

import { type Evidence, type Obj, type When, field, isObj, lines, pipeTable, readEvidence, readWhen, textOf } from "./proof";

export const VERDICTS = ["refuted", "unproven", "partly", "confirmed"] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface Claim {
  claim: string;
  verdict: Verdict;
  evidence: Evidence[];
  /** Who or what checked it. */
  by?: string;
  when?: When;
  /** What is true instead. */
  correction?: string;
  note?: string;
}

export interface ClaimsModel {
  claims: Claim[];
  counts: Record<Verdict, number>;
  problems: string[];
}

/** The verdict a word means, or null for one it doesn't know. */
export function readVerdict(v: unknown): Verdict | null {
  if (v === true) return "confirmed";
  if (v === false) return "refuted";
  const t = (textOf(v) ?? "").toLowerCase().replace(/[*_`]/g, "").replace(/^[^\p{L}✓✔✅✗✘❌?]+|[\s.]+$/gu, "").trim();
  if (!t) return null;
  if ((VERDICTS as readonly string[]).includes(t)) return t as Verdict;
  // Unsettled before settled: "not verified" and "not proven" say nobody showed it, not that it is wrong.
  if (/^\?+$|\b(un|not (yet )?|never |cannot be |can't be )(proven|verified|confirmed|checked|tested|substantiated|supported|known)\b|\b(unverifiable|unclear|unsure|unknown|inconclusive|insufficient|not enough|no evidence|pending|untested|unchecked|undetermined|open|tbd|maybe|possibly|plausible|claimed|needs (a )?check)\b/.test(t)) return "unproven";
  if (/\b(part(ly|ial|ially)?|mixed|mostly|not (entirely|fully|quite|completely|wholly|strictly)|half[- ]?true|half|somewhat|overstated|exaggerated|misleading|needs (nuance|context)|with caveats|qualified)\b/.test(t)) return "partly";
  if (/^(✗|✘|❌|n|no|x)$|\b(refuted|false|wrong|incorrect|inaccurate|untrue|not (true|correct|accurate|right)|invalid|debunked|disproven|disproved|contradicted|rejected|fail(ed|s)?|does(n't| not) hold|fabricated|hallucinated)\b/.test(t)) return "refuted";
  // Any other negation ("couldn't be verified", "no longer true") is no confirmation, whatever word follows it.
  if (/\b(not|never|no longer|cannot|hardly|barely|neither|nor|without)\b|n['\u2019]t\b/.test(t)) return null;
  if (/^(✓|✔|✅|y|yes|ok)\b|^(✓|✔|✅)|\b(confirmed|true|correct|supported|verified|accurate|proven|proved|right|holds|valid|pass(ed|es)?|substantiated)\b/.test(t)) return "confirmed";
  return null;
}

const LISTS = ["claims", "statements", "items", "results", "rows", "facts"];
const TEXT_FIELDS = ["claim", "statement", "assertion", "text", "fact", "title", "name", "question"];

function rowsOf(v: unknown, problems: string[]): unknown[] {
  if (Array.isArray(v)) {
    // Rows as lists: [claim, verdict, evidence], a header row first or not.
    if (v.length && v.every(Array.isArray)) {
      const rows = v as unknown[][];
      const head = rows[0].map((h) => (textOf(h) ?? "").toLowerCase());
      const headed = head.some((h) => TEXT_FIELDS.includes(h)) && head.some((h) => /verdict|status|result/.test(h));
      const keys = headed ? head : ["claim", "verdict", "evidence", "by"];
      return (headed ? rows.slice(1) : rows).map((r) => Object.fromEntries(r.slice(0, keys.length).map((c, k) => [keys[k], c])));
    }
    return v;
  }
  if (isObj(v)) {
    const list = LISTS.map((k) => v[k]).find(Array.isArray);
    if (list) return rowsOf(list, problems);
    if (field(v, ...TEXT_FIELDS) !== undefined) return [v];
    // {"The statement": "true"} or {"The statement": {verdict, evidence}}.
    return Object.entries(v).map(([claim, x]) => (isObj(x) ? { claim, ...x } : { claim, verdict: x }));
  }
  if (typeof v === "string") {
    const table = pipeTable(v);
    if (table) return table;
  }
  if (v != null) problems.push("items takes a list of {claim, verdict, evidence?}, or a loaded JSON or CSV file of them");
  return [];
}

export function normalizeClaims(v: unknown): ClaimsModel {
  const problems: string[] = [];
  const claims: Claim[] = [];
  rowsOf(v, problems).forEach((row, k) => {
    const o: Obj = isObj(row) ? row : { claim: row };
    const claim = textOf(field(o, ...TEXT_FIELDS));
    if (!claim) {
      problems.push(`claim ${k + 1} has no claim text`);
      return;
    }
    const raw = field(o, "verdict", "status", "result", "outcome", "rating", "supported", "correct", "true", "ok");
    const verdict = readVerdict(raw);
    if (verdict === null && raw !== undefined) problems.push(`claim ${k + 1}: "${String(textOf(raw) ?? typeof raw).slice(0, 40)}" isn't a verdict (confirmed, refuted, partly or unproven); it shows as unproven`);
    const evidence = readEvidence(field(o, "evidence", "proof", "source", "sources", "refs", "references", "citation"));
    const own = readEvidence(Object.fromEntries(["quote", "command", "output", "file", "line", "lines", "url"].filter((f) => o[f] != null).map((f) => [f, o[f]])));
    const when = readWhen(field(o, "at", "date", "checkedAt", "when"));
    const by = textOf(field(o, "by", "checkedBy", "checker", "verifier", "method"));
    const correction = lines(field(o, "correction", "actually", "actual", "truth", "fix", "corrected")).join(" ");
    const note = lines(field(o, "note", "why", "reason", "reasoning", "explanation", "comment", "detail")).join(" ");
    claims.push({ claim, verdict: verdict ?? "unproven", evidence: [...evidence, ...own], ...(by ? { by } : {}), ...(when ? { when } : {}), ...(correction ? { correction } : {}), ...(note ? { note } : {}) });
  });
  const counts = Object.fromEntries(VERDICTS.map((x) => [x, 0])) as Record<Verdict, number>;
  for (const c of claims) counts[c.verdict]++;
  return { claims, counts, problems };
}

/** What needs a reader's attention first: refuted, unproven, partly, then confirmed; the given order inside each. */
export function orderClaims(claims: Claim[]): Claim[] {
  return VERDICTS.flatMap((v) => claims.filter((c) => c.verdict === v));
}

/** "4 of 6 claims confirmed". */
export function claimsLine(m: ClaimsModel): string {
  const n = m.claims.length;
  return m.counts.confirmed === n ? (n === 1 ? "The claim is confirmed" : `All ${n.toLocaleString("en-US")} claims confirmed`) : `${m.counts.confirmed} of ${n.toLocaleString("en-US")} ${n === 1 ? "claim" : "claims"} confirmed`;
}
