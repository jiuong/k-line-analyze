# trade-judge

Status: **implemented**. Tasks: [spec-trade-judge](../tasks/spec-trade-judge.md), [util-judge-context](../tasks/util-judge-context.md). Resolution: [resolve-trade-conflict.md](resolve-trade-conflict.md).

## 职能

`judge*` 只对当前已收盘的 K 提交意见。它不接收动作列表，也不改写别的 judge 的结论。决议见 `resolveTradeConflict`。

## 身份

`TradeManageBar.position` 与 `direction` 同级。组装时从 `SetupCandidate` 抄入 `basis`、`signalTime`、`signalPrice`、`range`（`tradePositionFromCandidate`）。`context` 只保留身份以外的附加事实，例如楔形的 `role`。

## 输入

```ts
type TradeJudge = (state: TradeManageBar) => readonly TradeOpinion[];
```

不增加第二个参数。带旋钮的 `judge*` 是工厂，返回值才是 `TradeJudge`。没有新意见时返回 `[]`。

`TradeOpinion` 的字段见 [resolve-trade-conflict.md](resolve-trade-conflict.md)。管理类意见只使用 `tighten` 和 `partial`。前提类的 `exit` 只表示「前提被破坏」这一项请求，是否平仓由决议函数决定。

## 共用判断

`src/strategy/judgeContext.ts`：

| 函数 | 规则 |
|------|------|
| `opinionRelation` | 信号方向与 `state.direction` 相同为 `with`，相反为 `against` |
| `entrySetup` | 用结果名、`Entry` 时间和 `range` 组成身份。没有 `Entry` 就不是一笔 |
| `samePosition` | `basis`、`signalTime`、`range` 都一致才是同一笔。缺 `end` 与有 `end` 不是同一笔 |
| `isDecisiveBar` | 决定性 K 的开盘时间等于 `state.bar` 才允许发意见 |
| `isJudgedBar` | `state.bar` 必须是 `barsThroughClose` 的最后一根 |
| `isTighterStop` | 多单新止损必须更高，空单必须更低。非有限价格不是更紧 |

非法方向抛 `TypeError`。

## 不做

- 具体 `judge*` 各自写在 `docs/spec/judge-*.md`
- 不改 `scanTrade`
- 不返回 `AnalysisResult`
- 不按历史准确率给 judge 加权
