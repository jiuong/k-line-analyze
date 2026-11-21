# 突破回撤意见

Status: implemented

`judgeBreakoutPullback(swingSpan?)` 返回 `TradeJudge`。省略 `swingSpan` 时为 `2`。信号方向来自 `evidence.directions`。决定性 K 是 `Entry`，必须是 `state.bar`。

持仓身份对得上时，顺向提交一条前提 `add`，`size` 是 `1`。逆向提交一条前提 `exit` 意见。对不上返回 `[]`。
