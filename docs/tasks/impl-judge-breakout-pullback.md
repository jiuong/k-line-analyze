# impl-judge-breakout-pullback

| 项 | 值 |
|----|----|
| 优先级 | 批次 3 |
| 状态 | todo |
| 规格 | [judge-breakout-pullback.md](../spec/judge-breakout-pullback.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[impl-classify-breakout-pullback](impl-classify-breakout-pullback.md) |

## 目标

同一笔突破的回测再出发时，顺向加仓，逆向离场。

## 范围

- `src/strategy/judgeBreakoutPullback.ts`
- `docs/spec/judge-breakout-pullback.md`
- `tests/strategy/judgeBreakoutPullback.test.ts`

在 `barsThroughClose` 上调用 `classifyBreakoutPullback`。决定性 K 必须是 `state.bar`。`basis`、`signalTime`、`range` 必须对上 `state.position`。对不上时返回收到的 `actions`。

- `with`：`add`。
- `against`：`exit`。

同一段 K 线配多单和空单，再配一个 `position` 对不上的 `state`。

## 不做

- 不改 `classifyBreakoutPullback`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不返回 `AnalysisResult`
