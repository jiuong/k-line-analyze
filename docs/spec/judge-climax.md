# 高潮意见

Status: implemented

`judgeClimax` 本身就是 `TradeJudge`。只采用 `evidence.items` 里 `source === "bars"` 的结果。`buy_climax` 是多头，`sell_climax` 是空头。决定性 K 是 `range.end`，必须是 `state.bar`。

顺向提交一条前提 `partial`。比例是 `0.5`，价格是收盘。逆向、以及 `source === "legs"`，返回 `[]`。不反手。
