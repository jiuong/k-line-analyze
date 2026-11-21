# util-judge-context

| 项 | 值 |
|----|----|
| 优先级 | 批次 0 |
| 状态 | done |
| 规格 | [trade-judge.md](../spec/trade-judge.md) |
| 依赖 | [spec-trade-judge](spec-trade-judge.md) |

## 目标

提供各 `judge*` 共用的纯函数：信号相对持仓的方向、是不是同一笔单、决定性 K 是不是当根、止损是否更紧。

## 范围

- `src/strategy/judgeContext.ts`
- `tests/strategy/judgeContext.test.ts`

共用函数：

- 信号方向与 `state.direction` 相同为 `with`，相反为 `against`
- 结果名、`Entry` 时间和 `range` 组成一笔身份；没有 `Entry` 就不是
- `basis`、`signalTime`、`range` 都与 `state.position` 一致才算同一笔单
- 决定性 K 的开盘时间等于 `state.bar` 才允许发意见
- `state.bar` 必须是 `barsThroughClose` 的最后一根
- 多单新止损必须更高，空单新止损必须更低；否则视为没有收紧

## 不做

- 不写具体 `judge*`
- 不改 `scanTrade`
- 不调用 `classify*`
- 不返回 `AnalysisResult`

## 完成

- 测试覆盖 `with` / `against`、身份三项各缺一项、决定性 K 不是当根、止损更松
