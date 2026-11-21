# impl-classify-broad-channel

| 项 | 值 |
|----|----|
| 优先级 | P8 |
| 状态 | done |
| 规格 | [classify-broad-channel.md](../spec/classify-broad-channel.md) |
| 依赖 | [util-trend-form-span](util-trend-form-span.md) |

## 目标

未满足窄通道的深度不超过 1 的走势，输出 `broad_bull_channel` / `broad_bear_channel`。

## 范围

- `src/analyze/classifyBroadChannel.ts`
- `tests/analyze/classifyBroadChannel.test.ts`
- 过深、过长、多腿各算宽通道

## 不做

- 不输出窄通道
- 不加图表侧栏

## 完成

- 测试覆盖过深、超过 5 根、两段不利腿，以及窄通道行情下的 `unclear`
