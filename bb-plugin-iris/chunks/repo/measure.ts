// Text width in bb's UI font, from one shared canvas, for labels that have to fit a drawn box.

let ctx: CanvasRenderingContext2D | null = null;
const widths = new Map<string, number>();

/** The width of a line of medium-weight UI text at a size in px. */
export function textWidth(s: string, size: number): number {
  const key = `${size} ${s}`;
  const hit = widths.get(key);
  if (hit != null) return hit;
  ctx ??= document.createElement("canvas").getContext("2d");
  if (ctx) ctx.font = `500 ${size}px ${getComputedStyle(document.body).fontFamily || "sans-serif"}`;
  const w = (ctx?.measureText(s).width ?? s.length * size * 0.56) + 1;
  if (widths.size > 4000) widths.clear();
  widths.set(key, w);
  return w;
}

/** Lines a text takes at a width, broken at spaces and hyphens as the browser does it. */
export function lineCount(text: string, width: number, size: number): number {
  let lines = 1;
  let line = "";
  for (const part of text.split(/(?<=[\s-])/)) {
    if (line && textWidth((line + part).trimEnd(), size) > width) {
      lines++;
      line = "";
    }
    line += part;
    // A word longer than the line breaks anywhere.
    const over = Math.ceil(textWidth(line.trimEnd(), size) / width) - 1;
    if (over > 0) {
      lines += over;
      line = line.slice(-Math.max(1, Math.floor(line.length / (over + 1))));
    }
  }
  return lines;
}
