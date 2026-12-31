// Markdown whose words came from data (a loaded file, a feed, an input) must not fetch anything:
// an image address can carry what the card read to another server just by being drawn. bb's
// Markdown draws images, HTML and Mermaid with no way to turn them off, so such text is changed
// before it gets there. Guessing how bb will parse it is not safe, so the rule is about
// characters: outside fenced code, no "![" and no "<" that could open a tag is left, and each
// fenced block is handed over alone in a fence longer than any inside it. A diagram is drawn only
// when every character in it is on a short list.

/** Joins two characters without a space or a line break: nothing to see, and no Markdown or HTML starts across it. */
const JOINER = "\u2060";

/** HTML that only shapes text. Every attribute is dropped. */
const PLAIN_TAGS = "b|i|u|s|em|strong|del|ins|mark|small|kbd|code|sub|sup|p|div|span|center|blockquote|ul|ol|li|dl|dt|dd|h[1-6]|table|thead|tbody|tr|td|th|details|summary|br|hr|a";
const LINK = `a href="https?://[\\w./?=#%:,+~&;@!$*-]*"`;
/** A "<" that could open anything but a plain tag or a link written as above. An <https://...> address counts: in HTML it is a tag. */
const OPENS_TAG = new RegExp(`<(?=[a-z/!?])(?!/?(?:${PLAIN_TAGS})>|${LINK}>)`, "gi");
const IS_LINK = new RegExp(`^<${LINK}>$`, "i");
const TAG = /<(\/?)([a-z][a-z0-9]*)\b([^<>]*)>/gi;
const PLAIN_TAG = new RegExp(`^(?:${PLAIN_TAGS})$`, "i");
const MEDIA_TAG = /^(?:picture|source|video|audio|track|svg|iframe|object|embed)$/i;

/** Whether the text holds anything that could load, or could be read as HTML. */
const isRisky = (text: string) => /!\[|<[a-z/!?]|mermaid/i.test(text) || (/`{3}|~{3}/.test(text) && /[&\\]/.test(text));
/**
 * A diagram that can't name anything outside itself. Mermaid turns its text into HTML and CSS after
 * decoding escapes of its own, so this lists what may appear rather than what may not: letters,
 * digits, and marks that spell no tag, escape or CSS comment. Colors like #fff may stay.
 */
const DIAGRAM_MARKS = /^(?:[\p{L}\p{N} \n.,:;()[\]{}|"'?!+*=_~>-]|<(?=[-|=.])|&(?= )|\/(?![/*])|%(?![%{])|#(?=[0-9a-f]{3,8}(?![\w;])))*$/iu;
const DIAGRAM_WORDS = /url|image|https?:|!\[|\*\/|ﬂ|^\s*---/i;
const isPlainDiagram = (code: string) => code.length <= 50_000 && DIAGRAM_MARKS.test(code) && !DIAGRAM_WORDS.test(code);

const FENCE = /^([ \t]*)(`{3,}|~{3,})([^\n]*)$/;

const attribute = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs)?.slice(1).find((v) => v != null) ?? "";

/** An image as a link to it, so it loads only when opened. */
function imageLink(alt: string, src: string): string {
  const name = alt.replace(/[[\]\n]/g, " ").trim() || "Image";
  return /^https?:\/\/[^\s<>]+$/i.test(src) ? `[${name}](${src.replace(/\(/g, "%28").replace(/\)/g, "%29")})` : name;
}

