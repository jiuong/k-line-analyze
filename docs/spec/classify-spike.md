# classifySpike

Status: **implemented**. Task: [impl-classify-spike](../tasks/impl-classify-spike.md). Shared span: [trend-form-span.md](trend-form-span.md).

## 职能

标出主趋势里暂停很短的推进。多头是 `bull_spike`，空头是 `bear_spike`。

## 输入

```ts
function classifySpike(
  bars: Bar[],
  options?: { swingSpan?: number },
): AnalysisResult<SpikeEvidence>;
```

`swingSpan` 默认 `2`，传给 `trendFormSegments`。只保留 `kind === "spike"` 的段。

## 输出

一段急速一条结果。没有急速时一条 `unclear`。`confidence` 为 `1`。

`BarHigh` 是这段最高 high，同价取更早的 K。`BarLow` 是这段最低 low，同价取更早的 K。`unclear` 的 `levels` 为空。

`evidence.items[i]` 与 `results[i]` 对齐：`pullbackCount`、`maxPullbackBars`、`maxDepth`、`maxPullbackRange`、`averageBarRange`。没有内部回调时前四项为 `0`。`unclear` 五项都是 `0`。

```text
spikes={count}; last={lastName}
```

## 边界

- 不输出窄通道或宽通道。通道是另外两个函数。
- 不把急速写成 `bull_trend` 或 `buy_climax`。
- 没有图表侧栏。

## 依赖

| 依赖 | 状态 |
|------|------|
| `trendFormSegments` | 已有，`src/utils/trendFormSpan.ts` |
| `toTimeString` / `fillSummary` | 已有 |
