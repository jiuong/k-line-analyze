# 十字星意见

Status: implemented

`judgeDoji` 在当根是十字星、且收盘优于平均成本时提交一条管理 `partial`。

比例是 `0.5`。价格是收盘价。多单要求收盘高于 `averageEntry`，空单要求收盘低于 `averageEntry`。相等不算浮盈。

不是十字星，或没有浮盈，返回 `[]`。不移动止损，也不查看已有离场。
