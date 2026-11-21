# impl-score-entry-setups

| 项 | 值 |
|----|----|
| 优先级 | 考核 |
| 状态 | done |
| 规格 | [score-entry-setups.md](../spec/score-entry-setups.md) |
| 依赖 | [export-setup-candidates](export-setup-candidates.md) |

## 目标

实现 `scoreEntrySetups`：只在入场 K 收盘时收下信号，按同形态区间决定能否再开，并用入场后的 K 结算。

## 完成

- 迟到信号被丢
- 止损入场、未成交不进胜率与期望
- `to` 之后的 K 不把未离场改成盈利
- 内嵌默认拒绝，勾选后可以开
- 全亏时期望为 `-1`
