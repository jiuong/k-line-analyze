# export-setup-candidates

| 项 | 值 |
|----|----|
| 优先级 | 考核 |
| 状态 | done |
| 规格 | [score-entry-setups.md](../spec/score-entry-setups.md) |
| 依赖 | [spec-score-entry-setups](spec-score-entry-setups.md) |

## 目标

六个 `measure*` 导出与自己报告相同的候选转换。二次入场和失败突破可以改 `TP1` / `TP2` / `TP3`。原报告仍用原来的目标。

## 完成

- `secondEntryCandidates` 与 `measureSecondEntry` 的目标价一致，且 `TP2` 能换目标
- 失败突破的三档和双顶的颈线测量移动有单测
