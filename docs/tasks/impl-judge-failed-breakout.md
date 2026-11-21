# impl-judge-failed-breakout

| 项 | 值 |
|----|----|
| 优先级 | 批次 3 |
| 状态 | todo |
| 规格 | [judge-failed-breakout.md](../spec/judge-failed-breakout.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[impl-classify-failed-breakout](impl-classify-failed-breakout.md) |

## 目标

同一笔突破在收回边界的当根失败时，仍持有原突破方向的仓位离场。失败突破仓本身不再加仓，也不因此离场。

## 范围

- `src/strategy/judgeFailedBreakout.ts`
- `docs/spec/judge-failed-breakout.md`
- `tests/strategy/judgeFailedBreakout.test.ts`

在 `barsThroughClose` 上调用 `classifyFailedBreakout`。决定性 K 必须是 `state.bar`。`basis`、`signalTime`、`range` 必须对上 `state.position`。对不上时返回收到的 `actions`。

- 持仓方向仍是原突破方向，失败信号为 `against`：`exit`。
- 持仓本身是 `failed_breakout`，失败信号为 `with`：返回收到的 `actions`。

同一段 K 线配这两种仓位，再配一个 `position` 对不上的 `state`。

## 不做

- 不把失败突破猜成一笔新的反向入场
- 不改 `classifyFailedBreakout`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不返回 `AnalysisResult`
