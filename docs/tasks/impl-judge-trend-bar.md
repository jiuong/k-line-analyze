# impl-judge-trend-bar

| 项 | 值 |
|----|----|
| 优先级 | 批次 1 |
| 状态 | todo |
| 规格 | [judge-trend-bar.md](../spec/judge-trend-bar.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[util-bar-predicates](util-bar-predicates.md) |

## 目标

一根趋势 K 收盘时，顺向收紧止损，逆向且收在反向三分之一时离场。

## 范围

- `src/strategy/judgeTrendBar.ts`
- `docs/spec/judge-trend-bar.md`
- `tests/strategy/judgeTrendBar.test.ts`

调用 `isBullTrendBar` / `isBearTrendBar`。不重跑 `classifyTrendBar`。

- `with`：`adjust` 止损到该 K 逆势极值之外，且必须更紧。保留已有目标。
- `against` 且收盘在反向三分之一：`exit`。
- 实体够大但收在中间：返回收到的 `actions`。

同一根或相邻两根 K，多单和空单各测一次。

## 不做

- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
