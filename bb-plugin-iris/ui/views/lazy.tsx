// Views that live in on-demand chunks. The main bundle keeps only this shell:
// it loads the chunk (for heavy views, once the element nears the screen),
// shows a placeholder meanwhile, and then renders the chunk's view with the
// same props. Chunk views see the card through "@iris/ui" (ui/chunk-api.ts).

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { type ChunkName, loadChunk } from "../chunks";
import type { View, ViewProps } from "../render";
import { InlineError } from "../render";
import { Shimmer } from "./kit";
import { ProposalsFallbackView } from "./proposals-fallback";

type ChunkViews = Record<string, View>;
const loaded = new Map<ChunkName, ChunkViews>();

function lazyView(chunk: ChunkName, name: string, opts: { height: number; whenNear?: boolean; inline?: (p: ViewProps) => boolean; fallback?: View }): View {
  function LazyView(p: ViewProps) {
    const [mod, setMod] = useState<ChunkViews | null>(() => loaded.get(chunk) ?? null);
    const [error, setError] = useState<string | null>(null);
    const [near, setNear] = useState(!opts.whenNear);
    const spot = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
      if (near || mod) return;
      const el = spot.current;
      if (!el || typeof IntersectionObserver === "undefined") return setNear(true);
      const io = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: "600px" });
      io.observe(el);
      return () => io.disconnect();
    }, [near, mod]);
    useEffect(() => {
      if (mod || !near) return;
      let alive = true;
      loadChunk<ChunkViews>(chunk).then(
        (m) => {
          loaded.set(chunk, m);
          if (alive) setMod(m);
        },
        (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
      );
      return () => {
        alive = false;
      };
    }, [mod, near]);
    // A client that cannot load the chunk still gets a usable plain version where one exists.
    if (error) return opts.fallback ? <opts.fallback {...p} /> : <InlineError error={new Error(`this part of Iris could not load: ${error}`)} context={`<${name}>`} />;
    const Real = mod?.[`${name}View`];
    if (!Real) {
      if (opts.inline?.(p)) {
        return <span ref={spot as unknown as RefObject<HTMLSpanElement | null>} className="iris-shimmer inline-block h-[1em] w-16 rounded align-middle" aria-label="Loading" />;
      }
      const h = typeof p.props.height === "number" ? Math.max(80, Math.min(900, p.props.height)) : opts.height;
      return (
        <div ref={spot} className="min-w-0" style={{ height: h }}>
          <Shimmer className="size-full" />
        </div>
      );
    }
    return <Real {...p} />;
  }
  LazyView.displayName = `Lazy(${name})`;
  return LazyView;
}

