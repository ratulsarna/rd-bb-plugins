// Modified for Ratul's Iris fork. See NOTICE.
import { Profiler, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ComposerBridge } from "../ui/composers";
import { changeDraft, composer } from "./sdk";
import { CATALOG } from "../core/catalog";
import { AppFrame } from "../ui/app-frame";
import { IrisBlock } from "../ui/block";
import { DocumentFence } from "../ui/documents";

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
type Example = { source: string; kind?: "html" | "react" | "preview"; status?: "closed" | "streaming" | "unclosed" };
const message = { id: "example", threadId: composer.scope.threadId, turnId: null, projectId: null };

function Examples() {
  const n = Number(params.get("n") ?? 40);
  const examples: Example[] = scenario === "examples" ? (window as unknown as { examples: Example[] }).examples
    : scenario === "interact" ? [{ source: INTERACT }]
    : scenario === "hover" ? [{ source: HOVER }]
    : CATALOG.map((c) => c.example).filter((e): e is string => typeof e === "string").slice(0, n).map((source) => ({ source }));
  useEffect(() => {
    requestAnimationFrame(() => setTimeout(() => (bench.done = true), 0));
  }, []);
  return (
    <div style={{ width: scenario === "examples" ? "100%" : 720 }}>
      {examples.map(({ source, kind, status = "closed" }, k) => {
        if (kind === "preview") return <DocumentFence key={k} code={source} language="iris-preview" status={status} index={k} message={message} Original={() => <pre>{source}</pre>} />;
        if (kind) return <AppFrame key={k} source={source} streaming={false} threadId={composer.scope.threadId} stateKey={null} kind={kind} />;
        return <IrisBlock key={k} source={source} streaming={false} threadId={null} mode="fence" stateKey={null} />;
      })}
    </div>
  );
}

Object.assign(window, { changeDraft, composer });
const t0 = performance.now();
const root = createRoot(document.getElementById("root")!);
root.render(
  <Profiler id="bench" onRender={onRender}>
    <ComposerBridge />
    {scenario === "stream" ? <Stream /> : <Examples />}
  </Profiler>,
);
const tick = () => {
  if (bench.done) bench.wallMs = performance.now() - t0;
  else requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
