// Browser render benchmark, run by scripts/bench-render.mjs against the built site.
// Scenarios (?s=): "stream" streams a large card the way a reply does; "many" mounts every
// catalog example at once; results land on window.__bench as React Profiler totals.
import { Profiler, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ComposerBridge } from "../ui/composers";
import { changeDraft } from "./sdk";
import { CATALOG } from "../core/catalog";
import { IrisBlock } from "../ui/block";

type Bench = { commits: number; renderMs: number; done: boolean; wallMs: number };
const bench: Bench = { commits: 0, renderMs: 0, done: false, wallMs: 0 };
(window as unknown as { __bench: Bench }).__bench = bench;
const onRender = (_id: string, _phase: string, actual: number) => {
  bench.commits++;
  bench.renderMs += actual;
};

const rows = Array.from({ length: 300 }, (_, i) => `{ name: "row ${i}", ms: ${i * 3}, ok: ${i % 3 !== 0}, note: "a short note for ${i}" }`).join(",\n  ");
const STREAM_SOURCES = [
  `<Card title="Big table">\n  <Table rows={[\n  ${rows}\n  ]} />\n</Card>`,
  `<state n={3} />\n<Card title="Many">\n${Array.from({ length: 120 }, (_, i) => `  <Metric label="M${i}" value={n * ${i}} format="ms" />`).join("\n")}\n</Card>`,
  `<Card title="Notes">\n${"Some **markdown** text with a [link](https://example.com) and `code`.\n\n".repeat(120)}</Card>`,
];
const params = new URLSearchParams(location.search);
const scenario = params.get("s") ?? "stream";

function Stream() {
  const [i, setI] = useState(0);
  const [len, setLen] = useState(0);
  const src = STREAM_SOURCES[i] ?? "";
  const streaming = i < STREAM_SOURCES.length && len < src.length;
  useEffect(() => {
    if (i >= STREAM_SOURCES.length) {
      bench.done = true;
      return;
    }
    // About 40 characters every 16 ms: a fast model's stream.
    const t = setTimeout(() => {
      if (len < src.length) setLen((l) => Math.min(src.length, l + 40));
      else {
        setI((x) => x + 1);
        setLen(0);
      }
    }, 16);
    return () => clearTimeout(t);
  }, [i, len, src.length]);
  return (
    <div style={{ width: 720 }}>
      {STREAM_SOURCES.slice(0, i).map((s, k) => (
        <IrisBlock key={k} source={s} streaming={false} threadId={null} mode="fence" stateKey={null} />
      ))}
      {src && <IrisBlock key={i} source={src.slice(0, len)} streaming={streaming} threadId={null} mode="fence" stateKey={null} />}
    </div>
  );
}

// A card people drag: a slider beside a 300-row table, a chart and 20 metrics.
const INTERACT = `<state k={1} />
<Card title="Interact">
  <Slider bind="k" min={1} max={200} label="K" />
  <Row>${Array.from({ length: 20 }, (_, i) => `<Metric label="M${i}" value={k * ${i}} />`).join("")}</Row>
  <Chart type="line" data={[${Array.from({ length: 60 }, (_, i) => `{ x: ${i}, y: ${(i * 7) % 23} }`).join(", ")}]} x="x" y="y" />
  <Table rows={[
  ${rows}
  ]} />
</Card>`;
const HOVER = `<Card title="Hover">
  <Chart type="bar" data={[${Array.from({ length: 200 }, (_, i) => `{ x: "d${i}", y: ${(i * 37) % 101} }`).join(", ")}]} x="x" y="y" height={260} />
</Card>`;
function Hover() {
  useEffect(() => {
    requestAnimationFrame(() => setTimeout(() => (bench.done = true), 0));
  }, []);
  return (
    <div style={{ width: 720 }}>
      <IrisBlock source={HOVER} streaming={false} threadId={null} mode="fence" stateKey={null} />
    </div>
  );
}

function Interact() {
  useEffect(() => {
    requestAnimationFrame(() => setTimeout(() => (bench.done = true), 0));
  }, []);
  return (
    <div style={{ width: 720 }}>
      <IrisBlock source={INTERACT} streaming={false} threadId={null} mode="fence" stateKey={null} />
    </div>
  );
}

function Many() {
  const n = Number(params.get("n") ?? 40);
  const examples = CATALOG.map((c) => c.example).filter((e): e is string => typeof e === "string").slice(0, n);
  useEffect(() => {
    requestAnimationFrame(() => setTimeout(() => (bench.done = true), 0));
  }, []);
  return (
    <div style={{ width: 720 }}>
      {examples.map((s, k) => (
        <IrisBlock key={k} source={s} streaming={false} threadId={null} mode="fence" stateKey={null} />
      ))}
    </div>
  );
}

Object.assign(window, { changeDraft });
const t0 = performance.now();
const root = createRoot(document.getElementById("root")!);
root.render(
  <Profiler id="bench" onRender={onRender}>
    <ComposerBridge />
    {scenario === "many" ? <Many /> : scenario === "interact" ? <Interact /> : scenario === "hover" ? <Hover /> : <Stream />}
  </Profiler>,
);
const tick = () => {
  if (bench.done) bench.wallMs = performance.now() - t0;
  else requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
