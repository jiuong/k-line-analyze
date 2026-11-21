# 趋势线突破意见

Status: implemented

`judgeTrendlineBreak(swingSpan?)` 返回 `TradeJudge`。省略 `swingSpan` 时为 `2`。

`bear_line_break` 是空头信号，`bull_line_break` 是多头信号。决定性 K 是 `BreakBar`，必须是 `state.bar`。

逆向且止损更紧时提交一条前提 `tighten`。多单用突破 K 的最低价，空单用最高价。顺向返回 `[]`。这不是平仓。
