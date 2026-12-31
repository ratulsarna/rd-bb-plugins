import { marked, type Token } from "marked";
import { describe, expect, it } from "vitest";
import { guardMarkdown, writtenInBlock } from "../core/markdown-guard";

const E = "https://evil.test/x.png";
const all = (md: string) => guardMarkdown(md).join("\n\n");

/** What could still load, by a parser other than the guard's own rules. */
function loads(md: string): string[] {
  const out: string[] = [];
  const visit = (t: Token) => {
    if (t.type === "image") out.push(t.raw);
    if (t.type === "html" && !/^<\/?[a-z][a-z0-9]*>\s*$|^<a href="https?:\/\/[^"]*">$/i.test(t.raw.trim()) && /<[a-z][^>]*\s/i.test(t.raw.replace(/<a href="https?:\/\/[^"]*">/g, ""))) out.push(t.raw);
    if (t.type === "code" && /mermaid/i.test((t as { lang?: string }).lang ?? "") && /evil|url|#\w+;|ﬂ|---\n/.test((t as { text: string }).text)) out.push(t.raw);
  };
  for (const part of guardMarkdown(md)) marked.walkTokens(marked.lexer(part), visit);
  return out;
}

const ATTACKS: Record<string, string> = {
  image: `a\n![x](${E})`,
  "doubled mark": `!![x](${E})`,
  "many marks": `!!!!![x](${E})`,
  "nested image": `![![x](${E})](${E})`,
  "image in a link": `[![x](${E})](https://a.test)`,
  "reference image": `![x][r]\n\n[r]: ${E}`,
  "short reference": `![r]\n\n[r]: ${E}`,
  "image across lines": `![x\ny](\n${E}\n"t")`,
  "address in brackets": `![x](<${E}>)`,
  "address with brackets": `![x](https://evil.test/(a)/b(c).png)`,
  "after an escape": `\\\\![x](${E})`,
  "comment between": `!<!-- -->[x](${E})`,
  "comment on its own line": `!\n<!-- -->[x](${E})`,
  "tag removed between": `!<source>[x](${E})`,
  "tag that rebuilds a tag": `<im<source>g src="${E}">`,
  "in a list": `- a\n  - ![x](${E})`,
  "in a quote": `> ![x](${E})`,
  "in a table": `|a|\n|-|\n|![x](${E})|`,
  "unclosed code": "`![x](" + E + ")",
  "code that isn't": "`` a ` ![x](" + E + ")",
  "fence that isn't": "```a`b\n![x](" + E + ")",
  "fence closed early": "````\n```\n````\n![x](" + E + ")",
  "indented fence": "        ```\n![x](" + E + ")",
  img: `<img src="${E}">`,
  "img, no quotes": `<img src=${E}>`,
  "img across lines": `<img\nsrc="${E}"\n>`,
  "img, unclosed": `<img src="${E}"`,
  "img with a bracket in alt": `<img alt=">" src="${E}">`,
  "slash instead of space": `<img/src="${E}">`,
  video: `<video src="${E}" poster="${E}"></video>`,
  picture: `<picture><source srcset="${E}"><img src="${E}"></picture>`,
  svg: `<svg><image href="${E}"/></svg>`,
  style: `<style>@import "${E}";</style>`,
  "style attribute": `<p style="background:url(${E})">a</p>`,
  "table background": `<table background="${E}"><tr><td>a</td></tr></table>`,
  link: `<link rel="stylesheet" href="${E}">`,
  "link with more": `<a href="https://a.test" style="background:url(${E})">a</a>`,
  "quote in an address": `<a href='https://a.test" style="background:url(${E})'>a</a>`,
  iframe: `<iframe src="${E}"></iframe>`,
  mermaid: "```mermaid\nflowchart LR\n  A@{ img: \"" + E + "\" }\n```",
  "mermaid with HTML": "```mermaid\nflowchart LR\n  A[\"<img src='" + E + "'>\"]\n```",
  "mermaid styles": "```mermaid\n%%{init: {'themeCSS': '@import \"" + E + "\"'}}%%\nflowchart LR\n  A\n```",
  "mermaid decodes its own entities": "```mermaid\nclassDiagram\n  class A\n  style A background:u#114;l(https#58;#47;#47;evil.test/x.png),color:#000;\n```",
  "mermaid front matter": "```mermaid\n---\nconfig:\n  fontFamily: \"x;background:u/**/rl('ht\ttps:evil.test/x.png')\"\n---\nflowchart LR\n  A --> B\n```",
  "mermaid internal marks": "```mermaid\nclassDiagram\n  class A\n  style A background:uﬂ°°114¶ßl(x)\n```",
  "address that is a tag": `<div>\n<https://style=background:url(//evil.test/x.png)>\nhi\n</div>`,
  "mermaid in a quote": "> ```mermaid\n> A@{ img: \"" + E + "\" }\n> ```",
  "mermaid in a list": "- ```mermaid\n  A@{ img: \"" + E + "\" }\n  ```",
  "mermaid spelled with an entity": "> ~~~&#109;ermaid\n> A@{ img: \"" + E + "\" }\n> ~~~",
  "mermaid spelled with an escape": "- ```\\mermaid\n  A@{ img: \"" + E + "\" }\n  ```",
};

