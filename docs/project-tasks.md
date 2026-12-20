# Project tasks

Local tracker when Linear is unavailable. Status: `todo` | `doing` | `done` | `blocked` | `deferred` | `superseded`.

Product goal / requirements: [`goal.md`](goal.md), [`requirements.md`](requirements.md).

Architecture: [`architecture/data.md`](architecture/data.md), [`architecture/analyze.md`](architecture/analyze.md), [`architecture/chart.md`](architecture/chart.md).

## Parent: Docs & product baseline

| ID | Task | Status | Notes |
|----|------|--------|-------|
| docs-goal-requirements | Goal + requirements docs | done | `docs/goal.md`, `docs/requirements.md` |
| docs-specification-modules | Module specs under `docs/specification/` | done | `data` / `analyze` / `chart` + README index |
| docs-architecture-data | Data module architecture doc | done | lean arc42; callers load `Bar[]`, analyzers stay fetch-free |
| docs-architecture-analyze | Analyze module architecture doc | done | lean arc42; `Bar[]` → `AnalysisResult`; pure, no fetch |
| docs-architecture-chart | Chart module architecture doc | done | lean arc42; `@trading-playback/kline-chart`; `setBars` + `layer_drawings`; no playback |

## Parent: FR-1 Data (MT5 + local persist)

