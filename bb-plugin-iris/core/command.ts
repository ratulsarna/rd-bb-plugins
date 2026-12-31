// Command's model: reads a command an agent wrote so a person can see exactly what it is.
// Characters that don't show (controls, zero-width, bidirectional overrides, odd spaces) are found
// and named, and a command holding one is never run or copied; characters that pass for plain ones
// (a Cyrillic "a", a long dash) are marked. Nothing here runs anything.

export type PieceKind = "text" | "newline" | "tab" | "spaces" | "hidden" | "lookalike";

export interface Piece {
  kind: PieceKind;
  /** The characters as they are in the command. */
  text: string;
  /** What to draw for characters that don't draw themselves: "U+202E", "24 spaces". */
  shown?: string;
  /** What it is, in words, for hidden and lookalike characters. */
  note?: string;
}

export interface CommandReading {
  /** The exact text that would run. */
  command: string;
  pieces: Piece[];
  lines: number;
  /** Each kind of hidden character once: "U+202E right-to-left override". */
  hidden: string[];
  /** Each lookalike once: "U+0430 looks like a". */
  lookalikes: string[];
  /** Facts Iris itself sees in the command, never a promise that the rest is safe. */
  facts: string[];
  /** Why this can't run (or be copied), or null. */
  refuse: string | null;
}

/** Longest command a person can be asked to read before running it. */
export const MAX_COMMAND = 4000;

/** Controls, formats, surrogates, private use, unassigned, separators and everything that draws as nothing. */
const HIDDEN = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
const ODD_SPACE = /\p{Zs}/u;
const LETTER = /[\p{L}\p{M}]/u;
const ASCII_LETTER = /[A-Za-z]/;

const NAMES: Record<number, string> = {
  0x00: "null", 0x07: "bell", 0x08: "backspace", 0x0b: "vertical tab", 0x0c: "form feed", 0x0d: "carriage return", 0x1b: "escape", 0x7f: "delete",
  0xa0: "no-break space", 0xad: "soft hyphen", 0x34f: "invisible joiner", 0x61c: "Arabic letter mark", 0x3000: "wide space", 0x2800: "blank Braille pattern",
  0x115f: "Hangul filler", 0x1160: "Hangul filler", 0x3164: "Hangul filler", 0xffa0: "Hangul filler", 0xfeff: "zero-width no-break space",
  0x200b: "zero-width space", 0x200c: "zero-width non-joiner", 0x200d: "zero-width joiner", 0x200e: "left-to-right mark", 0x200f: "right-to-left mark",
  0x202a: "left-to-right embedding", 0x202b: "right-to-left embedding", 0x202c: "end of direction change", 0x202d: "left-to-right override", 0x202e: "right-to-left override",
  0x2066: "left-to-right isolate", 0x2067: "right-to-left isolate", 0x2068: "first strong isolate", 0x2069: "end of isolate", 0x2060: "word joiner", 0x2028: "line separator", 0x2029: "paragraph separator",
};

