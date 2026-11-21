# classifyBroadChannel

Status: **implemented**. Task: [impl-classify-broad-channel](../tasks/impl-classify-broad-channel.md). Shared span: [trend-form-span.md](trend-form-span.md).

## 职能

标出深度不超过 1 的主趋势里，没有满足窄通道条件的那段。一段结果可以盖住多段小趋势。多头是 `broad_bull_channel`，空头是 `broad_bear_channel`。

过深（相对前一条小趋势超过 `0.382`）、超过 5 根、多腿、或价格回撤超过平均 K 线长度的 2 倍，都使这段成为宽通道。第一条不合格回调之前如果已有窄通道，宽通道从这条回调开始。

## 输入

```ts
function classifyBroadChannel(
  bars: Bar[],
  options?: { swingSpan?: number },
): AnalysisResult<BroadChannelEvidence>;
```

`swingSpan` 默认 `2`。只保留 `kind === "broad"` 的段。

## 输出

一段宽通道一条结果。没有宽通道时一条 `unclear`。`confidence` 为 `1`。

`BarHigh` / `BarLow` 取这段最高 high 与最低 low，同价取更早的 K。

`evidence.items[i]` 与窄通道相同：`pullbackCount`、`maxPullbackBars`、`maxDepth`、`maxPullbackRange`、`averageBarRange`。`unclear` 五项都是 `0`。

```text
broad={count}; last={lastName}
```

## 边界

- 不输出窄通道或急速。
- 不输出 `bull_channel` / `bear_channel`。
- 没有图表侧栏。

## 依赖

| 依赖 | 状态 |
|------|------|
| `trendFormSegments` | 已有，`src/utils/trendFormSpan.ts` |
| `toTimeString` / `fillSummary` | 已有 |
