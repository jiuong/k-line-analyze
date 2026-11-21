# ui-score-page

| 项 | 值 |
|----|----|
| 优先级 | 考核 |
| 状态 | done |
| 规格 | [score-entry-setups.md](../spec/score-entry-setups.md) |
| 依赖 | [api-score-job](api-score-job.md) |

## 目标

单独评分页只放配置和结果表。品种、周期、分析函数可多选。时间段可增删。有止盈档的函数单独选择 `TP1` / `TP2` / `TP3`。

## 完成

- 表格排序把数值空值留在末尾
- 三个指标可以单独显示
- 浏览器里走通目录、重叠勾选、时间段、提交和排序
