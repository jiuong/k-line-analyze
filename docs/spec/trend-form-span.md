# trendFormSpan

Status: **implemented**. Task: [util-trend-form-span](../tasks/util-trend-form-span.md).

## 职能

把同向摆动腿收成主趋势，再切成急速、窄通道、宽通道。只返回数据，不返回 `AnalysisResult`。

`classifySpike`、`classifyTightChannel`、`classifyBroadChannel` 都调用 `trendFormSegments`。三个函数互不调用。

## 输入

```ts
function trendFormSpans(bars: Bar[], swingSpan = 2): TrendFormSpan[]
function trendFormSegments(bars: Bar[], swingSpan = 2): FormSegment[]
```

小趋势来自 `readSwingLegs`。`swingSpan` 原样下传。空 `bars`、非数组、或 `swingSpan` 不是 `>= 1` 的整数，抛 `TypeError`。

## 主趋势

从左到右。后一条同向腿与前一条之间的回调深度 `<= 1` 时，留在同一条主趋势里。深度等于 1（价格回到前一条小趋势的起点）仍算在内。深度大于 1、前一条高度 `<= 0`、或后一条起点不晚于前一条终点时，另起一条主趋势。

多头深度是前腿高点减去这段回调的最低点，再除以前腿高点减前腿低点。空头用前腿低点到回调最高点，再除以前腿高度。回调区间是前腿终点的下一根，到后一条同向腿起点（含）。逆向收盘算一根不利 K，`close === open` 拆腿。夹在中间的反向腿是这段回调，不另成主趋势。

## 形态段

常量：

| 常量 | 值 |
|------|----|
| `SPIKE_MIN_TREND_BARS` | `3` |
| `SPIKE_MAX_PAUSE_BARS` | `2` |
| `TIGHT_MAX_PULLBACK_BARS` | `5` |
| `TIGHT_MAX_DEPTH` | `0.382` |
| `TIGHT_RANGE_MULTIPLE` | `2` |

急速从一条小趋势向后延长。中间每段回调都是单腿，且根数 `<= 2`。这段里的同向趋势 K 至少 3 根。趋势 K 用 `isBullTrendBar` / `isBearTrendBar`。能延长则取最长的一段。通道之后还可以再出现一段急速。

两条急速之间的回调，以及没有急速的整段主趋势，是通道。通道可以盖住多段小趋势。紧挨着的两段急速之间只有回调时，这段回调单独成通道。通道区间停在下一段急速的第一根之前。回调度量仍包含那根起点。

窄通道要求这段里的每一段回调同时满足：单腿、根数 `<= 5`、前一条小趋势高度 `> 0`、深度 `<= 0.382`、价格回撤 `<=` 该候选区间平均 `barRange` 的 2 倍。相等算通过。平均 K 线长度是候选区间里 `barRange` 的均值。

第一条不满足的回调结束窄通道。从这条回调起到该通道区域结束，是一段宽通道。急速占用的 K 不进入通道。

## 边界

- 不返回 `AnalysisResult`，也不写 `bull_channel` / `bear_channel`。
- 不改 `classifySwingTrend` 的切段。深度等于 1 仍归并，和摆动趋势碰到保护极点就结束不是同一条规则。
