# 主要趋势反转意见

Status: implemented

`judgeMajorTrendReversal(swingSpan?)` 返回 `TradeJudge`。省略 `swingSpan` 时为 `2`。`bull_major_reversal` 是多头，`bear_major_reversal` 是空头。决定性 K 是 `Entry`，也就是收盘穿过再测极值的那根，必须是 `state.bar`。

持仓身份对得上且信号逆向：一条前提 `exit` 意见。顺向或身份不同：`[]`。只有破线、还没有 `Entry` 时不在这里收紧止损。
