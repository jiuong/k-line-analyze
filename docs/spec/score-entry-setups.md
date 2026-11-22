# scoreEntrySetups

Status: **implemented**. Tasks: `spec-score-entry-setups`, `export-setup-candidates`, `impl-score-entry-setups`, `api-score-job`, `ui-score-page`, `ui-score-judges`.

考核每个入场测量函数自己的信号。函数之间各算各的。不拉行情，也不在评分页画 K 线。

## 输入

```ts
function scoreEntrySetups(
  bars: Bar[],
  options: {
    from: string | number;
    to?: string | number;
    functionId: ScoreFunctionId;
    target?: "TP1" | "TP2" | "TP3";
    judges?: ScoreJudgeId[];
    overlap?: { partial?: boolean; nested?: boolean; outer?: boolean };
    swingSpan?: number;
    detect?: (prefix: readonly Bar[]) => readonly SetupCandidate[];
  },
): ScoreReport;
```

`bars` 按开盘时间升序，且不能为空。`from` 之前的 K 只作结构，不发单。省略 `to` 时用最后一根。`to` 早于 `from` 抛 `TypeError`。窗口里没有 K 时返回空统计，不抛。

`detect` 只给测试替换分类器。缺省时按 `functionId` 调用对应 classify，再用导出的候选转换。

`judges` 只给 `measureSecondEntry`。省略时挂上现在的 9 个：趋势线突破、极端回踩、反转信号、高潮、Second entry、趋势 K、信号 K、内包 K、十字星。传入的 id 按这个目录顺序取子集。空数组挂空名单，成交后不再改止损或仓位。其它函数带 `judges` 时，任务体返回 HTTP 400。

## 因果

每一步只把截至当前已收盘 K 的前缀交给分类器。`Entry.time` 必须等于这根 K，才考虑下单。入场时间更早、却要等后面的 K 才出现的信号丢掉。同一 `basis + direction + entryTime + entry` 只处理一次。

成交沿用 `resolveTradeResult`：信号 K 的下一根起，先碰到 `Entry` 才成交；先碰到止损为未成交。同一根先看止损。`to` 之后的 K 不参与。

回放过程中，窗口结束前还没碰到入场或止损的挂单是 `pending`（`scanTrade`）。评到 `to` 时仍未成交的记为 `unfilled`。

## 同形态重叠

对照的是同一函数里仍在挂单或未离场的交易。多空算同一函数。区间终点缺失时用当前入场 K。终点早于起点抛 `TypeError`。

| 关系 | 含义 | 允许条件 |
|------|------|----------|
| 不相交 | 两边没有公共时间 | 始终可以开 |
| 部分重叠 | 相交，且谁也不包含谁。端点相接算这种 | `overlap.partial` |
| 内嵌 | 新区间完全落在未结束区间里。两端相同也算内嵌 | `overlap.nested` |
| 外包 | 新区间完全包住未结束区间 | `overlap.outer` |

三项默认 `false`。同一根上按候选顺序，先通过的先占位。点位顺序不成立的候选进 `invalid`，不占位。被重叠规则拒绝的计入 `skipped`。

## 止盈

| 函数 | 可选档 | 默认 |
|------|--------|------|
| `measureSecondEntry` | `TP1` `TP2` `TP3` | `TP1` |
| `measureFailedBreakout` | `TP1` `TP2` `TP3` | `TP1` |
| `measureBreakoutPullback` | 无，用 `Target` | |
| `measureWedge` | 无，用 `Target` | |
| `measureMajorTrendReversal` | 无，用 `Target` | |
| `measureDoubleTopBottom` | 无，用颈线 1 倍测量移动 | |

给没有档位的函数传 `target` 抛 `TypeError`。某一结果缺少所选档时，这条候选不出现。`measure*` 自己的报告仍用原来的目标，不读考核配置。

## 统计

`open` 与 `unfilled` 不进三项比率。

- 胜率 = `wins / (wins + losses)`，没有已决交易时为 `null`
- 盈亏比 = 盈利单计划 `reward/risk` 的平均。没有盈利单时为 `null`
- 数学期望 = 已决交易的平均实现 R。盈利加 `rewardRisk`，亏损加 `-1`。全亏时为 `-1`

`SetupStats.avgRewardRisk` 不变。比率在 `scoreTradeStats`。

## 后台与页面

`POST /api/score` 校验配置并返回 `{ id }`。计算在 `worker_threads` 里，避免堵住 `GET /api/bars`。`GET /api/score/:id` 返回 `running` / `done` / `error` 和已经算完的行。

每一行是品种 + 周期 + 时间段 + 分析函数。加载时在 `from` 之前多取 300 根作为结构（`SCORE_WARMUP_BARS`）。某一格失败只写在该行的 `error` 上。

页面是 [`web/score.html`](../../web/score.html)。复盘页不改画法，只加一个到评分页的链接。顶部是品种、周期和可增删的时间段。颈部是三个重叠勾选、分析函数勾选，以及勾选后才展开的子项：有档位的函数各自选 `TP1` / `TP2` / `TP3`，Second entry 另有上述 9 个 judge，默认全选。胜率、数学期望、盈亏比的列开关也在颈部。肩部是开始考核。剩下的高度是结果表，只滚动表体，列头固定并可排序；数值空值在两种方向里都排在末尾。

## 错误

| 情况 | 行为 |
|------|------|
| `bars` 非数组、为空或时间倒序 | `TypeError` |
| `to` 早于 `from` | `TypeError` |
| 未知函数，或单目标函数带了止盈档 | `TypeError` |
| 未知 judge、重复 judge，或非 Second entry 带了 `judges` | HTTP 400 |
| 任务体缺字段、时间段反了、未知周期 | HTTP 400 |
| 某一组合没有 K 或加载失败 | 该行 `error`，其余继续 |
