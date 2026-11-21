# classifyTightChannel

Status: **implemented**. Task: [impl-classify-tight-channel](../tasks/impl-classify-tight-channel.md). Shared span: [trend-form-span.md](trend-form-span.md).

## 职能

标出回调又浅又窄的通道。一段结果可以盖住多段小趋势。多头是 `tight_bull_channel`，空头是 `tight_bear_channel`。

每段回调都要是单腿、不超过 5 根、相对前一条小趋势的深度不超过 `0.382`，并且价格回撤不超过该通道平均 K 线长度的 2 倍。相等算通过。规则在 `trendFormSegments`。

## 输入

```ts
function classifyTightChannel(
  bars: Bar[],
  options?: { swingSpan?: number },
): AnalysisResult<TightChannelEvidence>;
```

`swingSpan` 默认 `2`。只保留 `kind === "tight"` 的段。

## 输出

一段窄通道一条结果。没有窄通道时一条 `unclear`。`confidence` 为 `1`。

`BarHigh` / `BarLow` 取这段最高 high 与最低 low，同价取更早的 K。

`evidence.items[i]`：`pullbackCount`、`maxPullbackBars`、`maxDepth`、`maxPullbackRange`、`averageBarRange`。`unclear` 五项都是 `0`。

```text
tight={count}; last={lastName}
```

## 边界

- 不输出宽通道，也不输出 `bull_channel` / `bear_channel`。轨道仍由 `classifyChannel` 拟合。
- 和宽通道不会标同一段回调。
- 没有图表侧栏。

## 依赖

| 依赖 | 状态 |
|------|------|
| `trendFormSegments` | 已有，`src/utils/trendFormSpan.ts` |
| `toTimeString` / `fillSummary` | 已有 |