/** The same for an <img>, as HTML: Markdown inside an HTML block would show its marks. */
function imageTagLink(attrs: string): string {
  const name = attribute(attrs, "alt").replace(/[<>&"]/g, " ").trim() || "Image";
  const link = `<a href="${attribute(attrs, "src")}">`;
  return IS_LINK.test(link) ? `${link}${name}</a>` : name;
}

/** A paragraph or a text longer than this is data, not prose, and its images stay as typed. */
const TIDY_PARAGRAPH = 10_000;
const TIDY_TEXT = 200_000;
/** More blocks than this don't each get their own Markdown. */
const MAX_PARTS = 400;

/** Makes images links and drops HTML attributes. Only for looks: seal() is what makes the text safe. */
function tidy(text: string): string {
  if (!/!\[|</.test(text)) return text;
  return text
    .replace(/<!--(?:(?!<!--)[\s\S]){0,2000}?-->/g, "")
    // A picture that is itself a link, like a badge, keeps the link.
    .replace(/\[!\[([^\]\n]{0,300})\]\([^()\n]{0,2000}\)\](?=\()/g, (_, alt: string) => `[${alt.trim() || "Image"}]`)
    .replace(/!\[([^\]\n]{0,300})\]\(\s{0,9}<?((?:[^\s()<>]|\([^\s()<>]{0,200}\)){1,2000})>?[^()\n]{0,300}\)/g, (_, alt: string, src: string) => imageLink(alt, src))
    .replace(TAG, (whole, close: string, name: string, attrs: string) => {
      if (/^img$/i.test(name)) return imageTagLink(attrs);
      if (MEDIA_TAG.test(name)) return "";
      if (!PLAIN_TAG.test(name)) return whole;
      const link = !close && /^a$/i.test(name) ? `<a href="${attribute(attrs, "href")}">` : "";
      return IS_LINK.test(link) ? link : `<${close}${name}>`;
    })
    // An image that was itself inside a link keeps that link.
    .replace(/(<a href="[^"<>]{1,2000}">\s{0,20})<a href="[^"<>]{1,2000}">([^<>]{0,300})<\/a>(?=\s{0,20}<\/a>)/gi, "$1$2");
}

/** Leaves no image, tag or diagram fence in the text, however it is parsed. */
function seal(text: string): string {
  return text
    .replace(/(`{3,}|~{3,})([^\n]*)/g, (whole, marks: string, info: string) => (/mermaid|[&\\]/i.test(info) ? `${marks}text ${info.replace(/mermaid/gi, "diagram")}` : whole))
    .replace(/<(https?:\/\/[^\s<>]*)>/gi, "$1")
    .replace(OPENS_TAG, `<${JOINER}`)
    .replace(/!\[/g, `!${JOINER}[`);
}

/** Drops comments that start a line, however many lines they run. */
function withoutComments(text: string): string {
  let out = "";
  let at = 0;
  // Whether the line has words before the comment being looked at.
  let words = false;
  for (;;) {
    const start = text.indexOf("<!--", at);
    const end = start < 0 ? -1 : text.indexOf("-->", start + 4);
    if (end < 0) return out + text.slice(at);
    const before = text.slice(at, start);
    const line = before.lastIndexOf("\n");
    words = (line < 0 && words) || before.slice(line + 1).trim() !== "";
    out += words ? text.slice(at, end + 3) : before;
    at = end + 3;
  }
}

/** Inline code that holds a tag or an image, as HTML with its marks spelled out, so it reads and copies as written. */
function inlineCode(span: string): string {
  if (!/!\[|</.test(span)) return span;
  return `<code>${span.slice(1, -1).replace(/[^\p{L}\p{N} ]/gu, (c) => `&#${c.codePointAt(0)};`)}</code>`;
}

function guardWords(text: string, split: boolean): string {
  if (text.length > TIDY_TEXT) return seal(text);
  const paragraphs = withoutComments(text).split(/(\n[ \t]*\n)/).map((p) => {
    if (p.length > TIDY_PARAGRAPH) return p;
    // split() gives the words, then the code.
    return p.split(/(`[^`\n]+`)/).map((part, k) => (k % 2 ? inlineCode(part) : tidy(part))).join("");
  });
  const out = paragraphs.join("");
  // A <details> can't hold a code block that is drawn on its own, so its parts show open.
  return seal(split ? out.replace(/<\/?details>/gi, "\n").replace(/<summary>([^<>\n]{1,300})<\/summary>/gi, "\n**$1**\n") : out);
}

/** A block of code in a fence nothing inside it can close, so it is read as code and nothing else. */
function sealedFence(info: string, body: string[]): string {
  const code = body.join("\n");
  const lang = /^[\w+#.-]*/.exec(info.trim())![0];
  let longest = 2;
  for (const run of code.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const marks = "`".repeat(longest + 1);
  return `${marks}${/mermaid/i.test(lang) && (lang !== "mermaid" || !isPlainDiagram(code)) ? "text" : lang}\n${code}\n${marks}`;
}

/**
 * Text from data as Markdown that loads nothing, in parts to draw one after the other. Images
 * become links to them. Text with nothing to guard comes back whole.
 */
export function guardMarkdown(text: string): string[] {
  if (!isRisky(text)) return [text];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const parts: { code: boolean; text: string }[] = [];
  let words: string[] = [];
  let open: { indent: string; marks: string; info: string; body: string[] } | null = null;
  const flush = () => {
    if (words.some((l) => l.trim())) parts.push({ code: false, text: words.join("\n") });
    words = [];
  };
  for (const line of lines) {
    const m = FENCE.exec(line);
    if (open) {
      if (m && m[2][0] === open.marks[0] && m[2].length >= open.marks.length && !m[3].trim()) {
        parts.push({ code: true, text: sealedFence(open.info, open.body) });
        open = null;
      } else open.body.push(line.startsWith(open.indent) ? line.slice(open.indent.length) : line.trimStart());
    } else if (m && !(m[2][0] === "`" && m[3].includes("`"))) {
      flush();
      open = { indent: m[1], marks: m[2], info: m[3], body: [] };
    } else words.push(line);
  }
  if (open) parts.push({ code: true, text: sealedFence(open.info, open.body) });
  flush();
  if (parts.length > MAX_PARTS) return [sealedFence("text", lines)];
  const split = parts.some((p) => p.code);
  // Each part is read alone, so each needs the addresses its [words][name] links point to.
  const named = split ? lines.filter((l) => /^ {0,3}\[[^\]^\n][^\]\n]{0,200}\]:[ \t]*\S/.test(l)).slice(0, 200).join("\n") : "";
  return parts.map((p) => (p.code ? p.text : guardWords(named && p.text.includes("[") ? `${p.text}\n\n${named}` : p.text, split)));
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Whether the text stands in the block word for word, so drawing it can't tell anyone anything new. */
export function writtenInBlock(text: string, source: string, literals: ReadonlySet<string>): boolean {
  return literals.has(text) || squash(source).includes(squash(text));
}
