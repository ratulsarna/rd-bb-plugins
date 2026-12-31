// What chunks may use from the main bundle, imported in chunk sources as
// "@iris/ui". Chunks must use these instances, not their own copies: useEnv
// reads the card's context, and a second copy of it would be a different
// context. Getters keep this safe across the import cycle with render.tsx.
// Only functions belong here: the chunk shim calls through to the current
// main bundle, so a plugin reload never leaves a chunk on stale bindings.

import { chunkEntryUrl, loadChunk, loadStyle, sampleUrl } from "./chunks";
import { useEnv } from "./env";
import { hexColor, themeVar, useGlSlot } from "./gl";
import { inkOn, sequentialRamp, toneColor } from "./palette";
import { InlineError, renderElementValue, renderNodes, renderValue } from "./render";
import { findComponent } from "../core/catalog/runtime";
import { AppFrame } from "./app-frame";
import { options, same, useBound } from "./views/inputs";
import { OpenImage, OpenImageCorner } from "./open-image";
import { runCells } from "../core/compute";
import { Prose } from "./views/prose";
import { Chip, Glyph, Shimmer, cn, fmt, inkFor, num, str, useTone } from "./views/kit";
import { imageError, literalStrings, useLoadedImage, useLoadedImages } from "./files";
import { useWipeDrag } from "./wipe";
import { rovingTarget, useRovingGroup } from "./roving";
import { useNow, usePausableInterval } from "./timers";
import { useWidth } from "./use-width";
import { hostBindsKeys, useQuestionHost } from "./question-host";
import { Diff, LogLine, SourceCode, WrapLinesButton, useLongLines } from "./line-wrap";

export type { GlSlot } from "./gl";
export type { ImageState } from "./files";
export type { ViewerImage } from "./image-viewer";
export { chunkEntryUrl, loadChunk, loadStyle, sampleUrl };
export { Chip, Glyph, InlineError, literalStrings, Prose, Shimmer, cn, fmt, hexColor, imageError, inkFor, num, sequentialRamp, str, themeVar, useEnv, useGlSlot };
export { renderElementValue, renderNodes, renderValue, runCells };
export { AppFrame, OpenImage, OpenImageCorner, findComponent, options, same, useBound, useLoadedImage, useLoadedImages, useTone };
export { inkOn, toneColor, useWipeDrag };
export { rovingTarget, useNow, usePausableInterval, useRovingGroup, useWidth };
export { hostBindsKeys, useQuestionHost };
export { Diff, LogLine, SourceCode, WrapLinesButton, useLongLines };
export type { QuestionHost } from "./question-host";

export const CHUNK_API = {
  get useEnv() { return useEnv; },
  get InlineError() { return InlineError; },
  get Prose() { return Prose; },
  get Chip() { return Chip; },
  get Glyph() { return Glyph; },
  get Shimmer() { return Shimmer; },
  get cn() { return cn; },
  get fmt() { return fmt; },
  get inkFor() { return inkFor; },
  get num() { return num; },
  get str() { return str; },
  get useGlSlot() { return useGlSlot; },
  get hexColor() { return hexColor; },
  get themeVar() { return themeVar; },
  get sampleUrl() { return sampleUrl; },
  get chunkEntryUrl() { return chunkEntryUrl; },
  get loadChunk() { return loadChunk; },
  get loadStyle() { return loadStyle; },
  get renderElementValue() { return renderElementValue; },
  get renderValue() { return renderValue; },
  get runCells() { return runCells; },
  get sequentialRamp() { return sequentialRamp; },
  get toneColor() { return toneColor; },
  get inkOn() { return inkOn; },
  get imageError() { return imageError; },
  get literalStrings() { return literalStrings; },
  get useWipeDrag() { return useWipeDrag; },
  get renderNodes() { return renderNodes; },
  get findComponent() { return findComponent; },
  get AppFrame() { return AppFrame; },
  get OpenImage() { return OpenImage; },
  get OpenImageCorner() { return OpenImageCorner; },
  get useBound() { return useBound; },
  get options() { return options; },
  get same() { return same; },
  get useLoadedImage() { return useLoadedImage; },
  get useLoadedImages() { return useLoadedImages; },
  get useTone() { return useTone; },
  get useRovingGroup() { return useRovingGroup; },
  get rovingTarget() { return rovingTarget; },
  get useNow() { return useNow; },
  get usePausableInterval() { return usePausableInterval; },
  get useWidth() { return useWidth; },
  get useQuestionHost() { return useQuestionHost; },
  get hostBindsKeys() { return hostBindsKeys; },
  get Diff() { return Diff; },
  get LogLine() { return LogLine; },
  get SourceCode() { return SourceCode; },
  get WrapLinesButton() { return WrapLinesButton; },
  get useLongLines() { return useLongLines; },
};
