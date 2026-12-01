# score-set-progress

| 项 | 值 |
|----|----|
| 优先级 | 考核 |
| 状态 | done |
| 规格 | [score-entry-setups.md](../spec/score-entry-setups.md) |
| 依赖 | [score-progress](score-progress.md) |

## 目标

score 脚本在一个 judge set 算完之前，能看到它停在分类、过滤的第几笔，或结算的第几笔。

## 完成

- `scoreEntrySetups` 可选 `onProgress`：`detect` 一次，`filter` / `settle` 按笔
- 终端改写当前行；重定向日志每步一行
- 不传回调时页面和接口行为不变