/** "U+202E". */
export function codePoint(ch: string): string {
  return `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Whether a character draws nothing, or passes for a space it isn't. New lines and tabs are handled on their own. */
export function isHidden(ch: string): boolean {
  if (ch === " " || ch === "\n" || ch === "\t") return false;
  return HIDDEN.test(ch) || ODD_SPACE.test(ch);
}

function hiddenName(ch: string): string {
  const c = ch.codePointAt(0) ?? 0;
  if (NAMES[c]) return NAMES[c];
  if (c < 0x20 || (c >= 0x80 && c < 0xa0)) return "control character";
  if (c >= 0xe0000 && c <= 0xe007f) return "invisible tag character";
  if ((c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xe0100 && c <= 0xe01ef)) return "variation selector";
  if (ODD_SPACE.test(ch)) return "unusual space";
  return "invisible character";
}

const pairs = (s: string): Map<string, string> => new Map(s.split(" ").map((p) => [[...p][0], [...p].slice(1).join("")]));

/** Letters of other scripts that read as Latin ones. */
const LETTER_LIKE = pairs(
  "\u0430a \u0435e \u043eo \u0440p \u0441c \u0443y \u0445x \u0456i \u0458j \u0455s \u0501d \u04bbh \u04cfl \u051bq \u051dw \u043ak \u044cb \u0432b \u043dh \u0442t \u043cm " +
    "\u0410A \u0412B \u0415E \u041aK \u041cM \u041dH \u041eO \u0420P \u0421C \u0422T \u0423Y \u0425X \u0405S \u0406I \u0408J \u04aeY \u051aQ \u051cW " +
    "\u03bfo \u03b1a \u03bdv \u03c1p \u03c5u \u03b9i \u03bak \u03c7x \u03b3y \u03c4t \u0391A \u0392B \u0395E \u0396Z \u0397H \u0399I \u039aK \u039cM \u039dN \u039fO \u03a1P \u03a4T \u03a5Y \u03a7X " +
    "\u0585o \u0578n \u057du \u0570h \u0581g \u0561w",
);
/** Latin letters and marks that read as ASCII ones wherever they stand. */
const ALWAYS_LIKE = pairs(
  "\u0131i \u0261g \u0251a \u01c0| \u01c3! \u2010- \u2011- \u2012- \u2013- \u2014- \u2015- \u2212- \u2043- \u2018' \u2019' \u201a' \u201b' \u2032' \u02b9' \u02bc' \u02c8' " +
    '\u201c" \u201d" \u201e" \u201f" \u2033" \u02ba" \u2035` \u02cb` \u2215/ \u2044/ \u29f8/ \u2571/ \u2216\\ \u29f5\\ \u29f9\\ \u2572\\ \u2223| \u2758| \u2502| \u2236: \ua789: \u02d0: ' +
    "\u2039< \u203a> \u1438< \u1433> \u02dc~ \u223c~ \u2217* \u204e* \ua78a= \u30a0= \u2e40= \u037e; \u02c4^ \u02c6^",
);

/** What an ASCII reader would take this character for on its own, or null. */
function alwaysLike(ch: string): string | null {
  if (ch.charCodeAt(0) < 0x80) return null;
  const mapped = ALWAYS_LIKE.get(ch);
  if (mapped) return mapped;
  // Full-width and styled letters, ligatures, superscripts: Unicode itself folds them to ASCII.
  const folded = ch.normalize("NFKC");
  return folded !== ch && /^[\x21-\x7e]+$/.test(folded) ? folded : null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function add(pieces: Piece[], piece: Piece) {
  const last = pieces[pieces.length - 1];
  if (piece.kind === "text" && last?.kind === "text") last.text += piece.text;
  else pieces.push(piece);
}

/** Which characters (by index) are letters of another script posing as Latin: in a word that mixes scripts, or one made only of such letters. */
function posingLetters(chars: string[]): Map<number, string> {
  const out = new Map<number, string>();
  let i = 0;
  while (i < chars.length) {
    if (!LETTER.test(chars[i])) {
      i++;
      continue;
    }
    let j = i;
    let ascii = false;
    let others = 0;
    const hits: number[] = [];
    for (; j < chars.length && LETTER.test(chars[j]); j++) {
      if (ASCII_LETTER.test(chars[j])) ascii = true;
      else if (LETTER_LIKE.has(chars[j])) hits.push(j);
      else others++;
    }
    // A word written wholly in its own script (a Cyrillic commit message) is not posing.
    if (hits.length && (ascii || !others)) for (const k of hits) out.set(k, LETTER_LIKE.get(chars[k]) as string);
    i = j;
  }
  return out;
}

/** Character indexes inside the host of a web address, where any non-ASCII letter can pass for another site. */
function hostIndexes(chars: string[]): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i + 2 < chars.length; i++) {
    if (chars[i] !== ":" || chars[i + 1] !== "/" || chars[i + 2] !== "/") continue;
    for (let j = i + 3; j < chars.length && !/[\s/?#"'`]/.test(chars[j]); j++) out.add(j);
  }
  return out;
}

