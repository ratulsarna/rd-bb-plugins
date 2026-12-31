// Modified for Ratul's Iris fork. See NOTICE.
import "./app.css";
import { definePluginApp, experimental_lazy, type ExperimentalCodeFenceRendererProps, type PluginPendingInteractionProps } from "@get-bb/plugin-sdk/app";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ComposerBridge } from "./ui/composers";
import { AppFrame } from "./ui/app-frame";
import { IrisBlock } from "./ui/block";
import { WideFence } from "./ui/wide";
import { GalleryPage } from "./ui/gallery";
import { FileCardDirective } from "./ui/file-card";
import { PinnedCardSection, PinnedChip, PinnedChipCardPart, PinnedChipDetails, PinnedHome, PinnedInfoSection, StatusHeaderRow, usePinnedChipVisible } from "./ui/pins";
import { Glyph } from "./ui/views/kit";
import { PinAlertOverlay } from "./ui/pin-alerts";
import { surfaceBehind } from "./ui/surface";
import { MessageMediaStrip } from "./ui/media-strip";
import { IrisFileOpener } from "./ui/file-viewer";
import { DOCUMENT_OPENER, shortHash } from "./core/file-view";
import { fenceKey } from "./core/cards";

function Fence({ code, language, status, index, message }: ExperimentalCodeFenceRendererProps) {
  const streaming = status === "streaming";
  const stateKey = fenceKey(message.id, language, index);
  if (language.endsWith("-app") || language.endsWith("-react")) return <AppFrame key={stateKey} source={code} streaming={streaming} threadId={message.threadId} stateKey={stateKey} kind={language.endsWith("-react") ? "react" : "html"} />;
  // A Table that would stack or scroll in the text column asks the block to grow past it (desktop only).
  return (
    <WideFence>
      <IrisBlock source={code} streaming={streaming} threadId={message.threadId} mode="fence" stateKey={stateKey} language={language} />
    </WideFence>
  );
}

/** What iris_ask sends: the picker's markup (or an HTML or React app) and its title. */
interface AskPayload {
  source?: string;
  html?: string;
  react?: string;
  title?: string;
}

function AskPicker({ interaction, submit, cancel }: PluginPendingInteractionProps) {
  const payload = (interaction.payload ?? {}) as AskPayload;
  const [sent, setSent] = useState(false);
  const answer = useCallback(
    (value: unknown) => {
      if (sent) return;
      setSent(true);
      submit(JSON.parse(JSON.stringify(value ?? null))).catch(() => setSent(false));
    },
    [sent, submit],
  );
  const box = useRef<HTMLDivElement>(null);
  // The Send row pins to the bottom edge only when the request panel scrolls, painted in the color of
  // the bb panel around it (read live, so it matches every theme) rather than a guessed token.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // bb's request panel is the one scroller (a second one inside it hid Send below the fold).
    let scroller: HTMLElement = el;
    for (let up = el.parentElement; up; up = up.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(up).overflowY)) {
        scroller = up;
        break;
      }
    }
    // Painted again on every resize and theme change, so the pinned row never shows a stale color.
    const paint = () => {
      // bb's panels are often a translucent tint over the page: every layer down to the first opaque one.
      const bg = surfaceBehind(el);
      if (bg) el.style.setProperty("--iris-picker-bg", bg);
      // The pinned row reaches through the panel's padding so nothing peeks out below or beside it.
      const pad = getComputedStyle(scroller);
      el.style.setProperty("--iris-picker-x", `${(parseFloat(pad.paddingRight) || 0) + (parseFloat(getComputedStyle(el).paddingRight) || 0)}px`);
      el.style.setProperty("--iris-picker-b", `${parseFloat(pad.paddingBottom) || 0}px`);
    };
    const measure = () => {
      paint();
      el.toggleAttribute("data-overflow", scroller.scrollHeight > scroller.clientHeight + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    ro.observe(el);
    const themes = new MutationObserver(paint);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    return () => {
      ro.disconnect();
      themes.disconnect();
    };
  }, []);
  return (
    <div ref={box} className="iris-picker group/picker px-1" aria-label={interaction.title}>
      {/* data-iris-root scopes Iris's touch-target rule, so .iris-hit gives Skip a finger-sized hit area on phones. */}
      <div data-iris-root="" className="flex justify-end px-1">
        <button type="button" onClick={() => void cancel()} className="iris-hit inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground">
          <Glyph name="x" size={12} />
          Skip
        </button>
      </div>
      {payload.html || payload.react ? (
        <AppFrame source={payload.react ?? payload.html ?? ""} streaming={false} threadId={interaction.threadId} stateKey={null} submit={answer} kind={payload.react ? "react" : "html"} />
      ) : (
        <IrisBlock source={payload.source ?? ""} streaming={false} threadId={interaction.threadId} mode="picker" stateKey={null} submit={answer} bare />
      )}
    </div>
  );
}

function CardTab({ threadId, params }: { threadId: string; params: unknown }) {
  const p = (params ?? {}) as { source?: string; language?: string; fromFile?: boolean };
  if (!p.source) return <div className="p-6 text-sm text-muted-foreground">This card is no longer available.</div>;
  // Keyed by the card: opening another card in the panel starts it fresh, with none of the last one's state.
  return (
    <div key={shortHash(`${p.language ?? ""}\n${p.source}`)} className="h-full overflow-y-auto p-4">
      {p.language?.endsWith("-app") || p.language?.endsWith("-react") ? <AppFrame source={p.source} streaming={false} threadId={threadId} stateKey={null} kind={p.language.endsWith("-react") ? "react" : "html"} /> : <IrisBlock source={p.source} streaming={false} threadId={threadId} mode="panel" stateKey={null} fromFile={p.fromFile === true} bare />}
    </div>
  );
}

