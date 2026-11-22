# 二次入场意见

Status: implemented

`judgeSecondEntry` 本身就是 `TradeJudge`。调用 `classifySecondEntry` 的默认次数，所以只用 `high2` 和 `low2`。`high2` 是多头，`low2` 是空头。加仓只在该 `high2` 或 `low2` 第一次出现、且 `Entry` 所在的突破 K 就是 `state.bar` 时提交。摆动确认晚于突破 K 时返回 `[]`，不按之后的收盘追价。

顺向提交一条前提 `add`，`size` 是 `1`，`price` 是 `Entry`。逆向返回 `[]`，不平仓。同一笔持仓是否已经加过，由决议层看 `size > 1`。

成交后管理一只二次入场时，这个函数排在 [secondEntryJudges](../../src/strategy/secondEntryJudges.ts) 里，不调用其它 judge。