export const QuizView = lazyView("play", "Quiz", { height: 220 });
export const FlashcardsView = lazyView("play", "Flashcards", { height: 240 });
export const WalkthroughView = lazyView("play", "Walkthrough", { height: 220 });
export const TimerView = lazyView("play", "Timer", { height: 72 });
export const ShaderView = lazyView("play", "Shader", { height: 240, whenNear: true });
export const SceneView = lazyView("scene", "Scene", { height: 320, whenNear: true });
export const SheetView = lazyView("sheet", "Sheet", { height: 260 });
export const HttpExchangeView = lazyView("inspect", "HttpExchange", { height: 220 });
export const WaterfallView = lazyView("inspect", "Waterfall", { height: 260 });
export const ErDiagramView = lazyView("inspect", "ErDiagram", { height: 320, whenNear: true });
export const QueryPlanView = lazyView("inspect", "QueryPlan", { height: 260 });
export const CodeTourView = lazyView("codework", "CodeTour", { height: 300 });
export const RedlineView = lazyView("codework", "Redline", { height: 160 });
export const TerminalReplayView = lazyView("codework", "TerminalReplay", { height: 360 });
export const DevServersView = lazyView("codework", "DevServers", { height: 140 });
export const WhiteboardView = lazyView("board", "Whiteboard", { height: 420 });
export const StringsTableView = lazyView("l10n", "StringsTable", { height: 320 });
export const VideoPlayerView = lazyView("assets", "VideoPlayer", { height: 300, whenNear: true });
export const AudioPlayerView = lazyView("assets", "AudioPlayer", { height: 120, whenNear: true });
export const FileTreeView = lazyView("assets", "FileTree", { height: 240, whenNear: true });
export const AssetGalleryView = lazyView("assets", "AssetGallery", { height: 240, whenNear: true });
export const FontPreviewView = lazyView("assets", "FontPreview", { height: 280, whenNear: true });
export const PdfViewerView = lazyView("pdf", "PdfViewer", { height: 560, whenNear: true });
export const CellsView = lazyView("tools", "Cells", { height: 200 });
export const TimeZonesView = lazyView("tools", "TimeZones", { height: 220 });
export const CronView = lazyView("tools", "Cron", { height: 260 });
export const DateDiffView = lazyView("tools", "DateDiff", { height: 220 });
export const ReleaseView = lazyView("tools", "Release", { height: 360 });
export const ReleaseSummaryView = lazyView("tools", "ReleaseSummary", { height: 320 });
export const BudgetView = lazyView("track", "Budget", { height: 220 });
export const ForecastView = lazyView("track", "Forecast", { height: 340 });
export const AccessibilityAuditView = lazyView("interact", "AccessibilityAudit", { height: 320, whenNear: true });
export const GeoHeatmapView = lazyView("interact", "GeoHeatmap", { height: 300, whenNear: true });
export const EditableBoardView = lazyView("interact", "EditableBoard", { height: 200 });
export const CompareGridView = lazyView("compare", "CompareGrid", { height: 320, whenNear: true });
export const VideoCompareView = lazyView("compare", "VideoCompare", { height: 340, whenNear: true });
export const VariantsView = lazyView("review", "Variants", { height: 360 });
export const MarkUpView = lazyView("review", "MarkUp", { height: 360, whenNear: true });
export const DocReviewView = lazyView("review", "DocReview", { height: 320 });
export const RankView = lazyView("review", "Rank", { height: 220 });
export const ScreensView = lazyView("review", "Screens", { height: 320, whenNear: true });
export const ProposalsView = lazyView("review", "Proposals", { height: 260, fallback: ProposalsFallbackView });

