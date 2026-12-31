import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CardRuntime, compile } from "../core/program";
import { EnvContext, type IrisEnv } from "../ui/env";
import { renderNodes } from "../ui/render";

// The website's stand-ins read the version its build defines.
vi.hoisted(() => Object.assign(globalThis, { __IRIS_VERSION__: "0.0.0-test" }));
// bb's Markdown, as a tag that holds the text it was given.
vi.mock("@get-bb/plugin-sdk/app", async () => ({
  ...(await import("../site/sdk-shim")),
  Markdown: ({ content }: { content: string }) => createElement("bb-markdown", null, content),
}));

/** The card's HTML, with a.md loaded as `file`. */
function draw(source: string, file: string): string {
  const program = compile(source);
  const runtime = new CardRuntime(program, { preloaded: new Map([["raw:a.md", { ok: true as const, value: file }]]) });
  const env = { runtime, source, streaming: false, mode: "fence", palette: { tone: {} } } as unknown as IrisEnv;
  return renderToStaticMarkup(createElement(EnvContext.Provider, { value: env }, renderNodes(program.nodes, runtime.globals)));
}

const LOAD = `{load("a.md", {raw: true})}`;

describe("a loaded file in a card's text", () => {
  it.each(["Text", "Callout", "Stack", "Card"])("is Markdown in <%s>", (tag) => {
    expect(draw(`<${tag}>${LOAD}</${tag}>`, "## Changes\n\n- **Faster** lists\n")).toContain("<bb-markdown>## Changes\n\n- **Faster** lists\n</bb-markdown>");
  });

  it("stays as it is when it is one line, or in a component that holds plain words", () => {
    expect(draw(`<Text>${LOAD}</Text>`, "src/*/*.ts\n")).not.toContain("bb-markdown");
    expect(draw(`<Heading>${LOAD}</Heading>`, "one\ntwo")).not.toContain("bb-markdown");
  });
});
