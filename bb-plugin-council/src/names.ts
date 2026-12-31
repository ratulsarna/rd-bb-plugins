const MAKERS = new Set(["gpt", "claude"]);

/** The short name people would call a model: "GPT-6.3-Astra" is Astra. */
function shortName(displayName: string): string {
  const words = displayName
    .split(/[\s\-_/.]+/u)
    .map((word) => word.replace(/\d+$/u, ""))
    .filter((word) => /^\p{L}{2,}$/u.test(word));
  return words.find((word) => !MAKERS.has(word.toLowerCase())) ?? words[0] ?? "Guest";
}

/** One name per seat, in seat order; a second Opus is "Opus 2". */
export function seatNames(displayNames: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return displayNames.map((displayName) => {
    const name = shortName(displayName);
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? name : `${name} ${count}`;
  });
}

export type Address =
  | { to: "room" }
  | { to: "discussion" }
  | { to: "named"; names: string[] };

/** bb's label on a message that came from another chat's agent. */
const FROM_AGENT = /^\s*\[bb message from [^\]]*\]\s*/u;
const GREETING = /^(?:hey|hi|ok|okay|so|and)\b[\s,]*/iu;

/**
 * Who a message is for. "@Astra" counts anywhere; a bare name counts only at
 * the start, the way people dictate it ("Astra, check the size").
 */
export function addressOf(text: string, names: readonly string[]): Address {
  const start = text.replace(FROM_AGENT, "").trimStart();
  if (/^@?discuss\b/iu.test(start) || /(?:^|\s)@discuss\b/iu.test(text)) {
    return { to: "discussion" };
  }
  const longestFirst = [...names].sort((a, b) => b.length - a.length);
  const any = `(${longestFirst.map((name) => name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/\s/gu, "\\s")).join("|")})(?![\\p{L}\\p{N}])`;
  const called: string[] = [];
  let head = start.replace(GREETING, "");
  for (;;) {
    const match = new RegExp(`^@?${any}[\\s,:&]*(?:and\\b\\s*)?`, "iu").exec(head);
    if (match === null) break;
    called.push(match[1]!);
    head = head.slice(match[0].length);
  }
  for (const match of head.matchAll(new RegExp(`@${any}`, "giu"))) called.push(match[1]!);
  const found = [...new Set(called.map((name) => name.toLowerCase()))].map(
    (name) => names.find((candidate) => candidate.toLowerCase() === name)!,
  );
  return found.length === 0 ? { to: "room" } : { to: "named", names: found };
}

/** Longer than this after a nod emoji is a point being made, not a pass. */
const NOD_CHARS = 60;
const PUSHBACK = /\b(?:but|however|though|except|instead)\b/iu;

/** `true` when the reply is a quiet pass (`[PASS]` or an agreement-only emoji nod). */
export function isPass(reply: string, names: readonly string[]): boolean {
  const trimmed = reply.trim();
  if (trimmed === "" || /^\[pass\]$/iu.test(trimmed)) return true;
  const match = /^(?:👍|👌|✅|💯|🤝|🙌|👏|❤️?)\p{Emoji_Modifier}?\s*([\s\S]*)$/u.exec(trimmed);
  if (match === null) return false;
  const rest = match[1]!.trim();
  if (rest === "") return true;
  if (rest.length > NOD_CHARS || PUSHBACK.test(rest)) return false;
  const clean = rest.replace(/^@/, "").replace(/[.!]+$/, "").trim().toLowerCase();
  if (names.some((name) => name.toLowerCase() === clean)) return true;
  return /^(?:agree(?:s|d)?|agreed|nothing to add|with\s+@?\S+|lgtm|same|good)\b/iu.test(rest);
}