declare const __BB_PLUGIN_ID__: string | undefined;
const PLUGIN_ID = typeof __BB_PLUGIN_ID__ === "string" ? __BB_PLUGIN_ID__ : "iris";
/** A dev copy (bb-plugin-iris-dev-*) renders ```<its id> blocks so it never collides with the live Iris. */
const LANG = PLUGIN_ID === "iris" ? "iris" : PLUGIN_ID;
const DOCUMENTS = PLUGIN_ID === "iris" ? ["iris-preview", "inline-vis"] : [`${LANG}-preview`];
const DocumentFence = experimental_lazy(() => import("./ui/documents").then((m) => ({ default: m.DocumentFence })));
const DocumentDirective = experimental_lazy(() => import("./ui/documents").then((m) => ({ default: m.DocumentDirective })));
const DocumentOpener = experimental_lazy(() => import("./ui/documents").then((m) => ({ default: m.DocumentOpener })));

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "iris-composers", component: ComposerBridge });
  app.slots.experimental_codeFenceRenderer({ id: "iris", languages: [LANG, `${LANG}-app`, `${LANG}-react`], component: Fence });
  app.slots.experimental_codeFenceRenderer({ id: "iris-preview", languages: DOCUMENTS, component: DocumentFence });
  for (const id of DOCUMENTS) app.slots.messageDirective({ id, component: DocumentDirective });
  app.slots.fileOpener({ id: DOCUMENT_OPENER, title: "Iris document", extensions: [], component: DocumentOpener });
  app.slots.pendingInteraction({ id: "iris-ask", component: AskPicker });
  // ::iris{file="$BB_THREAD_STORAGE/status.iris"}: a card that lives in a file, inline in the message, following the file.
  app.slots.messageDirective({ id: LANG, component: FileCardDirective });
  app.slots.experimental_tab({
    id: "iris-card",
    title: "Iris card",
    icon: `${PLUGIN_ID}/mark`,
    layout: "flush",
    context: { kind: "thread" },
    availability: "action",
    component: ({ threadId, params }) => <CardTab threadId={threadId} params={params} />,
  });
  // A pinned card shows in the thread context card where bb has it on, and in the thread's Info tab everywhere.
  app.slots.experimental_threadContextCardSection({ id: "iris-pinned", group: "iris", component: ({ threadId }) => <PinnedCardSection threadId={threadId} /> });
  app.slots.experimental_threadInfoSection({ id: "iris-pinned-info", group: "iris", component: ({ threadId }) => <PinnedInfoSection threadId={threadId} /> });
  // "2 pinned" above the composer: a click opens the pinned cards right there (the phone's quickest way to them).
  // bb shows the banner part only in panes without the context card, which holds the pins already.
  app.slots.experimental_threadContextItem({
    id: "iris-pinned-chip",
    title: "Pinned cards",
    group: "2_iris",
    banner: { summary: PinnedChip, details: PinnedChipDetails, useVisible: usePinnedChipVisible },
    card: { section: PinnedChipCardPart },
  });
  // The status card (iris_status) in one line under the thread header, behind the statusRow setting (off by default).
  app.slots.experimental_threadHeaderRow({ id: "iris-status-row", component: StatusHeaderRow });
  // A pin's alert turning true: a toast in every open bb window, a desktop notification where allowed.
  app.slots.experimental_appOverlay({ id: "iris-pin-alerts", component: PinAlertOverlay });
  // bb's home page: every thread's pinned cards, live, newest first; a thread's title opens it.
  app.slots.homepageSection({ id: "iris-pinned-home", title: "Pinned cards", component: PinnedHome });
  // Prose you'd rather see as a card: one click puts the request in the composer, ready to send.
  app.slots.messageAction({
    id: "iris-as-card",
    title: "Show as an Iris card",
    icon: `${PLUGIN_ID}/mark`,
    run: ({ message, selectedText, composer }) => {
      if (!composer) return;
      const part = selectedText?.trim();
      const text = part
        ? `Show this as an Iris card:\n> ${part.slice(0, 2000).replace(/\n/g, "\n> ")}`
        : message.role === "assistant"
          ? "Show your answer above as an Iris card."
          : "Answer that with an Iris card.";
      composer.insert(text, { at: "end", block: true });
      composer.focus();
    },
  });
  app.composer.experimental_registerCommand({
    id: "iris-ask-card",
    title: "Iris: show that as a card",
    run: ({ composer }) => {
      composer.insert("Show that as an Iris card.", { at: "end", block: true });
      composer.focus();
    },
  });
  app.slots.experimental_messageMetadata?.({ id: "iris-media-strip", placement: "above", component: MessageMediaStrip });
  app.slots.fileOpener?.({ id: "iris-viewer", title: "Iris", extensions: ["iris"], component: IrisFileOpener });
  app.slots.navPanel({ id: "gallery", title: PLUGIN_ID === "iris" ? "Iris" : `Iris (${PLUGIN_ID})`, icon: `${PLUGIN_ID}/mark`, path: "gallery", component: GalleryPage });
});
