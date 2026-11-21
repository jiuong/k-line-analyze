# 失败突破意见

Status: implemented

`judgeFailedBreakout` 本身就是 `TradeJudge`。信号方向来自 `evidence.directions`。决定性 K 是 `Entry`，必须是 `state.bar`。

`basis`、`signalTime`（`Entry` 时间）和 `range` 必须与 `state.position` 一致。否则返回 `[]`。

对得上且信号逆向：一条前提 `exit` 意见。仓的 `basis` 已是 `failed_breakout` 且信号顺向：`[]`。不把失败突破当成一笔新的反向入场。