| ID | Task | Status | Notes |
|----|------|--------|-------|
| scaffold-fetchBars | MT5 bars HTTP client | done | `src/data/fetchBars.ts` + mock tests |
| pull-bars-cli-fixture | CLI pull + local fixture loader | done | `scripts/pull-bars.ts`, `testdata/bars/` gitignored |
| docs-local-testdata | README + contract local fixture notes | done | |
| persist-store-schema | Local JSON store layout + write API | done | `src/data/barsStore.ts`; CLI uses `writeBarsFixture`; root `testdata/bars/` |
| persist-coverage | Query-window coverage check | done | `src/data/barsCoverage.ts` — v1 endpoint coverage (`barsCoverQuery`) |
| persist-read-through | Read-through + offline load | done | `src/data/loadBars.ts` — local hit / refresh / write-back / offline; mock tests |
| clip-query-window | Clip loaded bars to From/To | done | To-only was the latest 100 bars through now, so the chart did not move. `rangeQueryForLoad` adds `from = to - 100 * timeframeSeconds`; `clipBarsToQuery` drops opens outside the window. Count mode unchanged. Linear unavailable |
| persist-local-bars | *(umbrella)* Product persist + read-through / offline | superseded | Split into `persist-store-schema`, `persist-coverage`, `persist-read-through`. Engine = JSON files |
| persist-offline-sibling | Use another cache file when MT5 is down | done | A range query joins same-symbol, same-timeframe files when no single file covers the window. Linear unavailable |
| mt5-fetch-timeout | Abort MT5 bars after 5s | done | `fetchBarsWithMeta` uses `AbortSignal.timeout`. Timeout falls through to covering cache. Linear unavailable |
| bars-cache-replace | Keep the bars cache readable while it is refreshed | done | [JIU-342](https://linear.app/jiuong/issue/JIU-342). Rename a temp file over the fixture. Invalid JSON is a miss and still calls MT5. Identical in-flight loads share one fetch |

Order: `persist-store-schema` → `persist-coverage` → `persist-read-through` → `persist-offline-sibling` → `mt5-fetch-timeout`.

## Parent: FR-2 Analyze (price action)

### This phase (public types + scaffolding)

| ID | Task | Status | Notes |
|----|------|--------|-------|
| skill-kline-analyze-fn | Project Cursor skill for generating analyzers | done | `.cursor/skills/kline-analyze-fn/` |
| spec-classify-swing-trend | Spec for swing trend classifier | done | `docs/spec/classify-swing-trend.md` — reversal K2 segments; see `impl-classify-swing-trend` |
| scaffold-pkg-types | Node/TS/Vitest + bars types (`Bar`/`TimeFrame`) | done | `package.json`, `src/types/bars.ts` |
| docs-analyze-input-bars | Analyze Input = MT5 `Bar[]`; sync contracts | done | Drop `AnalyzeParams`; analyzers sync; no internal fetch |
| scaffold-types | Shared `AnalysisResult` / enums in `src/types` | done | `src/types/analysis.ts` mirrors skill types-contract; no `symbol`/`timeframe` on result |
| util-fill-summary | `fillSummary(template, vars)` helper | done | `src/utils/summary.ts` — `{key}` placeholders; missing/nullish throws |
| reshape-analysis-result | Move `range` / `levels` / `label` into `results: AnalyzeResult[]` | done | Breaking for the result type: `LevelPoint` removed; `Level` is `{ name, price, time }`. No concrete analyzers yet. No FR-2 Linear parent — tracked here |
| scaffold-analyze-module | Analyze package skeleton | done | `src/analyze/index.ts` + `tests/analyze/`; `AnalyzerFn` export. Concrete analyzers landed in later tasks |
| util-time-summary | *(renamed)* summary fill helper | superseded | Replaced by `util-fill-summary` |

Order: `scaffold-types` ∥ `util-fill-summary` → `scaffold-analyze-module` → `reshape-analysis-result`.

### classifySwingTrend

No FR-2 Linear parent — tracked here.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| impl-classify-swing-trend | Implement + unit tests | done | Originally reversal K2 segments; superseded by `swing-trend-via-legs` |
| spec-swing-trend-legs | Spec: leg-merge trends | done | `docs/spec/classify-swing-trend.md` — findSwings → findSwingLegs → merge; pullback = bar / leg / opposite trend |
| impl-swing-trend-legs | Replace cut with leg merge | done | `classifySwingTrend` reads `findSwingLegs`; covering opposite opens reverse trend |
| regress-pullback-twp | Downstream pullback / TWP | done | Fixtures use `swingSpan: 1`; `classifyPullback` / TWP forward `swingSpan` |
| swing-range-and-minor | Overlap → `trading_range`; nest short countertrends | done | At least 3 bars and span ≤ 1.5× average height → `trading_range`. A ≤3-bar countertrend inside a larger trend → `minor_*`, after the outer segments merge. No FR-2 Linear parent |
| swing-minor-display | Sidebar toggle for minor-cycle trends | done | Nested checkbox under Swing trend, default off. `visibleReviewResults` hides `minor_*` from the chart and name list. `trading_range` bands use `#d2a8ff` |
| swing-exclude-inner-range | Drop an inner range from a trend | done | Superseded then later removed by `swing-allow-range-overlap` |
| swing-exclude-any-range | Remove every shared range bar from a trend | done | Superseded by `swing-allow-range-overlap` |
| swing-share-range-last-leg | Share same-dir range last leg with following trend | done | Superseded by `swing-allow-range-overlap` |
| swing-allow-range-overlap | Trends may overlap `classifyTradingRange`; no hole cut | done | Removed `excludeInnerRanges` / last-leg share. Narrow whole-segment → `trading_range` kept. No FR-2 Linear parent |
| swing-hl-label-swap | Bull open `H1` / close `L1`; bear open `L1` / close `H1` | done | Superseded by `unify-hl-entry-counts` |
| unify-hl-entry-counts | `H1`–`H3`/`L1`–`L3` = Brooks entries; trend endpoints `Bull/BearTrendStart/End` | done | `entryCounts` = full-series adjacent helper only; SE / swingTrend H2·L2 = `secondEntries` hinges; overlay short labels. No FR-2 Linear parent |
| swing-ignore-time-hole | Do not let a time hole fail a trend | done | Staircase and single-leg checks skip a pair whose open-time gap is larger than the window’s smallest positive gap. Segment edges stay on reversal K2 |

### classifyReversalSignal

No FR-2 Linear parent — tracked here.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| spec-classify-reversal-signal | Spec for reversal-signal classifier | done | `docs/spec/classify-reversal-signal.md` |
| impl-classify-reversal-signal | Implement + unit tests | done | `src/analyze/classifyReversalSignal.ts`; labels `bull_reversal` / `bear_reversal` / `no_reversal`; levels `K1` / `K2` / `Confirm`. Consecutive same-direction signals collapse to the later one |
| adjust-reversal-signal-rules | Relax triple confirmation | done | Keep the first of a same-direction run. Add inside (K3 breaks K1) and engulf (K3 breaks K2). Next K1 may be the previous K3. Strict adjacent triple only |
| reversal-k1-engulf-skips-color | Skip K1 color after an engulf | done | When K1 engulfs the previous bar, legacy direction comes from K2/K3 geometry. The first bar still uses color |
| suspend-k1-color | Suspend K1 color | done | Legacy direction is only K2/K3 geometry. A doji may be K1. Inside and engulf rules unchanged |
| reversal-h1-l1 | Bull / bear pivot windows | done | Bull when K2 high is below both neighbors; bear when K2 low is above both. Both may emit. Docs avoid `H1`/`L1` names (reserved for entry anchors). Old geometry commented out |
| reversal-engulf-k4 | Engulf window uses K4 | done | When K3 engulfs K2, skip pivots. Only a higher K4 high is bull; only a lower K4 low is bear. Confirm is K4 |
| reversal-engulf-chain-color | Engulf chain uses the last bar’s color | done | Walk while each next bar engulfs the current one. Bullish close is bull; bearish close is bear; a doji emits nothing. Confirm is that bar |
| reversal-small-engulf-break | Small engulf reads the next break | done | Color-side excess above half the covered range still uses that bar’s color. A smaller excess reads the next bar’s one-sided break, or repeats the comparison when that bar also engulfs |
| reversal-gap-body | Count a gap as the next bar’s body | done | Gap up sets the compared open and low to the previous high. Gap down sets the compared open and high to the previous low. Level prices stay the printed high and low |
| reversal-time-hole | Compare across a time hole | done | Array neighbors stay one window when open times are hours apart. The gap-body rule still applies |

### classifyTradingRange

No FR-2 Linear parent — tracked here.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| spec-classify-trading-range | Spec for Brooks trading-range scan | done | `docs/spec/classify-trading-range.md`. New labels `broad_trading_range`, `tight_trading_range`, `barbwire`, `breakout_mode`. Levels `RangeHigh` / `RangeLow`. Does not reuse `trading_range` |
| util-swings | Shared swing high/low helper | done | `src/utils/swings.ts`. `swingSpan` default 2. Consecutive same-kind swings collapse to the more extreme price |
| impl-classify-trading-range | Implement + unit tests | done | `src/analyze/classifyTradingRange.ts`. Boundary drift / height strictly under 0.2. Shared bars keep the taller span; identical spans keep the tighter label |
| chart-trading-range-sidebar | Sidebar checkbox + horizontal high/low lines | done | `REVIEW_ANALYZERS` entry **Trading range**. Shared bars keep the larger high−low span, including a segment fully inside another. `RangeHigh` / `RangeLow` are horizontal lines covering every bar in the segment |
| util-single-leg-trend | Shared single-leg trend check | done | `src/utils/trendLeg.ts`. Skip inside bars. A pullback of at most 3 bars stays on the leg when the adverse break is at most half the average bar height and the next bar resumes |
| range-exclude-single-leg | Do not label a single leg as a range | done | `classifyTradingRange` drops the segment. `classifySwingTrend` keeps it as `bull_trend` / `bear_trend` instead of `trading_range` |
| review-prefer-range | Prefer a range that covers consecutive trends | done | `visibleReviewResults` hides two or more consecutive swing trends fully inside one trading-range segment. Side-by-side trends stay. Summary unchanged |
| tight-false-breakout | Keep a false break inside one tight range | done | Superseded by `tight-range-redefine`. Break distance is measured from the edges, not from the prior two bars |
| tight-mostly-trend | Drop a tight segment that is mostly one leg | done | Superseded by `tight-range-redefine`. A one-direction leg is not a range unless the bars are barbwire |
| tight-range-redefine | Redefine tight edges, structure, and breaks | done | Each edge is the first level, from the extreme inward, touched by two non-adjacent bars. The segment needs two opposite legs or barbwire. A poke of at least 1.5× the edge height ends the range before that bar. A smaller poke that returns within two bars stays, and the edge does not move to the wick. Overlap is handled by `range-keep-outer` |
| range-keep-outer | Keep the outer range when one contains another | done | Any shared bar, including full containment, keeps the larger high−low span and drops the other segment. Same edges are not merged |
| broad-from-swing-legs | Broad range is a swing-leg oscillation | done | `classifyTradingRange` broad segments come from `readSwingLegs`. Legs inside an extended `mergeLegsIntoTrends` result are excluded. Span is the first leg start through the last leg end. Tight labels unchanged |
| tight-min-four-span-one | Tight runs start at 4 bars; span 1 uses the same broad rules | done | `tightMinBars` default is 4. Three overlapping bars stay `unclear`. `swingSpan` 1 still needs two tests of each side and drops legs that make a new extreme. Linear unavailable |

### classifyPullback

No FR-2 Linear parent — tracked here.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| spec-classify-pullback | Spec for pullback classifier | done | `docs/spec/classify-pullback.md`. Labels `consolidation_pullback`, `bar_pullback`, `multi_leg_pullback`, `leg_pullback`. Levels `PullbackStart` / `PullbackExtreme`. Depth in `evidence.pullbacks[i]` |
| impl-classify-pullback | Implement + unit tests | done | `src/analyze/classifyPullback.ts`. Reuses `classifySwingTrend` and `classifyTradingRange`. Episode depth over the parent trend span, nearest fib 23.6 / 38.2 / 50 / 61.8 / 78.6 / 100. No chart sidebar |

### classifyTrendWithPullbacks

No FR-2 Linear parent — tracked here.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| spec-classify-trend-with-pullbacks | Spec for trend segments with inner pullbacks | done | `docs/spec/classify-trend-with-pullbacks.md`. Copies swing segments. Attaches `bar_pullback`, `multi_leg_pullback`, and `leg_pullback` that lie inside a major trend. Skips `consolidation_pullback` |
| impl-classify-trend-with-pullbacks | Implement + unit tests | done | `src/analyze/classifyTrendWithPullbacks.ts`. Does not import pullback from swing. Sidebar checkbox is `chart-trend-with-pullbacks-sidebar` |

## Parent: Brooks atoms (spec only)

No FR-2 Linear parent. Specs are done. Implementation progress is in [`tasks/README.md`](tasks/README.md). Thresholds stay unset until that task writes them into its spec. Chart sidebar is out of these tasks.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| spec-brooks-shared | Shared I/O, boundaries, constraints, helper list | done | `docs/spec/brooks-shared.md`. Bar geometry defaults are fixed there. `BarHigh` / `BarLow` / `LegStart` / `LegEnd` / `GapNear` / `GapFar` are in `src/types` |
| util-bar-metrics | Bar range, body, tails, close location | done | `src/utils/barMetrics.ts`. Numbers only. Zero range close location is `0.5` |
| util-bar-predicates | Doji, trend bar, inside, outside, shaved, runs | done | `src/utils/barPredicates.ts`. Doji `0.25`, trend body `0.5`, consecutive default `2`. `classifyTradingRange` barbwire calls `isDoji` |
| impl-classify-trend-bar | One trend bar per result | done | `src/analyze/classifyTrendBar.ts`. `evidence.items[i].shaved` |
| impl-classify-doji | One doji per result | done | `src/analyze/classifyDoji.ts`. Uses `isDoji` |
| impl-classify-inside-bar | One inside bar per result | done | `src/analyze/classifyInsideBar.ts`. Consecutive insides stay separate |
| impl-classify-outside-bar | One outside bar per result | done | `src/analyze/classifyOutsideBar.ts`. No direction |
| util-gap-body | Fold a gap into the next compared body | done | `src/utils/gapBody.ts` `withGapBody`. `classifyReversalSignal` calls it. Labels unchanged |
| util-body-gaps | List adjacent body gaps and the fill index | done | `src/utils/bodyGaps.ts` `findBodyGaps`. Uses `withGapBody`. No `AnalysisResult` |
| util-swing-legs | Pair swings into legs | done | `src/utils/swingLegs.ts` `findSwingLegs`. Forwards `swingSpan` to `findSwings`. Same-direction legs stay separate |
| util-prior-trend-impulse-extremes | Prior completed impulse ends at a bar | removed | SE 止损改 Fib P1 后无调用方；源码已删 |
| impl-classify-swing-leg | One swing leg per result | done | `src/analyze/classifySwingLeg.ts`. Labels `bull_leg` / `bear_leg`. Levels `LegStart` / `LegEnd`. No chart sidebar |
| impl-classify-body-gap | One body gap per result | done | `src/analyze/classifyBodyGap.ts`. Labels `open_body_gap` / `filled_body_gap`. Levels `GapNear` / `GapFar`. Calls `findBodyGaps` only. Sidebar is `chart-body-gap-sidebar` |
| util-price-cluster | Absolute price tolerance | done | `src/utils/priceCluster.ts` `pricesWithin`. Caller supplies tolerance. No default ratio. No `AnalysisResult` |
| util-trendline | Channel rails from adjacent swing legs | done | `src/utils/trendline.ts` `channelFromLegs`, `railPriceAt`, `closesBeyond`. Adjacent same-direction legs, both rails slope with the legs. Close only. No `AnalysisResult` |
| impl-classify-channel | One channel per redrawn leg pair | done | `src/analyze/classifyChannel.ts`. Labels `bull_channel` / `bear_channel`. Levels `ChannelHigh1`–`ChannelLow2`. `evidence.items[i].overshoot` is a wick beyond a rail with the close still inside. No chart sidebar |
| impl-classify-extreme-retest | Inside retest of a prior swing | done | `src/analyze/classifyExtremeRetest.ts`. Labels `higher_low` / `lower_high`. Levels `PriorExtreme` / `Retest`. Omitted tolerance is `0.25` × average `barRange`. No chart sidebar |
| impl-classify-trendline-break | Close beyond the countertrend rail | done | `src/analyze/classifyTrendlineBreak.ts`. Labels `bull_line_break` / `bear_line_break`. Levels `BreakBar` plus the broken rail's two touches. Scans from the bar after the later touch until the next same-direction channel leaves this one. Sidebar is `chart-trendline-break-sidebar` |
| util-measured-move | Project a price from an anchor | done | `src/utils/measuredMove.ts` `projectMeasuredMove`. `up` adds the magnitude; `down` subtracts it. Magnitude `0` returns the anchor. No `AnalysisResult` |
| util-fib-retracement | Fibonacci retracement prices from bar extremes | done | `src/utils/fibonacci.ts` `projectFibRetracement` / `fibRetracementFromBars`. Direction from which extreme appears first. Defaults include `0` and `1`. Same-bar or zero range → `null`. Extension is a separate util. No `AnalysisResult` |
| util-fib-extension | Fibonacci extension prices from V1/V2/V3 | done | `src/utils/fibonacci.ts` `projectFibExtension` / `fibExtensionFromBars`. Window high/low as V1/V2 by time; opposite extreme after V2 is V3. `price = V3 + r*(V2−V1)`. Defaults include levels above 1. Independent of retracement. No `AnalysisResult` |
| impl-classify-range-break | First close beyond a trading range | done | `src/analyze/classifyRangeBreak.ts`. Label `range_break`. Levels `BreakBar` / `BrokenEdge`. One close per `classifyTradingRange` segment. No chart sidebar |
| range-break-measured | Flag a one-range-height spike | done | `evidence.items[].measured`. Break bar and the next bar. Does not change which close is `range_break`. Equality counts |
| util-setup-prices | Entry, stop, and target prices | done | `src/utils/setupPrices.ts` `entryBeyond`, `stopBeyond`, `targetFrom`. Omitted tick leaves the extreme. `targetFrom` forwards a given price. No `AnalysisResult` |
| impl-classify-follow-through | Trend-bar run after a range break | done | `src/analyze/classifyFollowThrough.ts`. Label `follow_through`. Levels `BreakBar` / `FollowBar` / `BrokenEdge`. Minimum length is `FOLLOW_THROUGH_BARS`. No chart sidebar |
| impl-classify-failed-breakout | Range break that returns inside | done | `src/analyze/classifyFailedBreakout.ts`. Label `failed_breakout`. No matching `follow_through` and `measured` is false. Levels `BreakBar` / `ReturnBar` / `SignalBar` / `Entry` / `Stop` / `TP1`–`TP3`. Stop unchanged. No chart sidebar |
| failed-breakout-targets | Three take-profit levels | done | `TP1` is half a range height from entry and is the win-rate target. `TP2` is the opposite edge. `TP3` is one more height beyond `TP2`. A `measured` break is not a failure |
| impl-classify-second-entry | Pullback-window H2/L2 with fib extension TPs | done | `classifySecondEntry` + `findSecondEntriesFrom`. Default `high2`/`low2`. P1–P3 / TP1–TP4. SwingTrend attaches `H2`/`L2`. No chart sidebar |
| se-entry-evidence | Second entry bar and pullback evidence | done | `evidence.items` records K1/K2 facts and pullback geometry. Does not change which `highN`/`lowN` is emitted. Linear unavailable |
| trade-manager-protocol | Post-fill adjust, exit, and add protocol | done | Types on `setupMeasure`. `assembleTradeManager` composes judges. `scanTrade` does not call the manager. Linear unavailable |
| se-entry-count | Second entry ordinal switch | done | `entryCount` integer `>= 1`, default 2. Emits `highN`/`lowN`. Review `H/L` input. SwingTrend stays `H2`/`L2`. Linear [JIU-329](https://linear.app/jiuong/issue/JIU-329/second-entry入场序号开关-entrycount) |
| impl-classify-signal-bar | Qualified swing signal bars | done | `src/analyze/classifySignalBar.ts`. Labels `bull_signal_bar` / `bear_signal_bar`. Close in the outer third and adverse tail at most `0.25` of the range. No chart sidebar |
| impl-classify-climax | Trend-bar run or doubled leg | done | `src/analyze/classifyClimax.ts`. Labels `buy_climax` / `sell_climax`. Three trend bars, or a later leg at least twice the previous. No chart sidebar |
| impl-classify-breakout-pullback | Pullback to a broken edge after follow-through | done | `src/analyze/classifyBreakoutPullback.ts`. Label `breakout_pullback`. First opposite leg within `0.25` of average bar range. No chart sidebar |
| impl-classify-micro-double | Adjacent equal highs or lows | done | `src/analyze/classifyMicroDouble.ts`. Labels `micro_double_top` / `micro_double_bottom`. Omitted tolerance is `0.25` × average `barRange`. An outside second bar is skipped. No chart sidebar |
| impl-classify-double-top-bottom | Two swings in one price band | done | `src/analyze/classifyDoubleTopBottom.ts`. Labels `double_top` / `double_bottom`. Swings come from `findSwings`. Same default tolerance. No chart sidebar |
| impl-classify-wedge | Three same-direction pushes | done | `src/analyze/classifyWedge.ts`. Labels `wedge_top` / `wedge_bottom`. Levels `Push1`–`Push3`. `evidence.items[i].role` is `flag` or `reversal`. No chart sidebar |
| impl-classify-major-trend-reversal | Break plus the next inside retest | done | `src/analyze/classifyMajorTrendReversal.ts`. Labels `bull_major_reversal` / `bear_major_reversal`. Target height is the matched channel's touch span. No chart sidebar |
| spec-classify-trend-bar | Trend-bar spec | done | `docs/spec/classify-trend-bar.md` |
| spec-classify-doji | Doji spec | done | `docs/spec/classify-doji.md` |
| spec-classify-inside-bar | Inside-bar spec | done | `docs/spec/classify-inside-bar.md` |
| spec-classify-outside-bar | Outside-bar spec | done | `docs/spec/classify-outside-bar.md` |
| spec-classify-swing-leg | Swing-leg spec | done | `docs/spec/classify-swing-leg.md` |
| spec-classify-body-gap | Body-gap spec | done | `docs/spec/classify-body-gap.md`. Later impl extracts `withGapBody` from `classifyReversalSignal` |
| spec-classify-channel | Channel spec | done | `docs/spec/classify-channel.md` |
| spec-classify-trendline-break | Trendline-break spec | done | `docs/spec/classify-trendline-break.md` |
| spec-classify-extreme-retest | Extreme-retest spec | done | `docs/spec/classify-extreme-retest.md` |
| spec-classify-range-break | Range-break spec | done | `docs/spec/classify-range-break.md` |
| spec-classify-follow-through | Follow-through spec | done | `docs/spec/classify-follow-through.md` |
| spec-classify-failed-breakout | Failed-breakout spec | done | `docs/spec/classify-failed-breakout.md` |
| spec-classify-second-entry | Second-entry spec | done | `docs/spec/classify-second-entry.md` |
| spec-classify-signal-bar | Signal-bar spec | done | `docs/spec/classify-signal-bar.md` |
| spec-classify-breakout-pullback | Breakout-pullback spec | done | `docs/spec/classify-breakout-pullback.md` |
| spec-classify-climax | Climax spec | done | `docs/spec/classify-climax.md` |
| spec-classify-wedge | Wedge spec | done | `docs/spec/classify-wedge.md` |
| spec-classify-double-top-bottom | Double top/bottom spec | done | `docs/spec/classify-double-top-bottom.md` |
| spec-classify-micro-double | Micro double spec | done | `docs/spec/classify-micro-double.md` |
| spec-classify-major-trend-reversal | Major-trend-reversal spec | done | `docs/spec/classify-major-trend-reversal.md` |

## Parent: Brooks entry measure

No FR-2 Linear parent. Task index: [`tasks/README.md`](tasks/README.md) § P7. Shared rules land in `docs/spec/setup-measure.md` with `util-setup-measure`. Measure functions return `SetupReport`, not `AnalysisResult`. Review measure-tree sidebar lives under FR-3 (`chart-measure-tree-*`). Signal bars and micro doubles are out.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| util-setup-measure | Reward/risk, outcome, and win-rate summary | done | `src/utils/setupMeasure.ts`. Direction stays `up` / `down`. Writes `docs/spec/setup-measure.md` |
| neckline-on-double | Emit the double's neckline | done | `Neckline` on every `classifyDoubleTopBottom` pair. No `Target` on the atom |
| impl-measure-second-entry | Measure highN / lowN with TP1 | done | Depends on `util-setup-measure`. Target is `TP1`. `basis` follows `entryCount` |
| impl-measure-failed-breakout | Measure failed breakouts | done | Depends on `util-setup-measure`. Win rate uses `TP1`. `TP2` and `TP3` are drawn only |
| impl-measure-breakout-pullback | Measure breakout pullbacks | done | Depends on `util-setup-measure` |
| impl-measure-wedge | Measure triggered wedges | done | Depends on `util-setup-measure`. Skips wedges with no `Entry`. Copies `role` onto `context` |
| impl-measure-major-trend-reversal | Measure triggered major reversals | done | Depends on `util-setup-measure`. Signal price is `Retest` |
| impl-measure-double-top-bottom | Measure doubles with a 1x neckline move | done | Depends on `util-setup-measure` and `neckline-on-double`. Target is the neckline flipped by the pattern height |

Order: `util-setup-measure` ∥ `neckline-on-double` → the five measure functions that already have a target → `impl-measure-double-top-bottom`.

## Parent: FR-3 Viz (third-party chart)

Linear: [JIU-301](https://linear.app/jiuong/issue/JIU-301/fr-3-chart-k-line-analyze).  
Specs: [`specification/chart.md`](specification/chart.md), [`architecture/chart.md`](architecture/chart.md). Acceptance: C1–C4 in [`requirements.md`](requirements.md) § FR-3.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| chart-dep-kline-chart | Wire `@trading-playback/kline-chart` | done | [JIU-302](https://linear.app/jiuong/issue/JIU-302/fr-3-chart-dep-kline-chart-wire-trading-playbackkline-chart). `file:` to kline-chart; `shared` via second `file:` + `overrides` (chart package uses `workspace:*`) |
| chart-util-east8-time | UTC → East-8 `+08:00` helper | done | [JIU-303](https://linear.app/jiuong/issue/JIU-303/fr-3-chart-util-east8-time-utc-east-8-0800-helper). `toEast8TimeString` in `src/utils/time.ts` |
| chart-map-bars-to-kline | `Bar[]` + `TimeFrame` → `KlineBar[]` | done | [JIU-304](https://linear.app/jiuong/issue/JIU-304/fr-3-chart-map-bars-to-kline-bar-timeframe-klinebar). `src/chart/mapBars.ts` |
| chart-overlay-analysis | `AnalysisResult` → `layer_drawings` | done | [JIU-305](https://linear.app/jiuong/issue/JIU-305/fr-3-chart-overlay-analysis-analysisresult-layer-drawings). `src/chart/overlayAnalysis.ts`; summary text is on the review sidebar |
| chart-reversal-mark-colors | Reversal mark colors | done | `bull_reversal` red `#f85149`, `bear_reversal` green `#3fb950` on the range band and level dots. Trend bands unchanged |
| chart-trend-band-colors | Trend bands match candle colors | done | `bull_trend` / `minor_bull_trend` red `#f85149`. `bear_trend` / `minor_bear_trend` green `#3fb950`. Reversal colors, `trading_range`, and H/L dots unchanged |
| chart-reversal-k2-only | Reversal dots are K2 only | done | Next K1 starts at the confirmed K2. Overlay draws only that `K2` dot; `K1` and `Confirm` stay on the result |
| chart-adapter-host | Thin host API lifecycle | done | [JIU-306](https://linear.app/jiuong/issue/JIU-306/fr-3-chart-adapter-host-thin-host-api-lifecycle). `createChartHost` — `mount` / `setBars` / `setResults` / `unmount`; no playback |
| page-bars-api | Dev `GET /api/bars` via `loadBarsWithMeta` | done | [JIU-307](https://linear.app/jiuong/issue/JIU-307/fr-3-page-bars-api-dev-get-apibars-via-loadbarswithmeta). `src/page/barsHandler.ts` + Vite middleware |
| page-review-host | Vite canvas review page | done | [JIU-308](https://linear.app/jiuong/issue/JIU-308/fr-3-page-review-host-vite-canvas-review-page). `web/` + `npm run dev` |
| page-symbol-time | Symbol dropdown and calendar inputs | done | [JIU-313](https://linear.app/jiuong/issue/JIU-313/fr-3-page-symbol-time-symbol-list-and-calendar-inputs). `datetime-local` → UTC Unix seconds |
| page-trading-catalog | Symbol and timeframe lists from `trading.json` | done | [JIU-315](https://linear.app/jiuong/issue/JIU-315/fr-3-page-trading-catalog-symbols-and-timeframes-from-tradingjson). `GET /api/catalog`; first entries selected |
| page-chart-pointer | Library pointer interaction on the review host | done | [JIU-316](https://linear.app/jiuong/issue/JIU-316/fr-3-page-chart-pointer-attach-library-pointer-interaction). `attachPointerInteraction` from `createChartHost` |
| page-analysis-opt-in | Sidebar toggles analysis marks | done | [JIU-314](https://linear.app/jiuong/issue/JIU-314/fr-3-page-analysis-opt-in-sidebar-toggles-analysis-marks). `runReview(bars, enabledIds)`; default off |
| page-analysis-yield-reuse | Yield UI before sync review; reuse swing/SE | done | Checkbox path: `Analyzing…` + double-rAF epoch; `runReview` shares one `classifySwingTrend` / `classifySecondEntry` for overlapping Second entry + Swing trend checks |
| page-reload-clear-overlays | Load clears marks before setBars + re-analyze | done | Checked analysis + new From/To: clear overlays, paint candles, then `applyAnalysis`; `loadEpoch` drops stale fetches |
| analyze-parseTrend-memo | Memoize `parseTrend` in swing merge | done | Ranging ~2k bars no longer exponential; fixes Analyzing… hang after expanding the window then enabling SE / swing / trading-range |
| se-causal-targets | SE targets causal; outcomes post-entry | done | Last open pullback window can fire without later HH/LL; Entry/Stop/TP ≤ break bar; `measureSecondEntry` still resolves win/loss after entry |
| chart-trend-with-pullbacks-sidebar | Sidebar checkbox for trend with pullbacks | done | [JIU-317](https://linear.app/jiuong/issue/JIU-317/fr-3-chart-trend-with-pullbacks-sidebar). `REVIEW_ANALYZERS` entry **Trend with pullbacks**. Inner pullbacks draw a `#d2a8ff` band plus `PullbackStart` / `PullbackExtreme` dots |
| chart-body-gap-sidebar | Sidebar checkbox for body gaps | done | `REVIEW_ANALYZERS` entry **Body gap**. `GapNear` / `GapFar` are `#d2a8ff` horizontal lines over the gap span. No vertical band and no dots |
| chart-trendline-break-sidebar | Sidebar checkbox for trendline breaks | done | [JIU-318](https://linear.app/jiuong/issue/JIU-318/fr-3-chart-trendline-break-sidebar). Was a flat `REVIEW_ANALYZERS` entry; now nested under the measure tree when Trendline break is checked. The broken rail is drawn through the break bar. `bull_line_break` is `#f85149`, `bear_line_break` is `#3fb950`. Only `BreakBar` is a dot |
| chart-measure-tree-model | `REVIEW_TREE` + `runReview` analysis/reports | done | [JIU-319](https://linear.app/jiuong/issue/JIU-319/fr-3-chart-measure-tree-model-review-tree-runreview). Six measure roots; classify/measure id dedupe; replaces flat `REVIEW_ANALYZERS` |
| chart-measure-tree-ui | Nested checkboxes on the review page | done | [JIU-320](https://linear.app/jiuong/issue/JIU-320/fr-3-chart-measure-tree-ui-nested-gated-checkboxes). Superseded for display by flat `reviewSidebarItems` (one checkbox per id). `REVIEW_TREE` remains the dependency catalog. Small-cycle / Entry count under Swing trend; Body gap / Trend with pullbacks not on the sidebar |
| chart-sidebar-independent-checks | Independent sidebar checkboxes (no parent gate) | done | [JIU-323](https://linear.app/jiuong/issue/JIU-323/fr-3-chart-sidebar-independent-checks-no-parent-gate). Nested tree kept for display; children always enabled; unchecking a parent does not clear descendants |
| chart-measure-overlay | SetupReport Entry/Stop/Target + sidebar stats | done | [JIU-321](https://linear.app/jiuong/issue/JIU-321/fr-3-chart-measure-overlay-entrystoptarget-stats). `drawSetupReports`; `host.setReports`; Entry `#8b949e`, Stop `#f85149`, Target `#3fb950` |
| chart-measure-tree-docs | Chart + measure specs for the tree sidebar | done | [JIU-322](https://linear.app/jiuong/issue/JIU-322/fr-3-chart-measure-tree-docs-chart-measure-specs) |
| chart-sidebar-failed-breakout | Failed breakout on the review sidebar | done | `REVIEW_SIDEBAR_TREE` includes `measureFailedBreakout` beside Second entry. Flattened checks: Failed breakout measure/classify, Range break, Follow through. Measure draws Entry / Stop / TP1–TP3. Linear unavailable |
| viz-third-party-chart | *(umbrella)* Integrate chart lib + overlay adapter | superseded | Split into `chart-dep-kline-chart`, `chart-util-east8-time`, `chart-map-bars-to-kline`, `chart-overlay-analysis`, `chart-adapter-host` |

Order: `chart-util-east8-time` ∥ `chart-dep-kline-chart` ∥ `page-bars-api` → `chart-map-bars-to-kline` → (`scaffold-types`) → `chart-overlay-analysis` → `chart-adapter-host` → `page-review-host`.

Out of scope this FR: playback, custom candle engine, indicator/trade layers, chart imports in analyze, pan/zoom/minimum candle size (those belong in `@trading-playback/kline-chart`).

## Parent: Multi-timeframe entry selection

No Linear parent — Linear MCP was unauthenticated. Higher timeframe chooses trend vs range setups; entry, stop, and target stay on the selected classify result.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| spec-select-entry-setups | Spec for configurable multi-timeframe setup selection | done | `docs/spec/select-entry-setups.md`. Default rule table. Theory pointer in `docs/theory/entry-setups.md` |
| impl-higher-context | Read higher-timeframe regime, extremes, and location | done | `src/strategy/higherContext.ts`. Reuses `classifySwingTrend` and `classifyTradingRange`. Bars after the entry decision are dropped |
| impl-select-entry-setups | Apply the rule table and filter existing setups | done | `src/strategy/selectEntrySetups.ts` + `entryStrategyConfig.ts`. Does not call `measure*` or rewrite prices |

Order: `spec-select-entry-setups` → `impl-higher-context` → `impl-select-entry-setups`.

## Parent: Trend form

No Linear parent. One shared span helper, then three classifiers. A major trend may contain several small trends while each pullback retraces at most the prior small trend.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| util-trend-form-span | Group small trends and cut spike / tight / broad pieces | done | `src/utils/trendFormSpan.ts`. Depth `<= 1` stays in one span, including a touch of the prior start. No `AnalysisResult` |
| impl-classify-spike | Label short-pause runs | done | `src/analyze/classifySpike.ts`. Labels `bull_spike` / `bear_spike`. A later run after a channel is another spike. No chart sidebar |
| impl-classify-tight-channel | Label shallow narrow pullbacks | done | `src/analyze/classifyTightChannel.ts`. Single leg, at most 5 bars, depth at most `0.382`, price distance at most twice the average bar. One result can cover several small trends |
| impl-classify-broad-channel | Label the depth-1 stretch that fails tight rules | done | `src/analyze/classifyBroadChannel.ts`. Labels `broad_bull_channel` / `broad_bear_channel`. Does not overlap a tight pullback |

Order: `util-trend-form-span` → the three classifiers in parallel.

## Parent: Entry scoring

No Linear parent — Linear MCP was unauthenticated. Each entry function is replayed on closed bars. The score page has config and a result table only.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| spec-score-entry-setups | Spec for causal scoring, overlap, and the score page | done | `docs/spec/score-entry-setups.md`. Theory pointer in `docs/theory/entry-setups.md` |
| export-setup-candidates | Share candidate builders with the six measure functions | done | TP1–TP3 for second entry and failed breakout. Measure reports keep their original target |
| impl-score-entry-setups | Replay one function and settle stop orders | done | `src/strategy/scoreEntrySetups.ts`. `scanTrade` / `scoreTradeStats` in `setupMeasure.ts` |
| api-score-job | Background job over symbol, timeframe, range, and function | done | `POST /api/score` starts a worker. A failed cell stays on its row |
| ui-score-page | Config form and sortable result table | done | `web/score.html`. Review chart unchanged |
| ui-score-judges | Score page zones and optional Second entry judges | done | Neck checkboxes. Default nine judges. Empty list attaches none. Linear unavailable |
| score-progress | Score progress, fail-fast, and one-pass entries | done | Progress bar. Thrown cell stops the job. One classify per window. Linear unavailable |
| score-net-pnl | Judge a closed trade by cash PnL | done | Flat remainder is a win only when total PnL is positive. Expectancy uses realized R. Linear unavailable |
| score-entry-count | Optional Second entry count on the score page | done | Dropdown 1–3, default 2. Other functions reject `entryCount`. Linear unavailable |
| score-pin-rows | Pin score rows for option comparison | done | Pinned snapshots stay above the next run and show the checkbox text. Linear unavailable |
| score-remember-ranges | Remember the last score time range | done | Browser storage restores the from/to fields. A cell still in progress shows 计算中. Linear unavailable |
| score-quarter-minutes | Limit score times to quarter hours | done | Minute choices are 00, 15, 30, and 45. Linear unavailable |
| score-history | Save score snapshots in the browser | done | Save button keeps up to 30 snapshots. The latest reloads at the top. Linear unavailable |
| score-cancel | Cancel a running score job | done | DELETE stops the worker. Finished rows stay. Linear unavailable |
| score-market-tape | One linear tape for cycle and reversal | done | `buildMarketTape` before settle. Prefix swings confirm `i - span`. Score manager reads tape cells. Linear unavailable |
| score-set-progress | Show each score set's detect, filter, and settle step | done | Optional `onProgress` on `scoreEntrySetups`. CLI rewrites a TTY line and keeps one redirected line per step. Linear unavailable |
| score-batch-measures | Batch cases for the five non-second-entry measure functions | done | `scripts/batch_score_measures.json`. XAUUSD M5 and H1, same window as the Second entry batch. Failed breakout is TP1 only. Each case sets `trades: true`. Failed breakout scales out half at 1R, wedge requires planned R of at least 1, double top/bottom moves the stop to entry after 0.5R. Linear unavailable |
| score-batch-parallel | Run batch judge sets across CPU cores | done | `scripts/score-pool.ts`. `--jobs` defaults to the CPU count. `--jobs 1` stays sequential. One load per symbol/timeframe/window. Result order follows the JSON. The score page stays single-worker. Linear unavailable |
| score-page-worker | Bundle the score-page worker so Node 22 can load it | done | Same `.js` import failure as the monitor review worker. `POST /api/score` bundles `scoreWorker.ts` before starting the thread. Linear unavailable |

Order: `spec-score-entry-setups` → `export-setup-candidates` → `impl-score-entry-setups` → `api-score-job` → `ui-score-page` → `ui-score-judges` → `score-progress` → `score-net-pnl` → `score-entry-count` → `score-pin-rows` → `score-remember-ranges` → `score-quarter-minutes` → `score-history` → `score-cancel` → `score-market-tape` → `score-set-progress` → `score-batch-measures` → `score-batch-parallel` → `score-page-worker`.

## Parent: Judge 封装

No Linear parent. `classify*` and bar predicates stay unchanged. `scanTrade` is not changed. `measure*` only receives judges from the caller. Conflict rules: [`spec/resolve-trade-conflict.md`](spec/resolve-trade-conflict.md). The sixteen judges submit opinions and return an empty list when they have nothing to add.

Order: batch 0 resolution, then batches 1–3. Tasks inside a batch do not depend on each other.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| spec-resolve-trade-conflict | Cycle, opinion, four steps, and resolution rules | done | `docs/spec/resolve-trade-conflict.md`. No accuracy weights. Linear unavailable |
| impl-resolve-trade-conflict | Resolve synthetic opinions into `TradeAction[]` | done | One partial, the largest. Channel extreme can flatten. Against spike can flatten. No add in a range or when `size > 1` |
| util-cycle-snapshot | Form and edge location of the last bar | done | `src/strategy/cycleSnapshot.ts`. Existing classifiers only. Edge band `0.25`. `side` from bull/bear labels |
| util-reversal-sequence | Four reversal steps on the closed prefix | done | `src/strategy/reversalSequence.ts`. A new with-trend extreme clears all four |
| spec-trade-judge | Judges return opinions; `TradeManageBar.position` | done | `docs/spec/trade-judge.md`. Concrete judges are `docs/spec/judge-*.md` |
| util-judge-context | Relation, same position, decisive bar, tighter stop | done | `src/strategy/judgeContext.ts`. Also `entrySetup` and `isJudgedBar`. No `classify*` |
| wire-opinion-manager | Assemble snapshot, steps, and resolution | done | `assembleTradeManager` collects opinions. `scanTrade` still does not call the manager |
| impl-judge-trend-bar | Tighten on one with-trend bar | done | Opinion only. `with` tightens. A close in the adverse third submits nothing. `against` submits nothing |
| impl-judge-signal-bar | Tighten on signal-bar quality | done | `signalBarFacts` only. `with` tightens. Against-position quality submits nothing |
| impl-judge-inside-bar | Tighten to the mother bar | done | `isInsideBar`. Stop moves only when the mother bar's adverse side is tighter. Never an exit |
| impl-judge-outside-bar | Outside bar submits nothing | done | `isOutsideBar`. Does not loosen the stop and does not exit |
| impl-judge-doji | Partial on a doji while in profit | done | `isDoji`. One `partial` at the close. Fraction is in the judge spec |
| impl-judge-extreme-retest | Tighten to a with-trend inside retest | done | Factory. `against` is `[]`. Decisive bar must be `state.bar` |
| impl-judge-trendline-break | Tighten after a countertrend line break | done | Factory. `against` tightens. `with` is `[]`. Not an exit |
| impl-judge-climax | Partial on three consecutive trend bars | done | Bar path only. `with` is `partial`. `against` is `[]` |
| impl-judge-reversal-signal | Exit opinion on a three-bar reversal | done | `against` is an `exit` opinion. K3 alone does not flatten |
| impl-judge-second-entry | Add on a with-trend second entry | done | Default H2/L2. Add only on the break bar, at the `Entry` price. A later confirmation does not chase |
| wire-second-entry-judges | Default post-fill judges for H2/L2 | done | `secondEntryJudges` on omitted `measureSecondEntry` judges. Nine judges. Linear unavailable |
| apply-second-entry-judges | Run the manager on each open bar | done | `scanTrade` applies adjust, exit, and add after the fill. Score replay uses the same list. No manager keeps the planned outcome |
| impl-judge-failed-breakout | Exit opinion when the matching failure is against the position | done | Same position. `against` is an `exit` opinion. `with` on `failed_breakout` is `[]` |
| impl-judge-breakout-pullback | Add or exit opinion on the matching pullback | done | Factory. Same position. `with` adds. `against` is an `exit` opinion |
| impl-judge-wedge | Exit opinion when the matching wedge is against the position | done | Factory. `against` is an `exit` opinion. A different position is `[]` |
| impl-judge-double-top-bottom | Exit opinion when the matching double breaks against the position | done | Factory. `against` is an `exit` opinion. `with` is `[]` |
| impl-judge-micro-double | Exit opinion when the matching micro double is against the position | done | No swing argument. `against` is an `exit` opinion. `with` is `[]` |
| impl-judge-major-trend-reversal | Exit opinion when the matching major reversal is against the position | done | Factory. `against` is an `exit` opinion. Line-break tighten stays on `impl-judge-trendline-break` |

## Parent: Live monitor

No Linear parent for the original page. Later server work is [JIU-333](https://linear.app/jiuong/issue/JIU-333), [JIU-334](https://linear.app/jiuong/issue/JIU-334), and [JIU-335](https://linear.app/jiuong/issue/JIU-335). MT5 demo live orders are [JIU-348](https://linear.app/jiuong/issue/JIU-348). The dev server pulls and analyzes. The page paints pushed snapshots. Paper settlement stays on `scanTrade`. A live session sends orders to the logged-in MT5 demo account.

| ID | Task | Status | Notes |
|----|------|--------|-------|
| spec-live-monitor | Spec for poll, closed-bar settlement, journal, and chart marks | done | `docs/spec/live-monitor.md` |
| trade-exit-field | Record the flattening exit on `SetupTrade` | done | `exit` from `sizeMarks` or the planned stop/target. Open trades omit it |
| chart-active-levels | Draw the live stop, target, and exit | done | Shared overlay. `setBars({ fit: false })` skips the viewport reset |
| monitor-journal | Merge a scan into the journal and tombstone deletes | done | In-window enabled rows follow the scan. Older rows stay. Unchecked functions are not rewritten |
| api-monitor-journal | Persist one JSON file per symbol and timeframe | done | `GET/PUT /api/monitor/journal`. `testdata/monitor/` is gitignored |
| ui-live-monitor | Monitor page: poll, optional Second entry judges, table delete | done | `web/monitor.html`. Forming bar is drawn and not scanned |
| monitor-target | Take-profit select matches the score page | done | Second entry and Failed breakout: `TP1` / `TP2` / `TP3`, default `TP1`. Linear unavailable |
| monitor-session-bars | Keep session bars and scan only when closed inputs change | done | [JIU-333](https://linear.app/jiuong/issue/JIU-333). Append-only buffer, worker `runReview`, journal backfill. Close-priced judges stay on that scan |
| mt5-server-clock | Store MT5 bar times as real UTC | done | [JIU-334](https://linear.app/jiuong/issue/JIU-334) tracks it here; code is in `D:/code/services/mt5`. Tip uses `copy_rates_from_pos`. Offset is the nearest whole hour of tick time minus `time.time()`. Chart labels stay Beijing time |
| monitor-server-push | Pull and analyze in the dev server, push snapshots | done | [JIU-335](https://linear.app/jiuong/issue/JIU-335). One session. Hide or close does not stop it. Stop or server exit does |
| monitor-review-worker | Bundle the review worker so Node 22 can load it | done | `--import tsx` does not map `.js` imports to `.ts` inside worker threads on Node 22.19. First scan bundles `monitorReviewWorker.ts` and runs that file. Linear unavailable |
| monitor-session-account | Persist a session id, starting capital, and per-trade risk | done | `testdata/monitor/sessions/<id>.json`. Equity is capital plus closed cash PnL. Position size freezes at fill so the initial stop loses equity times the ratio. Linear unavailable |
| monitor-detect-from | Use 500 bars before the current bar as context only | done | Signals earlier than that bar's open are not booked. Later polls append. Linear unavailable |
| monitor-judge-epoch | Apply judge edits from the current bar | done | Open trades keep the options they were accepted with. A second edit on the same forming bar replaces that epoch. Entry and exit events record the measure and judges. Linear unavailable |
| monitor-session-name | Name a session and show the East-8 start time | done | [JIU-337](https://linear.app/jiuong/issue/JIU-337). Overview is `name · 开始 YYYY-MM-DD HH:mm · 权益`. Chart draws a vertical line at `detectFrom` |
| monitor-session-db | Store sessions, trades, and summaries in SQLite | done | `testdata/monitor/monitor.db` via `node:sqlite`. Replaces `sessions/<id>.json`. Stopped sessions stay listed. Linear create was skipped |
| monitor-session-hub | Run more than one monitor session | done | [JIU-338](https://linear.app/jiuong/issue/JIU-338). `MonitorSessionHub`. Start does not stop the others. SSE sends only running snapshots. Stop, patch, and delete take a session id. Each session still loads 500 bars before its own `detectFrom` |
| monitor-session-drawer | Session list over the chart, one shared table | done | [JIU-339](https://linear.app/jiuong/issue/JIU-339). Right-edge overlay on `#chart-host`. Expand and collapse do not resize the chart or the trade table. Selecting a session swaps marks and rows |
| monitor-epoch-start | Keep the epoch start on the startup bar | done | [JIU-340](https://linear.app/jiuong/issue/JIU-340). Same measures and options do not open an epoch on a later bar. A repeated run collapses to its earliest bar. An options change still opens one on the bar open at that change |
| monitor-session-delete | Delete a session from the panel | done | [JIU-341](https://linear.app/jiuong/issue/JIU-341). `DELETE /api/monitor/sessions/:id` stops a running session, then removes the row, trades, and summary. The name can be used again |
| monitor-entry-fill | Fill on the entry bar and order same-bar touches by 5s samples | done | [JIU-343](https://linear.app/jiuong/issue/JIU-343). The entry bar is the fill. Earlier sample at the stop and not the entry is unfilled. Entry then stop is a loss. One sample that shows both is a fill then a stop. A closed bar with no samples uses its final high and low |
| monitor-symbol-lots | Size lots from the symbol contract at 50:1 margin | done | [JIU-344](https://linear.app/jiuong/issue/JIU-344). `contractSize` and `minLot` come from `trading.json`. XAUUSD is 100 per 1.0 move. USD-base pairs divide by the entry. Lots floor to `minLot`. Older rows without `quotePerPoint` keep unit sizing |
| monitor-session-initial | Keep each session's start conditions | done | [JIU-345](https://linear.app/jiuong/issue/JIU-345). The form no longer writes the selected session. Selecting a session fills its start conditions. The next scan restores a patched running session |
| monitor-margin-cap | Cap concurrent lots at equity times the margin ratio | done | [JIU-346](https://linear.app/jiuong/issue/JIU-346). `maxMarginPercent` defaults to 2, as does single-trade risk. Open standard lots stay within `equity * ratio / 1000`. Older sessions without the ratio keep the 50:1 cap only |
| monitor-trade-lots-pnl | Show lots and closed cash PnL on the trade table | done | [JIU-347](https://linear.app/jiuong/issue/JIU-347). Lots include adds. Open rows leave PnL blank |
| spec-mt5-live-monitor | Spec for MT5 capital, one live session, pending orders, judge sync, flatten | done | [JIU-350](https://linear.app/jiuong/issue/JIU-350). `docs/spec/live-monitor.md`. Paper path stays |
| mt5-trade-api | MT5 service trade APIs | done | [JIU-351](https://linear.app/jiuong/issue/JIU-351). Place, modify, cancel, close, orders, deals. Code in `D:/code/services/mt5` |
| fetch-mt5-account | Account and trade HTTP client | done | [JIU-357](https://linear.app/jiuong/issue/JIU-357). `GET /api/monitor/account` |
| monitor-capital-from-account | Session start capital from MT5 balance | done | [JIU-349](https://linear.app/jiuong/issue/JIU-349). Page no longer types capital |
| monitor-live-gate | One live demo session | done | [JIU-352](https://linear.app/jiuong/issue/JIU-352). `live` on start. Equity follows account |
| monitor-live-pending | Place stop orders after the signal bar closes | done | [JIU-354](https://linear.app/jiuong/issue/JIU-354). Cancel if the entry bar expires unfilled |
| monitor-live-sync | Reconcile live journal from MT5 fills | done | [JIU-355](https://linear.app/jiuong/issue/JIU-355). Live scans do not paper-fill |
| monitor-live-judges | Sync judge changes to MT5 | done | [JIU-353](https://linear.app/jiuong/issue/JIU-353). SL/TP, add, exit |
| monitor-live-flatten | Flatten live positions on stop | done | [JIU-358](https://linear.app/jiuong/issue/JIU-358). Also leftover magic on startup |
| ui-mt5-account | Monitor page account and live toggle | done | [JIU-356](https://linear.app/jiuong/issue/JIU-356). Risk and margin stay on the page |
| monitor-confirm-realtime-entry | Enter at the confirmation price, not a backfilled planned entry | done | [JIU-359](https://linear.app/jiuong/issue/JIU-359). Paper and live. Late confirmation markets in if stop and target are untouched |
| monitor-touch-entry | Fill at the planned entry as soon as price reaches it | done | [JIU-360](https://linear.app/jiuong/issue/JIU-360). Do not wait for later confirmation. Skip if price already passed |
| monitor-reload-stop | Stop leftover monitor polling after a dev-server reload | done | [JIU-361](https://linear.app/jiuong/issue/JIU-361). Previous hub is closed first. A stopped session cannot be written back to running |
| monitor-idle-running | Treat a running database row with no runner as stopped | done | [JIU-362](https://linear.app/jiuong/issue/JIU-362). List, detail, and stop follow the current process |
| monitor-hl-one-pullback | Keep one pending H/L order per pullback | done | [JIU-363](https://linear.app/jiuong/issue/JIU-363). Same pullback updates the signal bar and entry. Paper and live |
| switch-startrader-demo | Point live orders at the STARTRADER demo login | done | [JIU-364](https://linear.app/jiuong/issue/JIU-364). Gate uses login `1610136011` and server `STARTRADERFinancial-Demo`. Password stays in the terminal |
| chart-hide-unfilled | Hide unfilled pending orders on the monitor chart | done | [JIU-365](https://linear.app/jiuong/issue/JIU-365). Chart draws `open` / `win` / `loss` only |
| mt5-trade-clock | Read MT5 deal times as UTC | done | [JIU-366](https://linear.app/jiuong/issue/JIU-366). `listDeals` widens `to` by the tick offset and subtracts that offset from deal `time`. Chart and table stay Beijing time |
| monitor-live-deal-refresh | Refresh live closes from MT5 deals | done | [JIU-367](https://linear.app/jiuong/issue/JIU-367). Missing exit deals leave the row open. Closed live rows without `exit` are rewritten when deals arrive |
| monitor-live-keep-positions | Leave live positions open when a session stops | done | [JIU-368](https://linear.app/jiuong/issue/JIU-368). Stop, delete, exit, and startup cancel pending magic orders and keep position SL/TP |
| monitor-live-resume | Resume a stopped live session and adopt leftover positions | done | [JIU-369](https://linear.app/jiuong/issue/JIU-369). Continue refreshes MT5 state. A new live session adopts leftover magic positions |
| monitor-filled-table | Show only filled and closed trades in the monitor table | done | [JIU-370](https://linear.app/jiuong/issue/JIU-370). Table and summary count `open` / `win` / `loss`. Pending `unfilled` rows stay in the journal |
| monitor-live-backfill | Backfill live journal rows from MT5 deals | done | [JIU-371](https://linear.app/jiuong/issue/JIU-371). Missing magic fills become journal rows. Same comment is not placed twice. Cancel removes every matching pending order |

Order: `spec-live-monitor` → `trade-exit-field` → `chart-active-levels` → `monitor-journal` → `api-monitor-journal` → `ui-live-monitor`.

## How to add tasks

One goal per row; keep scope reviewable and independently testable.