/** Variants draws its Variant children itself; a stray Variant shows its content. */
export function VariantView({ children }: { children?: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-3">{children}</div>;
}
export const EvalReportView = lazyView("agents", "EvalReport", { height: 320 });
export const AgentTraceView = lazyView("agents", "AgentTrace", { height: 300 });
export const ContextMeterView = lazyView("agents", "ContextMeter", { height: 200 });
export const ToolCallView = lazyView("agents", "ToolCall", { height: 40 });
export const TestHistoryView = lazyView("debug", "TestHistory", { height: 240 });
export const FlamegraphView = lazyView("debug", "Flamegraph", { height: 360, whenNear: true });
export const BisectView = lazyView("debug", "Bisect", { height: 260 });
export const BlastRadiusView = lazyView("debug", "BlastRadius", { height: 300 });
export const SchemaDiffView = lazyView("debug", "SchemaDiff", { height: 300 });
export const DecisionLogView = lazyView("craft", "DecisionLog", { height: 320 });
export const ThemePreviewView = lazyView("craft", "ThemePreview", { height: 360 });
export const DataGridView = lazyView("datagrid", "DataGrid", { height: 320 });
export const GraphView = lazyView("graph-view", "Graph", { height: 340, whenNear: true });
export const MathView = lazyView("math-view", "Math", { height: 48, inline: (p) => p.props.inline === true });
export const FunctionPlotView = lazyView("math-view", "FunctionPlot", { height: 260 });
export const AcceptanceView = lazyView("evidence", "Acceptance", { height: 240 });
export const CompareView = lazyView("evidence", "Compare", { height: 300, whenNear: true });
export const ProvenanceView = lazyView("evidence", "Provenance", { height: 180 });
export const GalleryView = lazyView("media-design", "Gallery", { height: 260, whenNear: true });
export const HotspotsView = lazyView("media-design", "Hotspots", { height: 300, whenNear: true });
export const MapView = lazyView("media-design", "Map", { height: 320, whenNear: true });
export const PhotoSearchView = lazyView("media-design", "PhotoSearch", { height: 280, whenNear: true });
export const AnnotateView = lazyView("media-design", "Annotate", { height: 300, whenNear: true });
export const DeviceFrameView = lazyView("media-design", "DeviceFrame", { height: 320, whenNear: true });
export const SwatchesView = lazyView("media-design", "Swatches", { height: 220 });
export const TypeSpecimenView = lazyView("media-design", "TypeSpecimen", { height: 220 });
export const ChangesView = lazyView("live", "Changes", { height: 240 });
export const CommitsView = lazyView("live", "Commits", { height: 220 });
export const EnvironmentsView = lazyView("live", "Environments", { height: 180 });
export const PipelineView = lazyView("live", "Pipeline", { height: 220 });
export const PullRequestView = lazyView("live", "PullRequest", { height: 200 });
export const ThreadsView = lazyView("live", "Threads", { height: 200 });
export const ThreadStatusView = lazyView("status", "ThreadStatus", { height: 160 });
export const LiveLogView = lazyView("livecards", "LiveLog", { height: 240 });
export const LiveProgressView = lazyView("livecards", "LiveProgress", { height: 120 });

// Added together in 1.21: five chunks, a catalog file each (core/catalog/<chunk>.ts).
export const PullRequestsView = lazyView("bbwork", "PullRequests", { height: 240, whenNear: true });
export const CatchUpView = lazyView("bbwork", "CatchUp", { height: 300, whenNear: true });
export const InboxView = lazyView("bbwork", "Inbox", { height: 200, whenNear: true });
export const AutomationsView = lazyView("bbwork", "Automations", { height: 220, whenNear: true });
export const UsageLimitsView = lazyView("bbsystem", "UsageLimits", { height: 180, whenNear: true });
export const MachinesView = lazyView("bbsystem", "Machines", { height: 200, whenNear: true });
export const ThreadTimelineView = lazyView("bbsystem", "ThreadTimeline", { height: 260, whenNear: true });
export const CommandView = lazyView("bbsystem", "Command", { height: 120, whenNear: true });
export const ActionLogView = lazyView("bbsystem", "ActionLog", { height: 220, whenNear: true });
export const ClaimsView = lazyView("proof", "Claims", { height: 260, whenNear: true });
export const RunHistoryView = lazyView("proof", "RunHistory", { height: 200, whenNear: true });
export const DistributionView = lazyView("proof", "Distribution", { height: 260, whenNear: true });
export const SourcesView = lazyView("proof", "Sources", { height: 180, whenNear: true });
export const TradeoffsView = lazyView("proof", "Tradeoffs", { height: 280, whenNear: true });
export const WorkGraphView = lazyView("repo", "WorkGraph", { height: 360, whenNear: true });
export const TreemapView = lazyView("repo", "Treemap", { height: 320, whenNear: true });
export const DiffReviewView = lazyView("repo", "DiffReview", { height: 360, whenNear: true });
export const GitGraphView = lazyView("repo", "GitGraph", { height: 320, whenNear: true });
export const ApiExplorerView = lazyView("repo", "ApiExplorer", { height: 360, whenNear: true });
export const EnvCheckView = lazyView("apps", "EnvCheck", { height: 220, whenNear: true });
export const CrashesView = lazyView("apps", "Crashes", { height: 280, whenNear: true });
export const AppPreviewView = lazyView("apps", "AppPreview", { height: 480, whenNear: true });
export const ScreenFlowView = lazyView("apps", "ScreenFlow", { height: 360, whenNear: true });
export const MotionCurveView = lazyView("apps", "MotionCurve", { height: 260, whenNear: true });
export const QrCodeView = lazyView("apps", "QrCode", { height: 200, whenNear: true });
