# ui-score-judges

| 项 | 值 |
|----|----|
| 优先级 | 考核 |
| 状态 | done |
| 规格 | [score-entry-setups.md](../spec/score-entry-setups.md) |
| 依赖 | [ui-score-page](ui-score-page.md) |

## 目标

考核页分成固定的条件、函数子项、开始按钮，以及占满剩余高度的结果表。Second entry 可以勾选成交后的 judge，默认全选。

## 完成

- 品种、周期、时间段留在顶部
- 分析函数改为勾选，子项在勾选后展开
- Second entry 的 9 个 judge 默认全选，空名单不再改止损或仓位
- 结果表只在自己的区域滚动，表头固定
