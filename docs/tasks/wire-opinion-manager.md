# wire-opinion-manager

| 项 | 值 |
|----|----|
| 优先级 | 批次 0 |
| 状态 | done |
| 规格 | [resolve-trade-conflict.md](../spec/resolve-trade-conflict.md)、[trade-judge.md](../spec/trade-judge.md) |
| 依赖 | [impl-resolve-trade-conflict](impl-resolve-trade-conflict.md)、[util-cycle-snapshot](util-cycle-snapshot.md)、[util-reversal-sequence](util-reversal-sequence.md)、[spec-trade-judge](spec-trade-judge.md) |

## 目标

组装函数收集意见，再走周期快照、四步和决议。执行层仍只收 `TradeAction`。

## 范围

- `src/strategy/tradeManage.ts`
- `tests/strategy/tradeManage.test.ts`
- [setup-measure.md](../spec/setup-measure.md) 的成交后管理一节

## 不做

- 不改 `scanTrade`
- 不实现具体 `judge*`
