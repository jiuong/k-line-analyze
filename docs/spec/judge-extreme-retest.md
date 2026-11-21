# 极值再测意见

Status: implemented

`judgeExtremeRetest(swingSpan?)` 返回 `TradeJudge`。省略 `swingSpan` 时为 `2`。

在 `barsThroughClose` 上调用 `classifyExtremeRetest`。`higher_low` 是多头信号，`lower_high` 是空头信号。摆动要右侧 K 确认，所以再测价所在的 K 可以早于当根。意见只在这根再测第一次出现的那根 K 上提交，该 K 必须是 `state.bar`。之后再出现同一条再测，返回 `[]`。

顺向且止损在再测价之外并更紧时，提交一条前提 `tighten`。逆向返回 `[]`。不核对持仓身份。
