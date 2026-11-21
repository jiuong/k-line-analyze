# impl-judge-trendline-break

| 项 | 值 |
|----|----|
| 优先级 | 批次 2 |
| 状态 | todo |
| 规格 | [judge-trendline-break.md](../spec/judge-trendline-break.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[impl-classify-trendline-break](impl-classify-trendline-break.md) |

## 目标

收盘打破通道逆势轨时收紧止损。不平仓。

## 范围

- `src/strategy/judgeTrendlineBreak.ts`
- `docs/spec/judge-trendline-break.md`
- `tests/strategy/judgeTrendlineBreak.test.ts`

在 `barsThroughClose` 上调用 `classifyTrendlineBreak`。只处理破线 K 就是 `state.bar` 的结果。

- `against`：`adjust` 收紧止损。保留已有目标。
- `with`：返回收到的 `actions`。

同一段 K 线配多单和空单。决定性 K 已经过去时不再发动作。

## 不做

- 不把破线做成 `exit`
- 不改 `classifyTrendlineBreak`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
