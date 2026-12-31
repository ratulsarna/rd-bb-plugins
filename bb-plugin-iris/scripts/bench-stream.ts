// Streaming hot-path benchmark: compiles every catalog example the way a card does while
// its reply streams (one compile per frame, about 40 new characters each), plus a few
// large cards. Prints the median of N runs in ms. Usage: tsx scripts/bench-stream.ts [runs]
import { CATALOG } from "../core/catalog";
import { compile } from "../core/program";
import { check } from "../core/check";

const STEP = 40;
const runs = Number(process.argv[2] ?? 7);

const rows = Array.from({ length: 300 }, (_, i) => `{ name: "row ${i}", ms: ${i * 3}, ok: ${i % 3 !== 0}, note: "a short note for ${i}" }`).join(",\n  ");
const big = [
  `<Card title="Big table">\n  <Table rows={[\n  ${rows}\n  ]} />\n</Card>`,
  `<Card title="Notes">\n${"Some **markdown** text with a [link](https://example.com) and `code`.\n\n".repeat(200)}</Card>`,
  `<state n={3} />\n<Card title="Many">\n${Array.from({ length: 120 }, (_, i) => `  <Metric label="M${i}" value={n * ${i}} format="ms" />`).join("\n")}\n</Card>`,
];
const corpus = [...CATALOG.map((c) => c.example).filter((e): e is string => typeof e === "string"), ...big];

function stream(src: string, fn: (s: string) => unknown) {
  for (let end = STEP; end < src.length; end += STEP) fn(src.slice(0, end));
  fn(src);
}

function time(label: string, fn: () => void) {
  fn(); // warm
  const t: number[] = [];
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    fn();
    t.push(performance.now() - t0);
  }
  t.sort((a, b) => a - b);
  console.log(JSON.stringify({ label, median: +t[t.length >> 1].toFixed(1), min: +t[0].toFixed(1), max: +t[t.length - 1].toFixed(1), n: runs }));
}

const chars = corpus.reduce((s, c) => s + c.length, 0);
console.error(`${corpus.length} sources, ${chars} chars`);
time("stream-compile-examples", () => { for (const s of corpus.slice(0, -3)) stream(s, compile); });
time("stream-compile-big", () => { for (const s of big) stream(s, compile); });
time("final-check-all", () => { for (const s of corpus) check(s); });
