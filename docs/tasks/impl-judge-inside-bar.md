# impl-judge-inside-bar

| 项 | 值 |
|----|----|
| 优先级 | 批次 1 |
| 状态 | todo |
| 规格 | [judge-inside-bar.md](../spec/judge-inside-bar.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[util-bar-predicates](util-bar-predicates.md) |

## 目标

内包 K 收盘时，只在母棒逆势一侧比当前止损更紧时，把止损收到母棒外侧。

## 范围

- `src/strategy/judgeInsideBar.ts`
- `docs/spec/judge-inside-bar.md`
- `tests/strategy/judgeInsideBar.test.ts`

调用 `isInsideBar`。多单看母棒低点，空单看母棒高点。更松则返回收到的 `actions`。不因内包离场。

相邻两根 K，多单和空单各测一次。另测母棒并不比当前止损更紧。

## 不做

- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
