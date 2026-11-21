# impl-judge-outside-bar

| 项 | 值 |
|----|----|
| 优先级 | 批次 1 |
| 状态 | todo |
| 规格 | [judge-outside-bar.md](../spec/judge-outside-bar.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[util-bar-predicates](util-bar-predicates.md) |

## 目标

外包 K 的收盘方向与持仓相反时离场。顺向外包不移动止损。

## 范围

- `src/strategy/judgeOutsideBar.ts`
- `docs/spec/judge-outside-bar.md`
- `tests/strategy/judgeOutsideBar.test.ts`

调用 `isOutsideBar`。方向看这根 K 的收盘。`against` 为 `exit`。`with` 返回收到的 `actions`，避免把止损放得更远。

同一根外包 K，多单和空单各测一次。

## 不做

- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
