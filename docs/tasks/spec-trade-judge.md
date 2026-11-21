# spec-trade-judge

| 项 | 值 |
|----|----|
| 优先级 | 批次 0 |
| 状态 | done |
| 规格 | [trade-judge.md](../spec/trade-judge.md) |
| 依赖 | [resolve-trade-conflict.md](../spec/resolve-trade-conflict.md)、[setup-measure.md](../spec/setup-measure.md) |

## 目标

写明 `judge*` 只返回意见，并在 `TradeManageBar` 上增加这笔单的身份字段 `position`。

## 范围

- `docs/spec/trade-judge.md`
- `src/utils/setupMeasure.ts` 的 `TradePosition`、`tradePositionFromCandidate` 与 `TradeManageBar.position`

`position` 与 `direction` 同级。`context` 只保留身份以外的附加事实。

```ts
type TradeJudge = (state: TradeManageBar) => readonly TradeOpinion[];
```

没有新意见时返回 `[]`。

## 不做

- 不写具体 `judge*`
- 不改 `scanTrade`
- 不返回 `AnalysisResult`
