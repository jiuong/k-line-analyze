# impl-judge-second-entry

| 项 | 值 |
|----|----|
| 优先级 | 批次 2 |
| 状态 | todo |
| 规格 | [judge-second-entry.md](../spec/judge-second-entry.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[impl-classify-second-entry](impl-classify-second-entry.md) |

## 目标

与持仓同向、且突破 K 仍在原 major 内的二次入场，在突破 K 收盘时加仓。

## 范围

- `src/strategy/judgeSecondEntry.ts`
- `docs/spec/judge-second-entry.md`
- `tests/strategy/judgeSecondEntry.test.ts`

在 `barsThroughClose` 上调用 `classifySecondEntry`。只处理突破 K 就是 `state.bar` 的结果。默认仍是 H2/L2。

- `with`：`add`。
- `against`：返回收到的 `actions`。反向的 H/L 不平掉当前仓。

同一段 K 线配多单和空单。决定性 K 已经过去时不再发动作。

## 不做

- 不改 `classifySecondEntry`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
