# impl-judge-extreme-retest

| 项 | 值 |
|----|----|
| 优先级 | 批次 2 |
| 状态 | todo |
| 规格 | [judge-extreme-retest.md](../spec/judge-extreme-retest.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[impl-classify-extreme-retest](impl-classify-extreme-retest.md) |

## 目标

顺向的更高低或更低高在确认 K 收盘时，把止损收到再测价外侧。

## 范围

- `src/strategy/judgeExtremeRetest.ts`
- `docs/spec/judge-extreme-retest.md`
- `tests/strategy/judgeExtremeRetest.test.ts`

在 `barsThroughClose` 上调用 `classifyExtremeRetest`。只处理决定性 K 就是 `state.bar` 的结果。确认滞后 `swingSpan`，止损价用再测价。

- `with`：`adjust` 止损到再测价外侧，且必须更紧。保留已有目标。
- `against`：返回收到的 `actions`。

同一段 K 线配多单和空单。决定性 K 已经过去时不再发动作。

## 不做

- 不改 `classifyExtremeRetest`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
