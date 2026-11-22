# util-cycle-snapshot

| 项 | 值 |
|----|----|
| 优先级 | 批次 0 |
| 状态 | done |
| 规格 | [resolve-trade-conflict.md](../spec/resolve-trade-conflict.md) |
| 依赖 | [spec-resolve-trade-conflict](spec-resolve-trade-conflict.md) |

## 目标

用已有分类函数给出最后一根 K 的周期和边缘位置。被选中的多头或空头标签写入 `side`。

## 范围

- `src/strategy/cycleSnapshot.ts`
- `tests/strategy/cycleSnapshot.test.ts`

只调用 `classifySpike`、`classifyTightChannel`、`classifyBroadChannel`、`classifyTradingRange`、`classifySwingTrend`。

## 不做

- 不新增形态规则
- 不发出 `TradeAction`