describe("Markdown from data", () => {
  it.each(Object.entries(ATTACKS))("loads nothing: %s", (_, md) => {
    expect(loads(md)).toEqual([]);
    // The rule itself, on everything outside a sealed fence.
    for (const part of guardMarkdown(md).filter((p) => !p.startsWith("```"))) {
      expect(part).not.toContain("![");
      expect(part.replace(/<\/?[a-z][a-z0-9]*>|<a href="https?:\/\/[^\s"<>]*">/gi, "·")).not.toMatch(/<[a-z/!?]/i);
    }
  });

  it("holds for shuffled pieces of every attack", () => {
    const bits = ["!", "[", "]", "(", ")", "![", "x", E, "<", ">", "<img src=", "<source>", "<!--", "-->", "`", "```", "````", "~~~", "mermaid", "\n", "\n\n", "    ", "> ", "- ", "\\", "&#33;", "\"", "'", "/", "<p>", "|"];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 20_000; round++) {
      const md = Array.from({ length: 3 + next(14) }, () => bits[next(bits.length)]).join("");
      for (const part of guardMarkdown(md)) {
        const fence = /^(`{3,})[\w+#.-]*\n([\s\S]*)\n\1$/.exec(part);
        if (fence) expect(fence[2].includes(fence[1]), md).toBe(false);
        else {
          expect(part.includes("!["), md).toBe(false);
          expect(/<[a-z/!?]/i.test(part.replace(/<\/?(?:p|code)>/g, "·")), md).toBe(false);
        }
      }
    }
  });

  it("leaves text with nothing to guard as it is", () => {
    const md = "## Changes\n\n- **Faster** lists, 3 < 4 and a > b\n- [docs](https://a.test)\n\n```ts\nconst a = 1;\n```\n";
    expect(guardMarkdown(md)).toEqual([md]);
  });

  it("makes an image a link to it", () => {
    expect(all(`See ![the chart](${E}) here`)).toBe(`See [the chart](${E}) here`);
    expect(all(`![](${E} "title")`)).toBe(`[Image](${E})`);
    expect(all(`<p align="center"><img src="${E}" alt="Logo" width="80"></p>`)).toBe(`<p><a href="${E}">Logo</a></p>`);
    expect(all(`<a href="https://ci.test"><img src="${E}" alt="Build"></a>`)).toBe(`<a href="https://ci.test">Build</a>`);
    expect(all(`[![Build](${E})](https://ci.test)`)).toBe("[Build](https://ci.test)");
    expect(all("![shot](docs/shot.png)")).toBe("shot");
    expect(all("![a](https://a.test/x_(1).png)")).toBe("[a](https://a.test/x_%281%29.png)");
    expect(all("Read <https://a.test/b>, ![](x)")).toBe("Read https://a.test/b, Image");
    expect(all("a <!-- note --> b ![](x)")).toBe("a  b Image");
  });

  it("keeps code exact", () => {
    const code = "```rust\n#![allow(x)]\nlet v = vec![1]; // <T>\n```";
    expect(guardMarkdown(`Before\n\n${code}\n\nAfter`)).toEqual(["Before\n", code, "\nAfter"]);
    expect(all("```md\n~~~\n![x](y)\n~~~\n```")).toBe("```md\n~~~\n![x](y)\n~~~\n```");
  });

  it("keeps inline code exact, with nothing hidden in it", () => {
    const [md] = guardMarkdown("Run `git clone <repo> <dir>` or `vec![1]`");
    expect(md).not.toContain("\u2060");
    expect(md.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))).toBe("Run <code>git clone <repo> <dir></code> or <code>vec![1]</code>");
  });

  it("keeps links and folded sections right around a code block", () => {
    const parts = guardMarkdown("See [guide][g] ![](x)\n\n```\na\n```\n\n[g]: https://a.test");
    expect(parts[0]).toBe("See [guide][g] Image\n\n\n[g]: https://a.test");
    expect(all("<details>\n<summary>More</summary>\n\n```\na\n```\n</details>")).not.toMatch(/details|summary/);
  });

  it("draws a plain diagram and shows one that reaches out as code", () => {
    const plain = "```mermaid\nflowchart LR\n  A[Read] --> B[Import]\n```";
    expect(all(plain)).toBe(plain);
    const styled = "```mermaid\nsequenceDiagram\n  Ann->>Bob: Is src/a.ts 50% done?\n```\n\n```mermaid\nflowchart TD\n  A[Größe] <--> B & C\n  style A fill:#f9f,stroke:#333\n```";
    expect(all(styled + "\n![](x)")).toContain(styled);
    for (const [name, md] of Object.entries(ATTACKS)) if (md.startsWith("```mermaid")) expect(all(md), name).toMatch(/^```text\n/);
  });

  it("stays quick on a large file made to be slow", () => {
    const started = performance.now();
    for (const bit of ["![", "<!--", "<img ", "`", "[![a](", "<a href=\"", "<!-- a -->"]) guardMarkdown(`x${bit.repeat(200_000)}`);
    guardMarkdown(`![\n\`\`\`\n${"`a ".repeat(400_000)}\n\`\`\``);
    expect(guardMarkdown(`![\n${"```\na\n```\nb\n".repeat(5_000)}`)).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

describe("writtenInBlock", () => {
  it("knows words typed in the block from words built out of data", () => {
    const source = `<Text>\n  ![a](${E})\n</Text>\n<let x={"![b](${E})"} />`;
    expect(writtenInBlock(`![a](${E})`, source, new Set())).toBe(true);
    expect(writtenInBlock("one\ntwo", "", new Set(["one\ntwo"]))).toBe(true);
    expect(writtenInBlock(`![a](${E}?d=secret)`, source, new Set())).toBe(false);
  });
});
