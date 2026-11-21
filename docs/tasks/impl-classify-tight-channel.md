# impl-classify-tight-channel

| 项 | 值 |
|----|----|
| 优先级 | P8 |
| 状态 | done |
| 规格 | [classify-tight-channel.md](../spec/classify-tight-channel.md) |
| 依赖 | [util-trend-form-span](util-trend-form-span.md) |

## 目标

单腿、不超过 5 根、深度不超过 0.382、价格回撤不超过平均 K 线 2 倍的通道，输出 `tight_bull_channel` / `tight_bear_channel`。

## 范围

- `src/analyze/classifyTightChannel.ts`
- `tests/analyze/classifyTightChannel.test.ts`
- 一段结果可以盖住多段小趋势

## 不做

- 不输出宽通道
- 不加图表侧栏

## 完成

- 测试覆盖多段小趋势、回撤恰好等于平均 K 线 2 倍、超过 2 倍时 `unclear`
