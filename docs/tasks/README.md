# Brooks 原子函数任务

规格已完成。实现进度见各表。没有 FR-2 Linear 父单，所以记在这里。

开发时按优先级从小到大。同一优先级里，先做被依赖的任务，没有互赖的可以并行。

每个任务一个目标：一个纯函数模块，或一个分析函数。数值阈值在该任务里写回规格后再编码。图表侧边栏的 measure 依赖树见 FR-3（`chart-measure-tree-*`）。

共享契约：[brooks-shared.md](../spec/brooks-shared.md)。入场形态理论（含原文出处）：[entry-setups.md](../theory/entry-setups.md)。

## P1 K 线解剖

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [util-bar-metrics](util-bar-metrics.md) | done |
| 2 | [util-bar-predicates](util-bar-predicates.md) | done |
| 3 | [impl-classify-trend-bar](impl-classify-trend-bar.md) | done |
| 3 | [impl-classify-doji](impl-classify-doji.md) | done |
| 3 | [impl-classify-inside-bar](impl-classify-inside-bar.md) | done |
| 3 | [impl-classify-outside-bar](impl-classify-outside-bar.md) | done |

顺序 3 的四个函数互不依赖，谓词落地后可并行。

## P2 缺口与摆动腿

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [util-gap-body](util-gap-body.md) | done |
| 2 | [util-body-gaps](util-body-gaps.md) | done |
| 3 | [impl-classify-body-gap](impl-classify-body-gap.md) | done |
| 1 | [util-swing-legs](util-swing-legs.md) | done |
| 2 | [impl-classify-swing-leg](impl-classify-swing-leg.md) | done |

缺口链与摆动腿链互不依赖，两条可以并行。

## P3 通道与再测

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [util-price-cluster](util-price-cluster.md) | done |
| 1 | [util-trendline](util-trendline.md) | done |
| 2 | [impl-classify-channel](impl-classify-channel.md) | done |
| 3 | [impl-classify-trendline-break](impl-classify-trendline-break.md) | done |
| 2 | [impl-classify-extreme-retest](impl-classify-extreme-retest.md) | done |

`classifyExtremeRetest` 不依赖通道，可与 `classifyChannel` 并行。

| 顺序 | 任务 | 状态 |
|------|------|------|
| 后补 | [util-prior-trend-impulse-extremes](util-prior-trend-impulse-extremes.md) | removed（SE 止损改 P1 后无引用） |

点查主趋势内最近已完成同向子腿的两端（W1）。依赖 `mergeLegsIntoTrends`，无 FR-2 Linear 父单。

## P4 区间突破

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [util-measured-move](util-measured-move.md) | done |
| 1 | [util-fib-retracement](util-fib-retracement.md) | done |
| 1 | [util-fib-extension](util-fib-extension.md) | done |
| 2 | [util-setup-prices](util-setup-prices.md) | done |
| 1 | [impl-classify-range-break](impl-classify-range-break.md) | done |
| 2 | [impl-classify-follow-through](impl-classify-follow-through.md) | done |
| 3 | [impl-classify-failed-breakout](impl-classify-failed-breakout.md) | done |

测量移动与区间突破可以并行。失败突破要等跟随和点位函数。

## P5 入场与高潮

| 顺序 | 任务 | 状态 |
|------|------|------|
| 0 | [util-entry-counts](util-entry-counts.md) | done |
| 1 | [impl-classify-second-entry](impl-classify-second-entry.md) | done |
| 1 | [impl-classify-signal-bar](impl-classify-signal-bar.md) | done |
| 1 | [impl-classify-climax](impl-classify-climax.md) | done |
| 2 | [impl-classify-breakout-pullback](impl-classify-breakout-pullback.md) | done |

第二次入场、信号 K、高潮互不依赖。突破后回调要等 P4 的跟随。

## P6 形态

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [impl-classify-wedge](impl-classify-wedge.md) | done |
| 1 | [impl-classify-double-top-bottom](impl-classify-double-top-bottom.md) | done |
| 1 | [impl-classify-micro-double](impl-classify-micro-double.md) | done |
| 2 | [impl-classify-major-trend-reversal](impl-classify-major-trend-reversal.md) | done |

主要趋势反转要等破线和再测。其余三个可并行。

## P7 入场测量

测量层不改形态检测。共享规则在 [setup-measure.md](../spec/setup-measure.md)，由第一个任务写。没有 FR-2 Linear 父单。Review 侧边栏挂在 FR-3（JIU-301）的 measure 树任务上。

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [util-setup-measure](util-setup-measure.md) | done |
| 1 | [neckline-on-double](neckline-on-double.md) | done |
| 2 | [impl-measure-second-entry](impl-measure-second-entry.md) | done |
| 2 | [impl-measure-failed-breakout](impl-measure-failed-breakout.md) | done |
| 2 | [impl-measure-breakout-pullback](impl-measure-breakout-pullback.md) | done |
| 2 | [impl-measure-wedge](impl-measure-wedge.md) | done |
| 2 | [impl-measure-major-trend-reversal](impl-measure-major-trend-reversal.md) | done |
| 3 | [impl-measure-double-top-bottom](impl-measure-double-top-bottom.md) | done |

