# 微型双顶双底意见

Status: implemented

`judgeMicroDouble` 本身就是 `TradeJudge`。不传摆动跨度。`micro_double_top` 是空头，`micro_double_bottom` 是多头。决定性 K 是 `Entry`，必须是 `state.bar`。

持仓身份对得上且信号逆向：一条前提 `exit` 意见。顺向或身份不同：`[]`。
