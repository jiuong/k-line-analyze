# impl-judge-signal-bar

| 项 | 值 |
|----|----|
| 优先级 | 批次 1 |
| 状态 | todo |
| 规格 | [judge-signal-bar.md](../spec/judge-signal-bar.md) |
| 依赖 | [util-judge-context](util-judge-context.md)、[util-bar-predicates](util-bar-predicates.md) |

## 目标

当根满足信号 K 质量时，顺向把止损收到这根 K 外侧；逆向在这根 K 外侧挂离场单。

## 范围

- `src/strategy/judgeSignalBar.ts`
- `docs/spec/judge-signal-bar.md`
- `tests/strategy/judgeSignalBar.test.ts`

只调用 `signalBarFacts`。当根须是趋势 K，收盘在外侧三分之一，不利影线不超过区间的 0.25，并且不是十字、内包或外包。

- `with`：`adjust` 止损到这根 K 外侧，且必须更紧。
- `against`：`exit` 的价格在这根 K 外侧，不等于收盘，从下一根挂单。

同一根 K，多单和空单各测一次。质量不合格时返回收到的 `actions`。

## 不做

- 不调用 `classifySignalBar`
- 不改 `scanTrade`
- 不在 `measure*` 内部引用本函数
- 不核对 `position`
- 不返回 `AnalysisResult`
