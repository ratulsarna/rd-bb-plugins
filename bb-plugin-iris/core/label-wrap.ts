// Chart category labels wrap over a few lines instead of losing their ends to an ellipsis
// ("Markdown tabl…"). Only a word wider than the room, or text past the last line, is shortened.

/** The text in lines no wider than room, at most maxLines; the last line ends in an ellipsis only when the text does not fit. */
export function wrapLabel(text: string, room: number, maxLines: number, measure: (s: string) => number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (!line || measure(next) <= room) line = next;
    else {
      lines.push(line);
      line = w;
    }
  }
  lines.push(line);
  const max = Math.max(1, maxLines);
  const kept = lines.length > max ? [...lines.slice(0, max - 1), lines.slice(max - 1).join(" ")] : lines;
  return kept.map((l) => (measure(l) <= room ? l : shorten(l, room, measure)));
}

/** A line cut to the room with an ellipsis. */
function shorten(line: string, room: number, measure: (s: string) => number): string {
  let s = line;
  while (s.length > 1 && measure(`${s}…`) > room) s = s.slice(0, -1).trimEnd();
  return `${s}…`;
}

/** The widest a set of labels needs to be to wrap no tighter than its longest word, within [min, max]. */
export function labelRoom(labels: readonly string[], min: number, max: number, measure: (s: string) => number): number {
  let word = 0;
  let whole = 0;
  for (const l of labels) {
    whole = Math.max(whole, measure(l));
    for (const w of l.split(/\s+/)) word = Math.max(word, measure(w));
  }
  return Math.max(min, Math.min(max, Math.min(whole, Math.max(word, min))));
}
