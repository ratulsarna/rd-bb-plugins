import { Markdown } from "@get-bb/plugin-sdk/app";
import { useMemo } from "react";
import { guardMarkdown, writtenInBlock } from "../../core/markdown-guard";
import { cn } from "../../lib/utils";
import { useEnv } from "../env";
import { literalStrings } from "../files";

/**
 * Markdown prose in bb's own message style, sized for cards. Words that came from data load no
 * images (core/markdown-guard.ts); `written` says these are typed in the block itself.
 */
export function Prose({ text, className, written = false }: { text: string; className?: string; written?: boolean }) {
  const source = useEnv().source ?? "";
  const parts = useMemo(() => {
    if (written) return [text];
    const guarded = guardMarkdown(text);
    return guarded.length === 1 && guarded[0] === text ? guarded : writtenInBlock(text, source, literalStrings(source)) ? [text] : guarded;
  }, [text, source, written]);
  const cls = cn("iris-prose min-w-0 text-[13.5px] leading-relaxed", className);
  if (parts.length === 1) return <Markdown content={parts[0]} className={cls} />;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {parts.map((part, k) => (
        <Markdown key={k} content={part} className={cls} />
      ))}
    </div>
  );
}
