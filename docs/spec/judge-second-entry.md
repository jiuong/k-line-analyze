# 二次入场意见

Status: implemented

`judgeSecondEntry` 本身就是 `TradeJudge`。调用 `classifySecondEntry` 的默认次数，所以只用 `high2` 和 `low2`。`high2` 是多头，`low2` 是空头。二次入场要等摆动确认，突破 K 可以早于当根。加仓意见只在该 `high2` 或 `low2` 第一次出现的那根 K 上提交，该 K 必须是 `state.bar`。

顺向提交一条前提 `add`，`size` 是 `1`。逆向返回 `[]`，不平仓。
