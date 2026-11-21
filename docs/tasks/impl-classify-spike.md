# impl-classify-spike

| 项 | 值 |
|----|----|
| 优先级 | P8 |
| 状态 | done |
| 规格 | [classify-spike.md](../spec/classify-spike.md) |
| 依赖 | [util-trend-form-span](util-trend-form-span.md) |

## 目标

短暂停推进输出 `bull_spike` / `bear_spike`。

## 范围

- `src/analyze/classifySpike.ts`
- `tests/analyze/classifySpike.test.ts`
- 同一主趋势里，通道之后可以再有一段急速

## 不做

- 不输出窄通道或宽通道
- 不加图表侧栏

## 完成

- 测试覆盖纯急速、第二段急速、空头急速、`unclear`、`TypeError`
