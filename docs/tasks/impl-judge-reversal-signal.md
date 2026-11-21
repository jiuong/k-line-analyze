# impl-judge-reversal-signal

| 项 | 值 |
|----|----|
| 优先级 | 批次 2 |
| 状态 | todo |
| 规格 | [judge-reversal-signal.md](../spec/judge-reversal-signal.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[classify-reversal-signal.md](../spec/classify-reversal-signal.md) |

## 目标

三根反转在 K3 收盘、且与持仓反向时离场。

## 范围

- `src/strategy/judgeReversalSignal.ts`
- `docs/spec/judge-reversal-signal.md`
- `tests/strategy/judgeReversalSignal.test.ts`

在 `barsThroughClose` 上调用 `classifyReversalSignal`。只处理 K3 就是 `state.bar` 的结果。

- `against`：`exit`。
- `with`：返回收到的 `actions`。

同一段 K 线配多单和空单。K3 已经过去时不再发动作。

## 不做

- 不改 `classifyReversalSignal`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