const FACTS: [RegExp, string][] = [
  [/(^|[\s;&|(`])(sudo|doas|pkexec|runas)\s/m, "Runs with administrator rights"],
  [/\b(curl|wget|iwr|Invoke-WebRequest)\b[^\n]{0,600}\|\s*(sudo\s+)?(\S{0,40}\/)?(ba|z|da|fi)?sh\b/, "Downloads a script and runs it"],
  [/\b(curl|wget)\b[^\n]{0,600}\|\s*(sudo\s+)?(\S{0,40}\/)?(python3?|node|ruby|perl|php)\b/, "Downloads a script and runs it"],
  [/\b(eval|source|(ba|z|da)?sh)\b[^\n]{0,40}(<|\$)\(\s*(curl|wget)\b/, "Downloads a script and runs it"],
  [/\bbase64\s+(-d|-D|--decode)\b[^\n]{0,200}\|\s*(sudo\s+)?(ba|z|da)?sh\b/, "Decodes hidden text and runs it"],
  [/(^|[\s;&|(`])(rm|rmdir|unlink|shred)\s|\bfind\b[^\n]{0,400}\s-delete\b|\bgit\s+clean\b/m, "Deletes files"],
  [/\bgit\b[^\n]{0,200}\bpush\b[^\n]{0,200}\s(--force(-with-lease)?|-f)\b/, "Overwrites a remote branch"],
  [/\bgit\b[^\n]{0,200}\breset\b[^\n]{0,100}\s--hard\b/, "Throws away uncommitted changes"],
  [/(^|[\s;&|(`])(mkfs(\.\w{1,10})?|fdisk|diskutil\s+erase\w{0,20})\s|\bdd\b[^\n]{0,200}\bof=/m, "Writes straight to a disk"],
];

/** Reads a command. CRLF counts as a new line, and blank space around the whole command is dropped. */
export function readCommand(input: unknown): CommandReading {
  const command = (typeof input === "string" ? input : typeof input === "number" ? String(input) : "").replace(/\r\n/g, "\n").replace(/^[ \t\n]+|[ \t\n]+$/g, "");
  const empty: CommandReading = { command, pieces: [], lines: command ? command.split("\n").length : 0, hidden: [], lookalikes: [], facts: [], refuse: null };
  if (!command) return { ...empty, refuse: "There is no command to run" };
  // Read only as far as a person could; a longer one is never run, whatever the rest holds.
  const tooLong = command.length > MAX_COMMAND;
  const chars = [...(tooLong ? command.slice(0, MAX_COMMAND) : command)];
  const posing = posingLetters(chars);
  const hosts = hostIndexes(chars);
  const pieces: Piece[] = [];
  const hidden = new Set<string>();
  const lookalikes = new Set<string>();
  let lineStart = true;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "\n") {
      add(pieces, { kind: "newline", text: ch });
      lineStart = true;
      continue;
    }
    if (ch === "\t") {
      add(pieces, { kind: "tab", text: ch, shown: "tab" });
      continue;
    }
    if (ch === " ") {
      let j = i;
      while (chars[j + 1] === " ") j++;
      const n = j - i + 1;
      // A long run of spaces mid-line can push the rest out of sight, so it is counted, not drawn.
      if (n >= 8 && !lineStart) add(pieces, { kind: "spaces", text: " ".repeat(n), shown: `${n} spaces` });
      else add(pieces, { kind: "text", text: " ".repeat(n) });
      i = j;
      continue;
    }
    lineStart = false;
    if (isHidden(ch)) {
      const note = `${codePoint(ch)} ${hiddenName(ch)}`;
      hidden.add(note);
      add(pieces, { kind: "hidden", text: ch, shown: codePoint(ch), note });
      continue;
    }
    const like = posing.get(i) ?? alwaysLike(ch);
    const stray = /\p{M}/u.test(ch) && i > 0 && [...((chars[i - 1] ?? "") + ch).normalize("NFC")].length > 1;
    const host = ch.charCodeAt(0) > 0x7f && hosts.has(i);
    if (like || stray || host) {
      const note = like ? `${codePoint(ch)} looks like ${like}` : host ? `${codePoint(ch)} in a web address` : `${codePoint(ch)} changes the letter before it`;
      lookalikes.add(note);
      add(pieces, { kind: "lookalike", text: ch, shown: codePoint(ch), note });
      continue;
    }
    add(pieces, { kind: "text", text: ch });
  }
  const facts: string[] = [];
  for (const [re, fact] of FACTS) if (!facts.includes(fact) && re.test(command.slice(0, MAX_COMMAND))) facts.push(fact);
  const refuse = hidden.size
    ? `It has ${plural(hidden.size, "hidden character")} you couldn't see (${[...hidden].slice(0, 3).join(", ")}${hidden.size > 3 ? ` and ${hidden.size - 3} more` : ""}), so Iris won't run or copy it`
    : tooLong
      ? `It is ${command.length.toLocaleString("en-US")} characters long, too long to check before running. Put it in a script file and run that`
      : null;
  return { ...empty, pieces, hidden: [...hidden], lookalikes: [...lookalikes], facts, refuse };
}

/** An agent's words beside a command: hidden characters out, blank space folded, cut at a length. */
export function plainWords(v: unknown, max = 400): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  let out = "";
  for (const ch of String(v).slice(0, max * 4)) out += ch === "\n" || ch === "\t" ? " " : isHidden(ch) ? (ODD_SPACE.test(ch) ? " " : "") : ch;
  out = out.replace(/ {2,}/g, " ").trim();
  if (!out) return null;
  const chars = [...out];
  return chars.length > max ? `${chars.slice(0, max - 3).join("").trimEnd()}...` : out;
}

/** The agent's risk word and how loud it reads. It never reads as good: "safe" is only the agent's word. */
export function readRisk(v: unknown): { word: string; tone: "neutral" | "warn" | "bad" } | null {
  if (v === true) return { word: "Risky", tone: "warn" };
  const word = plainWords(v, 60);
  if (!word) return null;
  const tone = /\b(high|danger\w{0,5}|destr\w{0,8}|irrevers\w{0,6}|critical|severe|deletes?|data loss)\b/i.test(word) ? "bad" : /^(low|safe|none|no risk|read[- ]only|harmless)$/i.test(word) ? "neutral" : "warn";
  return { word: word[0].toUpperCase() + word.slice(1), tone };
}

/** For check(): what the agent must fix before a person sees the card. */
export function commandProblems(input: unknown): string[] {
  const r = readCommand(input);
  if (!r.command) return ["needs a command, between the tags or in command"];
  if (r.refuse) return [r.hidden.length ? `the command has hidden characters (${r.hidden.slice(0, 3).join(", ")}); write it in plain characters` : `the command is ${r.command.length} characters long; put it in a script file and run that`];
  return [];
}

// ---------- terminal output ----------

/** Escape sequences that move the cursor or set a title: everything but colors. */
const OSC = /\u001b\][^\u0007\u001b]{0,4096}(\u0007|\u001b\\)?/g;
const CSI = /\u001b\[[0-9;:?<=>!]{0,64}[ -/]{0,4}[@-ln-~]/g;
const ESC2 = /\u001b[()#%*+][0-9A-Za-z]|\u001b[=>78cDEHMNOZ]/g;
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001a\u001c-\u001f\u007f-\u009f]/g;

/** The last lines a terminal printed, colors kept and cursor movement dropped; a line rewritten in place shows its last state. */
export function outputLines(text: string, max = 200): string[] {
  const clean = text.replace(OSC, "").replace(CSI, "").replace(ESC2, "").replace(/\r+\n/g, "\n");
  const lines = clean.split("\n").map((line) => {
    const cr = line.replace(/\r+$/, "");
    return cr.slice(cr.lastIndexOf("\r") + 1).replace(CONTROLS, "").replace(/\t/g, "    ").slice(0, 2000);
  });
  while (lines.length && !lines[lines.length - 1].replace(/\u001b\[[\d;]*m/g, "").trim()) lines.pop();
  while (lines.length && !lines[0].replace(/\u001b\[[\d;]*m/g, "").trim()) lines.shift();
  return lines.slice(-max);
}

/**
 * Whether the block itself spells the command out, which is what may run. A later attribute or a
 * spread can replace a written one, so the text that is shown is what counts, not that some
 * literal is there. A card read from a file is the file's text, whoever wrote it.
 */
export function writtenOut(c: { text?: string | null; given: unknown; attrs: readonly { name: string; value?: { t: string; v?: unknown } | null }[]; literals: () => ReadonlySet<string>; fromFile?: boolean }): boolean {
  if (c.fromFile || typeof c.given !== "string") return false;
  return Boolean(c.text?.trim()) || c.attrs.some((a) => a.name === "command" && a.value?.t === "lit" && a.value.v === c.given) || c.literals().has(c.given);
}
