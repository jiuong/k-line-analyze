# 内包 K 意见

Status: implemented

`judgeInsideBar` 用 `barsThroughClose` 的前一根做母棒。母棒逆势一侧更紧时提交一条管理 `tighten`。多单用母棒最低价，空单用母棒最高价。

否则返回 `[]`。内包 K 不提交平仓。
