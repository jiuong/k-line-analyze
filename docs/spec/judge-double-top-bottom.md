# 双顶双底意见

Status: implemented

`judgeDoubleTopBottom(swingSpan?)` 返回 `TradeJudge`。省略 `swingSpan` 时为 `2`。`double_top` 是空头，`double_bottom` 是多头。决定性 K 是颈线跌破或涨破的 `Entry`，必须是 `state.bar`。

持仓身份对得上且信号逆向：一条前提 `exit` 意见。顺向或身份不同：`[]`。
