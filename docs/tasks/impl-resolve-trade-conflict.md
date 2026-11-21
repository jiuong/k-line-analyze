# impl-resolve-trade-conflict

| 项 | 值 |
|----|----|
| 优先级 | 批次 0 |
| 状态 | done |
| 规格 | [resolve-trade-conflict.md](../spec/resolve-trade-conflict.md) |
| 依赖 | [spec-resolve-trade-conflict](spec-resolve-trade-conflict.md) |

## 目标

用合成意见把周期、四步和意见收成 `TradeAction[]`。

## 范围

- `src/strategy/resolveTradeConflict.ts`
- `tests/strategy/resolveTradeConflict.test.ts`

不读 K 线，不调用 `classify*`。

## 不做

- 不计算周期快照
- 不扫描反转四步
- 不改 `scanTrade`
