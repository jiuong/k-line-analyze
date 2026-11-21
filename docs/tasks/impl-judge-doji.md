# impl-judge-doji

| 项 | 值 |
|----|----|
| 优先级 | 批次 1 |
| 状态 | todo |
| 规格 | [judge-doji.md](../spec/judge-doji.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[util-bar-predicates](util-bar-predicates.md) |

## 目标

持仓已有浮盈时，十字星收盘部分离场。不把止损收到十字的高点或低点之外。

## 范围

- `src/strategy/judgeDoji.ts`
- `docs/spec/judge-doji.md`
- `tests/strategy/judgeDoji.test.ts`

调用 `isDoji`。多空共用部分 `exit`，价格为当根收盘。没有浮盈时返回收到的 `actions`。收到的列表里已经有 `exit` 时，不再加一笔。

同一根十字，多单和空单各测一次。另测已有 `exit`，以及尚未浮盈。

## 不做

- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
