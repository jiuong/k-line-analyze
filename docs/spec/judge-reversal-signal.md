# 反转信号意见

Status: implemented

`judgeReversalSignal` 本身就是 `TradeJudge`。`bull_reversal` 是多头，`bear_reversal` 是空头。决定性 K 是 `Confirm`，必须是 `state.bar`。

逆向提交一条前提 `exit` 意见。顺向返回 `[]`。决议层仍要四步都成立才平仓，单凭这根 K3 不会平仓。
