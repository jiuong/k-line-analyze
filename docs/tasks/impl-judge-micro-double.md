# impl-judge-micro-double

| 项 | 值 |
|----|----|
| 优先级 | 批次 3 |
| 状态 | todo |
| 规格 | [judge-micro-double.md](../spec/judge-micro-double.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[impl-classify-micro-double](impl-classify-micro-double.md) |

## 目标

同一笔微型双顶或双底在收盘穿过对侧极值、且与持仓相反时离场。

## 范围

- `src/strategy/judgeMicroDouble.ts`
- `docs/spec/judge-micro-double.md`
- `tests/strategy/judgeMicroDouble.test.ts`

在 `barsThroughClose` 上调用 `classifyMicroDouble`。决定性 K 必须是 `state.bar`。不看摆动。`basis`、`signalTime`、`range` 必须对上 `state.position`。对不上时返回收到的 `actions`。

- `against`：`exit`。
- `with`：返回收到的 `actions`。

同一段 K 线配多单和空单，再配一个 `position` 对不上的 `state`。

## 不做

- 不改 `classifyMicroDouble`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不返回 `AnalysisResult`
