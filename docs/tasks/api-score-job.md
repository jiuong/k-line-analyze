# api-score-job

| 项 | 值 |
|----|----|
| 优先级 | 考核 |
| 状态 | done |
| 规格 | [score-entry-setups.md](../spec/score-entry-setups.md) |
| 依赖 | [impl-score-entry-setups](impl-score-entry-setups.md) |

## 目标

`POST /api/score` 建立任务，`GET /api/score/:id` 读取进度。计算放在 worker，组合之间独立。

## 完成

- 非法配置返回 400，不启动任务
- 加载失败只记在对应行
- 空 K 线不调用评分函数
