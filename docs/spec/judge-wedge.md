# 楔形意见

Status: implemented

`judgeWedge(swingSpan?)` 返回 `TradeJudge`。省略 `swingSpan` 时为 `2`。`wedge_top` 是空头，`wedge_bottom` 是多头。决定性 K 是 `Entry`，必须是 `state.bar`。还没有 `Entry` 的楔形不提交意见。

持仓身份对得上且信号逆向：一条前提 `exit` 意见。顺向或身份不同：`[]`。
