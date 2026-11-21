# 信号 K 意见

Status: implemented

`judgeSignalBar` 只调用 `signalBarFacts`，方向用持仓方向。不调用 `classifySignalBar`。

`signalQuality` 为真，且止损在当根不利一侧之外并更紧时，提交一条管理 `tighten`。多单用最低价，空单用最高价。

同一根 K 若只在反向通过质量，不提交离场。没有新意见时返回 `[]`。
