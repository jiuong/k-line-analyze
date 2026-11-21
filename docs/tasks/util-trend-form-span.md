# util-trend-form-span

| 项 | 值 |
|----|----|
| 优先级 | P8 |
| 状态 | done |
| 规格 | [trend-form-span.md](../spec/trend-form-span.md) |
| 依赖 | [impl-classify-swing-leg](impl-classify-swing-leg.md) |

## 目标

同向摆动腿在回调深度不超过 1 时归成一条主趋势，并切出急速、窄通道、宽通道数据。

## 范围

- `src/utils/trendFormSpan.ts`
- `tests/utils/trendFormSpan.test.ts`
- 深度等于 1 仍归并，大于 1 分开

## 不做

- 不返回 `AnalysisResult`
- 不改 `classifySwingTrend` 或 `classifyChannel`

## 完成

- 测试覆盖深度等于 1、深度大于 1、空数组 `TypeError`
