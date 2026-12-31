// The runtime half of the iris-react kit: the modules the frame resolves, the
// names "iris" exports and the import checks. The frame runtime, the compiler
// chunk and the parent bundle import this; core/react-kit.ts holds the docs and
// examples (agents, the gallery) and a test keeps the two lists equal.

/** Components "iris" exports; core/react-kit.ts documents each one. */
export const KIT_COMPONENTS = ["Card", "Row", "Stack", "Grid", "Text", "Badge", "Icon", "Metric", "Callout", "Progress", "Table", "Chart", "Button", "Slider", "Toggle", "Input", "Select", "Segmented", "Tabs"] as const;
/** Non-component exports of "iris"; KIT_HELPERS in core/react-kit.ts documents them. */
export const KIT_HELPER_NAMES = ["useStored", "useTheme", "fmt", "iris"] as const;

export const KIT_EXPORTS: readonly string[] = [...KIT_COMPONENTS, ...KIT_HELPER_NAMES];
const KIT_COMPONENT_SET: ReadonlySet<string> = new Set(KIT_COMPONENTS);

/** What the frame's require() resolves; anything else fails with a readable error. */
export const MODULES = ["react", "react/jsx-runtime", "react-dom", "react-dom/client", "iris", "lucide-react"] as const;

/** A TSX module (an iris-react app) rather than Iris markup. Line-anchored and bounded, so it costs linear time on any input. */
export function isReactApp(source: string): boolean {
  if (/^[ \t]*export[ \t]+default\b/m.test(source)) return true;
  const starts = [...source.matchAll(/^[ \t]*import\s/gm)].map((m) => m.index);
  for (let k = 0; k < starts.length; k++) {
    // One import statement: up to its semicolon, the next import or 2,000 characters, so the
    // statements read never overlap and the whole scan stays proportional to the source.
    const from = starts[k];
    const limit = Math.min(starts[k + 1] ?? source.length, from + 2000);
    const span = source.slice(from, limit);
    const semi = span.indexOf(";");
    const statement = semi >= 0 ? span.slice(0, semi) : span;
    if (/\bfrom\s*["'](react|iris|lucide-react)["']/.test(statement)) return true;
  }
  return false;
}

export interface AppProblem {
  message: string;
  line?: number;
}

/**
 * Import mistakes sucrase can't see: a module the frame doesn't have, or a
 * name "iris" doesn't export. Pure text scan, run before compiling.
 */
export function checkImports(source: string): AppProblem[] {
  const out: AppProblem[] = [];
  // Line numbers counted forward once: imports come in order, so the scan never re-reads the start.
  let counted = 0;
  let line = 1;
  const lineAt = (i: number) => {
    for (let k = source.indexOf("\n", counted); k !== -1 && k < i; k = source.indexOf("\n", k + 1)) line++;
    counted = Math.max(counted, i);
    return line;
  };
  // Only statements that start a line: an import quoted in a string or a comment is not one.
  // Each statement is read with simple, non-overlapping steps, so a long or unfinished import line
  // can't make the scan backtrack.
  const starts = /^[ \t]*import\b/gm;
  for (let start = starts.exec(source); start && out.length < 20; start = starts.exec(source)) {
    // One statement: up to the next line that starts another import, at most 4000 characters.
    const window = source.slice(start.index, start.index + 4000);
    const nextImport = /\n[ \t]*import\b/.exec(window.slice(1));
    const text = nextImport ? window.slice(0, nextImport.index + 1) : window;
    const head = /^[ \t]*import/.exec(text)?.[0].length ?? 0;
    const rest = text.slice(head);
    // import.meta and import() are expressions, not import statements.
    if (/^\s*[.(]/.test(rest)) continue;
    let clause: string | undefined;
    let mod: string | undefined;
    const bare = /^\s*["']([^"'\n]+)["']/.exec(rest);
    if (bare) mod = bare[1];
    else {
      const from = /\bfrom\s*["']([^"'\n]+)["']/.exec(rest);
      if (!from) continue;
      clause = rest.slice(0, from.index);
      // A semicolon or a quote before "from" means this "from" belongs to something else.
      if (/[;"'`]/.test(clause)) continue;
      mod = from[1];
    }
    if (clause !== undefined && /^\s+type\b/.test(clause)) continue;
    const m = { index: start.index, 1: clause?.replace(/^\s+(?:type\s+)?/, "").trim() };
    if (!(MODULES as readonly string[]).includes(mod)) {
      out.push({ message: `"${mod}" isn't available: an iris-react app can import only ${MODULES.filter((x) => !x.includes("/")).join(", ")}`, line: lineAt(m.index) });
      continue;
    }
    if (mod === "iris" && m[1]) {
      const named = /\{([\s\S]*)\}/.exec(m[1])?.[1] ?? "";
      for (const part of named.split(",")) {
        const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]?.trim();
        if (!name || part.trim().startsWith("type ")) continue;
        if (!KIT_EXPORTS.includes(name)) out.push({ message: `"iris" has no ${name}. It exports ${KIT_EXPORTS.join(", ")}`, line: lineAt(m.index) });
      }
    }
  }
  return out;
}

/**
 * Kit components drawn without an import, read from sucrase's output (types
 * gone, strings still strings, lines unchanged). An imported kit name compiles
 * to _iris.Card; a bare one would reach a DOM global like Text, or nothing.
 */
export function missingKitImports(compiled: string): AppProblem[] {
  const out: AppProblem[] = [];
  const seen = new Set<string>();
  for (const m of compiled.matchAll(/\bjsxs?\.call\(void 0, ([A-Z][A-Za-z0-9]*)(?![\w.])/g)) {
    const name = m[1];
    if (seen.has(name) || !KIT_COMPONENT_SET.has(name)) continue;
    seen.add(name);
    if (new RegExp(`\\b(function|class|const|let|var)\\s+${name}\\b`).test(compiled)) continue;
    out.push({ message: `<${name}> is used but not imported: add it to the import from "iris"`, line: compiled.slice(0, m.index).split("\n").length });
  }
  return out;
}