顺序 1 的两项互不依赖。顺序 2 等测量工具。双顶双底还要等颈线。信号 K 和微型双顶双底不在本层。

## 形态考核

规格：[score-entry-setups.md](../spec/score-entry-setups.md)。没有 Linear 父单。

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [spec-score-entry-setups](spec-score-entry-setups.md) | done |
| 2 | [export-setup-candidates](export-setup-candidates.md) | done |
| 3 | [impl-score-entry-setups](impl-score-entry-setups.md) | done |
| 4 | [api-score-job](api-score-job.md) | done |
| 5 | [ui-score-page](ui-score-page.md) | done |
| 6 | [ui-score-judges](ui-score-judges.md) | done |
| 7 | [score-progress](score-progress.md) | done |
| 8 | [score-set-progress](score-set-progress.md) | done |

## P8 趋势形态

分段工具先做。三个分类函数都调用它，互不调用。没有图表侧栏。

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [util-trend-form-span](util-trend-form-span.md) | done |
| 2 | [impl-classify-spike](impl-classify-spike.md) | done |
| 2 | [impl-classify-tight-channel](impl-classify-tight-channel.md) | done |
| 2 | [impl-classify-broad-channel](impl-classify-broad-channel.md) | done |

## Judge 封装

成交后管理。`classify*` 与 K 线谓词保持原样。没有 Linear 父单。不改 `scanTrade`。`measure*` 只接收调用方传入的 `judges`。

冲突按 [resolve-trade-conflict.md](../spec/resolve-trade-conflict.md) 决议：先读周期，judge 只提交意见，逆势平仓要等四步。不按历史准确率加权。

一批完成后再开下一批。同一批里没有互相依赖的任务可以并行。

### 批次 0 决议

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [spec-resolve-trade-conflict](spec-resolve-trade-conflict.md) | done |
| 2 | [impl-resolve-trade-conflict](impl-resolve-trade-conflict.md) | done |
| 2 | [util-cycle-snapshot](util-cycle-snapshot.md) | done |
| 2 | [util-reversal-sequence](util-reversal-sequence.md) | done |
| 3 | [spec-trade-judge](spec-trade-judge.md) | done |
| 3 | [util-judge-context](util-judge-context.md) | done |
| 4 | [wire-opinion-manager](wire-opinion-manager.md) | done |

### 批次 1–3

十六个 `judge*` 都只提交意见。没有新意见时返回 `[]`。趋势 K、外包、信号 K 的逆势不提交离场；反转信号的 `exit` 只是意见，单凭 K3 不会被决议平仓；楔形、双顶双底、微型双顶双底、主要趋势反转、失败突破的逆势 `exit` 也只是意见。

### 批次 1 单 K

依赖批次 0。只读当根和前一根，调用 `barPredicates`。不核对 `position`。

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [impl-judge-trend-bar](impl-judge-trend-bar.md) | done |
| 1 | [impl-judge-signal-bar](impl-judge-signal-bar.md) | done |
| 1 | [impl-judge-inside-bar](impl-judge-inside-bar.md) | done |
| 1 | [impl-judge-outside-bar](impl-judge-outside-bar.md) | done |
| 1 | [impl-judge-doji](impl-judge-doji.md) | done |

### 批次 2 方向型组合

依赖批次 0，不依赖批次 1。在已收盘的 K 上重跑对应 `classify*`，只看 `state.direction`。

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [impl-judge-extreme-retest](impl-judge-extreme-retest.md) | done |
| 1 | [impl-judge-trendline-break](impl-judge-trendline-break.md) | done |
| 1 | [impl-judge-climax](impl-judge-climax.md) | done |
| 1 | [impl-judge-reversal-signal](impl-judge-reversal-signal.md) | done |
| 1 | [impl-judge-second-entry](impl-judge-second-entry.md) | done |

### 批次 3 身份型组合

依赖批次 0。信号的 `basis`、`signalTime`、`range` 必须对上 `state.position`。

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [impl-judge-failed-breakout](impl-judge-failed-breakout.md) | done |
| 1 | [impl-judge-breakout-pullback](impl-judge-breakout-pullback.md) | done |
| 1 | [impl-judge-wedge](impl-judge-wedge.md) | done |
| 1 | [impl-judge-double-top-bottom](impl-judge-double-top-bottom.md) | done |
| 1 | [impl-judge-micro-double](impl-judge-micro-double.md) | done |
| 1 | [impl-judge-major-trend-reversal](impl-judge-major-trend-reversal.md) | done |

### 二次入场管理组

依赖批次 1 和批次 2。不改各 judge 的互相调用，也不把批次 3 的身份判断接进来。

| 顺序 | 任务 | 状态 |
|------|------|------|
| 1 | [wire-second-entry-judges](wire-second-entry-judges.md) | done |
| 2 | [apply-second-entry-judges](apply-second-entry-judges.md) | done |
