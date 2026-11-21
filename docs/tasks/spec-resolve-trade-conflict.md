# spec-resolve-trade-conflict

| 项 | 值 |
|----|----|
| 优先级 | 批次 0 |
| 状态 | done |
| 规格 | [resolve-trade-conflict.md](../spec/resolve-trade-conflict.md) |
| 依赖 | [setup-measure.md](../spec/setup-measure.md) |

## 目标

写明持仓冲突的周期、意见、四步和决议。judge 不按历史准确率加权。

## 范围

- `docs/spec/resolve-trade-conflict.md`
- [tasks/README.md](README.md) 的 Judge 一节
- [project-tasks.md](../project-tasks.md) 的 `Parent: Judge 封装`

批次 1–3 暂停。具体 `judge*` 仍不实现。

## 不做

- 不写决议函数的实现
- 不改 `scanTrade`
- 不建权重表
