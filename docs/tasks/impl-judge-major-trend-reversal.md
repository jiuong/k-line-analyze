# impl-judge-major-trend-reversal

| 项 | 值 |
|----|----|
| 优先级 | 批次 3 |
| 状态 | todo |
| 规格 | [judge-major-trend-reversal.md](../spec/judge-major-trend-reversal.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[impl-classify-major-trend-reversal](impl-classify-major-trend-reversal.md) |

## 目标

同一笔主要趋势反转在再突破当根完成、且与持仓相反时整笔离场。

## 范围

- `src/strategy/judgeMajorTrendReversal.ts`
- `docs/spec/judge-major-trend-reversal.md`
- `tests/strategy/judgeMajorTrendReversal.test.ts`

在 `barsThroughClose` 上调用 `classifyMajorTrendReversal`。决定性 K 必须是 `state.bar`。`basis`、`signalTime`、`range` 必须对上 `state.position`。对不上时返回收到的 `actions`。

- `against`：`exit`。
- `with`：返回收到的 `actions`。

单独破线只收紧止损，留在 `impl-judge-trendline-break`。同一段 K 线配多单和空单，再配一个 `position` 对不上的 `state`。

## 不做

- 不把仅有破线或仅有再测当成离场
- 不改 `classifyMajorTrendReversal`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不返回 `AnalysisResult`
