# impl-judge-wedge

| 项 | 值 |
|----|----|
| 优先级 | 批次 3 |
| 状态 | todo |
| 规格 | [judge-wedge.md](../spec/judge-wedge.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[impl-classify-wedge](impl-classify-wedge.md) |

## 目标

同一笔楔形在收盘反向穿过第三段起点、且与持仓相反时离场。

## 范围

- `src/strategy/judgeWedge.ts`
- `docs/spec/judge-wedge.md`
- `tests/strategy/judgeWedge.test.ts`

在 `barsThroughClose` 上调用 `classifyWedge`。决定性 K 必须是 `state.bar`。`basis`、`signalTime`、`range` 必须对上 `state.position`。对不上时返回收到的 `actions`。

- `against`：`exit`。
- `with`：返回收到的 `actions`。

同一段 K 线配多单和空单，再配一个 `position` 对不上的 `state`。

## 不做

- 不改 `classifyWedge`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不返回 `AnalysisResult`
