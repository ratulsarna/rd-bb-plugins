// Inbox: everything that waits on the person, oldest first. Reads what bb:waiting returns or rows
// written out. It lists and links; it never carries an answer.
import { threadIdOf } from "./catchup";
import { readWhen } from "./when";

export type InboxKind = "question" | "approval" | "plan" | "picker" | "input";
export const INBOX_LABEL: Record<InboxKind, string> = { question: "Question", approval: "Approval", plan: "Plan to approve", picker: "Picker", input: "Input" };

export interface InboxItem {
  kind: InboxKind;
  /** What it asks; null when bb couldn't say. */
  title: string | null;
  threadId: string | null;
  threadTitle: string | null;
  project: string | null;
  since: number | null;
  own: boolean;
}

export const MAX_INBOX = 1000;

const KIND_WORDS: [RegExp, InboxKind][] = [
  [/^(question|user_question|ask|questions)$/, "question"],
  [/^(approval|approve|permission|command|review)$/, "approval"],
  [/^plan$/, "plan"],
  [/^(picker|pick|choice|form|plugin)$/, "picker"],
];
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max = 400): string | null => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : null);

export function readInbox(input: unknown, now: number): { items: InboxItem[]; problems: string[] } {
  if (input === undefined || input === null) return { items: [], problems: [] };
  const o = rec(input);
  const list = o && Array.isArray(o.items) ? o.items : o && Array.isArray(o.waiting) ? o.waiting : input;
  if (!Array.isArray(list)) return { items: [], problems: ["items needs a list of {kind, title, threadId, since}, as bb:waiting returns it"] };
  const problems: string[] = [];
  const items: InboxItem[] = [];
  let bad = 0;
  for (const v of list.slice(0, MAX_INBOX)) {
    const r = rec(v);
    const title = text(r?.title ?? r?.question ?? r?.text ?? r?.prompt);
    const threadTitle = text(r?.threadTitle ?? r?.threadName ?? (threadIdOf(r?.thread) ? null : r?.thread), 200);
    const threadId = threadIdOf(r?.threadId ?? r?.thread);
    if (!r || (!title && !threadTitle && !threadId)) {
      bad++;
      continue;
    }
    const word = String(r.kind ?? r.type ?? "").trim().toLowerCase();
    items.push({ kind: KIND_WORDS.find(([re]) => re.test(word))?.[1] ?? "input", title, threadId, threadTitle, project: text(r.project ?? r.projectName, 120), since: readWhen(r.since ?? r.at ?? r.createdAt, now), own: r.own === true });
  }
  if (bad) problems.push(`${bad} ${bad === 1 ? "item has" : "items have"} no title and no thread`);
  if (list.length > MAX_INBOX) problems.push(`showing the first ${MAX_INBOX.toLocaleString("en-US")} of ${list.length.toLocaleString("en-US")} items`);
  // The longest wait first; an item without a time goes after the dated ones.
  items.sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || 0);
  return { items, problems };
}

/** "4 questions, 2 approvals". */
export function inboxCounts(items: readonly InboxItem[]): string {
  const words: Record<InboxKind, [string, string]> = { question: ["question", "questions"], approval: ["approval", "approvals"], plan: ["plan", "plans"], picker: ["picker", "pickers"], input: ["other", "others"] };
  return (Object.keys(words) as InboxKind[])
    .map((k) => [items.filter((i) => i.kind === k).length, words[k]] as const)
    .filter(([n]) => n)
    .map(([n, [one, many]]) => `${n} ${n === 1 ? one : many}`)
    .join(", ");
}
