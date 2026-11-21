# impl-judge-climax

| 项 | 值 |
|----|----|
| 优先级 | 批次 2 |
| 状态 | todo |
| 规格 | [judge-climax.md](../spec/judge-climax.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[impl-classify-climax](impl-classify-climax.md) |

## 目标

连续至少三根同向趋势 K 的最后一根收盘，且与持仓同向时，部分离场。

## 范围

- `src/strategy/judgeClimax.ts`
- `docs/spec/judge-climax.md`
- `tests/strategy/judgeClimax.test.ts`

只采用 `classifyClimax` 里 `source` 为 `bars` 的结果。腿幅度至少为前一段两倍的那条不发动作。决定性 K 必须是 `state.bar`。

- `with`：部分 `exit`，价格为当根收盘。
- `against`：返回收到的 `actions`。

夹具只用连续三根趋势 K。同一段 K 线配多单和空单。

## 不做

- 不把高潮当作反手入场
- 不改 `classifyClimax`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
