// The iris-react compiler chunk: sucrase and the import checks. Compiling is a
// pure string transform; the compiled app only ever runs inside the sandboxed
// frame. The server's iris_check loads this chunk in Node, so it holds no
// browser code: the frame runtime (React, react-dom and the kit, inlined into
// each app's srcdoc) is the separate react-runtime chunk.
import { transform } from "sucrase";
import { checkImports, missingKitImports, type AppProblem } from "../core/react-kit-meta";

export const MAX_SOURCE = 200_000;

export type Compiled = { ok: true; code: string } | { ok: false; problems: AppProblem[] };

/** TSX to a CommonJS-style module body; sucrase keeps every line where it was. */
export function compileApp(source: string): Compiled {
  if (source.length > MAX_SOURCE) return { ok: false, problems: [{ message: `The app is ${Math.round(source.length / 1000)} KB, over the ${MAX_SOURCE / 1000} KB limit` }] };
  if (!source.trim()) return { ok: false, problems: [{ message: "The block is empty: write a module whose default export is a component" }] };
  const problems = checkImports(source);
  try {
    const { code } = transform(source, {
      transforms: ["typescript", "jsx", "imports"],
      jsxRuntime: "automatic",
      production: true,
      disableESTransforms: true,
      filePath: "iris-app.tsx",
    });
    problems.push(...missingKitImports(code));
    return problems.length ? { ok: false, problems } : { ok: true, code };
  } catch (error) {
    const loc = (error as { loc?: { line?: number } }).loc;
    const message = (error instanceof Error ? error.message : String(error)).replace(/^Error transforming [^:]*: /, "").replace(/\s*\(\d+:\d+\)\s*$/, "");
    return { ok: false, problems: [{ message: `Syntax error: ${message}`, line: loc?.line }, ...problems] };
  }
}
