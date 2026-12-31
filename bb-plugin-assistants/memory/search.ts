import { parseArgs } from "node:util";
import { zonedDate } from "./history";
import { KINDS, type Msg } from "./tree";

const PAGE = 8;

/** Scan the original log newest first, including messages still waiting for a summary. */
export function search(messages: readonly Msg[], args: string[], zone: string): string {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { from: { type: "string" }, before: { type: "string" } },
  });
  const query = positionals.join(" ").trim();
  if (!query || query.length > 256) throw new Error("Give 1–256 characters to search for.");
  const terms = query.toLowerCase().split(/\s+/);
  if (terms.length > 12) throw new Error("Use at most 12 search terms.");
  if (values.from !== undefined && !KINDS.some(kind => kind === values.from))
    throw new Error(`--from must be one of ${KINDS.join(", ")}`);
  const before = Number(values.before ?? messages.length);
  if (!Number.isSafeInteger(before) || before < 0 || values.before === "")
    throw new Error("--before needs a non-negative message ID");

  const hits: string[] = [];
  let oldest = 0;
  for (let i = Math.min(before, messages.length) - 1; i >= 0; i--) {
    const m = messages[i];
    if (values.from !== undefined && m.kind !== values.from) continue;
    const lower = m.text.toLowerCase();
    if (!terms.every(term => lower.includes(term))) continue;
    if (hits.length === PAGE) {
      hits.push(`More matches: repeat with --before ${oldest}`);
      break;
    }
    oldest = m.i;
    const start = Math.max(0, lower.indexOf(terms[0]) - 80);
    const excerpt = m.text.slice(start, start + 240).replace(/\s+/g, " ");
    hits.push(`${m.i} | ${zonedDate(m.date, zone)} | ${m.kind} | ${start ? "…" : ""}${excerpt}${start + 240 < m.text.length ? "…" : ""}`);
  }
  if (!hits.length) return "No matching stored messages. Try fewer terms or different wording.";
  return "Newest matches first. Read the original with bb assistants recall <id> 1.\n" + hits.join("\n");
}
