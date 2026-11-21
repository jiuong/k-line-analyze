# util-reversal-sequence

| 项 | 值 |
|----|----|
| 优先级 | 批次 0 |
| 状态 | done |
| 规格 | [resolve-trade-conflict.md](../spec/resolve-trade-conflict.md) |
| 依赖 | [spec-resolve-trade-conflict](spec-resolve-trade-conflict.md) |

## 目标

在已收盘前缀上汇总反转四步，并在顺势新极值时清空。

## 范围

- `src/strategy/reversalSequence.ts`
- `tests/strategy/reversalSequence.test.ts`

调用已有的破线、极值再测试、反转信号和跟随分类。

## 不做

- 不发出 `TradeAction`
- 不把四步收成平仓
