// QrCode (chunk "apps"): a link or a text as a QR code, with the same characters beside it to
// read and copy. Always black on white with its quiet zone, in every theme, so a camera reads it.

import { Glyph, InlineError, Shimmer, cn, str, useEnv, useWidth } from "@iris/ui";
import { useMemo } from "react";
import { isPendingValue } from "../../core/evaluate";
import { QUIET, encodeQr, qrLevel, qrPath, qrProblems, readQr } from "../../core/qr";
import type { ViewProps } from "../../ui/render";
import { FOCUS } from "../agents-kit";

const BUTTON = "iris-hit inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium ring-1 ring-border hover:bg-state-hover";

export function QrCodeView({ props }: ViewProps) {
  const env = useEnv();
  const [ref, width] = useWidth<HTMLDivElement>();
  const pending = isPendingValue(props.url) || isPendingValue(props.text);
  const { url, text, level } = props;
  const made = useMemo(() => {
    if (pending) return null;
    const problem = qrProblems({ url, text, level })[0];
    if (problem) return { problem };
    const content = readQr({ url, text }).content!;
    const code = encodeQr(content.value, qrLevel(level))!;
    return { content, side: code.size + QUIET * 2, path: qrPath(code) };
  }, [pending, url, text, level]);
  if (!made) return <div style={{ width: 184, height: 184 }}><Shimmer className="size-full" /></div>;
  if ("problem" in made) return <InlineError error={new Error(made.problem)} context="<QrCode>" />;
  const { content, side, path } = made;
  // At least 3 px a module where there is room, so a dense code still scans; whole pixels keep edges sharp.
  const room = width > 0 ? width : 320;
  const size = Math.min(room, Math.max(side, Math.max(3, Math.round(184 / side)) * side));
  const beside = room >= size + 220;
  const title = str(props.title);
  const caption = str(props.caption);
  const kind = content.kind === "link" ? "link" : "text";
  return (
    <div ref={ref} className="min-w-0">
      <div className={cn("flex min-w-0 gap-4", beside ? "items-center" : "flex-col items-start")}>
        <svg
          role="img"
          aria-label={content.host ? `QR code for a link to ${content.host}` : `QR code for the ${kind} beside it`}
          viewBox={`0 0 ${side} ${side}`}
          shapeRendering="crispEdges"
          className="block shrink-0 rounded-lg"
          style={{ width: size, height: size, boxShadow: "0 0 0 1px var(--border)" }}
        >
          <rect width={side} height={side} fill="#fff" />
          <path d={path} fill="#000" />
        </svg>
        <div className="min-w-0 max-w-full">
          {title ? <div className="text-[13.5px] font-semibold [overflow-wrap:anywhere]">{title}</div> : null}
          {caption ? <div className="mt-0.5 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{caption}</div> : null}
          {content.host ? (
            <div className={cn("text-xs text-muted-foreground", (title || caption) && "mt-2")}>
              Opens <span className="font-medium text-foreground [overflow-wrap:anywhere]">{content.host}</span>
            </div>
          ) : null}
          <div style={{ maxHeight: 160 }} className="mt-1 overflow-y-auto whitespace-pre-wrap font-mono text-[12px] leading-relaxed [overflow-wrap:anywhere]" tabIndex={content.value.length > 300 ? 0 : undefined}>
            {content.value}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" className={cn(BUTTON, FOCUS)} onClick={() => env.perform([{ $iris: "action", kind: "copy", args: [content.value] }])}>
              <Glyph name="copy" size={13} />
              Copy {kind}
            </button>
            {content.opens ? (
              <button type="button" className={cn(BUTTON, FOCUS)} onClick={() => env.perform([{ $iris: "action", kind: "openUrl", args: [content.value] }])}>
                <Glyph name="arrow-up-right" size={13} />
                Open
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
