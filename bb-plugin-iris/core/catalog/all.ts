// Every component, in prompt order. Only the catalog files: scripts/build-chunks.mjs
// loads this to generate runtime-data.ts, so it must not import ./runtime.
import { CHARTS, CODE, DIAGRAMS, PROJECT } from "./work";
import { CONTENT, DATA, LAYOUT } from "./core";
import { INPUTS, PICKERS, PLANNING } from "./plan";
import { EVIDENCE } from "./evidence";
import { LIVE_PROJECT } from "./live";
import { DESIGN, MEDIA } from "./media";
import { DATA_EXPLORE, GRAPHS, LIVE_CARDS, MATH } from "./explore";
import { GRAPHICS, LEARNING } from "./learn";
import { API, SHEETS } from "./inspect";
import { REVIEW, TERMINAL } from "./review";
import { LOCALIZATION, WHITEBOARD } from "./board";
import { FILES, PLAYERS } from "./files";
import { COMPUTE, RELEASE, TIME } from "./tools";
import { ACCESSIBILITY, GEO } from "./interact";
import { TRACKING } from "./track";
import { AGENTS, DEBUG, DECISIONS, SCHEMA_DIFF, TEST_HISTORY, THEME_PREVIEW } from "./agents";
import { BBWORK } from "./bbwork";
import { BBSYSTEM } from "./bbsystem";
import { PROOF } from "./proof";
import { REPO } from "./repo";
import { APPS } from "./apps";
import type { ComponentSpec } from "./spec";

export const CATALOG: readonly ComponentSpec[] = [...LAYOUT, ...CONTENT, ...DATA, ...CHARTS, ...DIAGRAMS, ...CODE, ...PROJECT, ...TEST_HISTORY, ...AGENTS, ...DEBUG, ...EVIDENCE, ...LIVE_PROJECT, ...PLANNING, ...DECISIONS, ...INPUTS, ...PICKERS, ...MEDIA, ...DESIGN, ...THEME_PREVIEW, ...DATA_EXPLORE, ...MATH, ...GRAPHS, ...LIVE_CARDS, ...LEARNING, ...GRAPHICS, ...SHEETS, ...API, ...SCHEMA_DIFF, ...REVIEW, ...TERMINAL, ...WHITEBOARD, ...LOCALIZATION, ...PLAYERS, ...FILES, ...COMPUTE, ...TIME, ...RELEASE, ...ACCESSIBILITY, ...GEO, ...TRACKING, ...BBWORK, ...BBSYSTEM, ...PROOF, ...REPO, ...APPS];
