import type { Bar } from "../types/bars.js";
import type { AnalysisResult, AnalyzeResult } from "../types/analysis.js";
import { fillSummary } from "../utils/summary.js";
import { toTimeString } from "../utils/time.js";
import {
  assertTrendFormBars,
  EMPTY_FORM_EVIDENCE,
  extremeLevels,
  formEvidence,
  resolveTrendFormSwingSpan,
  trendFormSegments,
  type FormItemEvidence,
  type FormSegment,
  type TrendFormOptions,
} from "../utils/trendFormSpan.js";

const FUNCTION_ID = "classifyTightChannel";

const SUMMARY = "tight={count}; last={lastName}";

export type ClassifyTightChannelOptions = TrendFormOptions;

export type TightChannelEvidence = {
  items: FormItemEvidence[];
};

/** One tight channel per run of shallow single-leg pullbacks. A miss is a single `unclear` result. */
export function classifyTightChannel(
  bars: Bar[],
  options?: ClassifyTightChannelOptions,
): AnalysisResult<TightChannelEvidence> {
  assertTrendFormBars(bars, FUNCTION_ID);
  const swingSpan = resolveTrendFormSwingSpan(options, FUNCTION_ID);
  const segments = trendFormSegments(bars, swingSpan).filter((segment) => segment.kind === "tight");
  if (segments.length === 0) return assemble([unclearResult(bars)], [EMPTY_FORM_EVIDENCE]);
  return assemble(
    segments.map((segment) => toResult(bars, segment)),
    segments.map((segment) => formEvidence(segment)),
  );
}

function toResult(bars: readonly Bar[], segment: FormSegment): AnalyzeResult {
  return {
    name: segment.direction === "bull" ? "tight_bull_channel" : "tight_bear_channel",
    range: {
      start: toTimeString(bars[segment.startIndex]!.time),
      end: toTimeString(bars[segment.endIndex]!.time),
    },
    levels: extremeLevels(bars, segment.startIndex, segment.endIndex),
  };
}

function unclearResult(bars: readonly Bar[]): AnalyzeResult {
  return {
    name: "unclear",
    range: {
      start: toTimeString(bars[0]!.time),
      end: toTimeString(bars[bars.length - 1]!.time),
    },
    levels: [],
  };
}

function assemble(
  results: AnalyzeResult[],
  items: FormItemEvidence[],
): AnalysisResult<TightChannelEvidence> {
  const last = results[results.length - 1]!;
  const count = results.filter((item) => item.name !== "unclear").length;
  return {
    functionId: FUNCTION_ID,
    results,
    summary: fillSummary(SUMMARY, { count, lastName: last.name }),
    confidence: 1,
    evidence: { items },
  };
}
