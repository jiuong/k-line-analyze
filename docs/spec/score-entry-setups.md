# scoreEntrySetups

Status: **implemented**. Tasks: `spec-score-entry-setups`, `export-setup-candidates`, `impl-score-entry-setups`, `api-score-job`, `ui-score-page`, `ui-score-judges`, `score-progress`, `score-entry-count`, `score-pin-rows`, `score-remember-ranges`, `score-quarter-minutes`, `score-history`, `score-cancel`, `score-set-progress`, `score-batch-parallel`.

考核每个入场测量函数自己的信号。函数之间各算各的。不拉行情，也不在评分页画 K 线。

## 输入

```ts
type ScoreSetProgress =
  | { phase: "detect" }
  | { phase: "filter" | "settle"; index: number; total: number };

function scoreEntrySetups(
  bars: Bar[],
  options: {
    from: string | number;
    to?: string | number;
    functionId: ScoreFunctionId;
    target?: "TP1" | "TP2" | "TP3";
    judges?: ScoreJudgeId[];
    entryCount?: number;
    overlap?: { partial?: boolean; nested?: boolean; outer?: boolean };
    swingSpan?: number;
    detect?: (prefix: readonly Bar[]) => readonly SetupCandidate[];
    onProgress?: (progress: ScoreSetProgress) => void;
  },
): ScoreReport;
```

`bars` 按开盘时间升序，且不能为空。`from` 之前的 K 只作结构，不发单。省略 `to` 时用最后一根。`to` 早于 `from` 抛 `TypeError`。窗口里没有 K 时返回空统计，不抛。

`detect` 只给测试替换分类器。缺省时按 `functionId` 调用对应 classify，再用导出的候选转换。

`judges` 只给 `measureSecondEntry`。省略时挂上现在的 9 个：趋势线突破、极端回踩、反转信号、高潮、Second entry、趋势 K、信号 K、内包 K、十字星。传入的 id 按这个目录顺序取子集。空数组挂空名单，成交后不再改止损或仓位。其它函数带 `judges` 时，任务体返回 HTTP 400。

`entryCount` 也只给 `measureSecondEntry`。省略等于 2，也就是自上次新极值归零后的第 2 次顺势突破。传入的值必须是大于等于 1 的整数。其它函数带了这个字段时，任务体返回 HTTP 400。主趋势 span 仍是 2。`entrySwingSpan` 仍是 1，只用来找止损腿 P1。复盘和 judge 不读这个字段。

`minRewardRisk` 只给 `measureWedge`。计划盈利 / 风险低于它的候选不入场。`scaleOutAtR` 与 `scaleOutFraction` 只给 `measureFailedBreakout`：有利波动达到该 R 时按比例减仓，其余仓位仍看所选止盈；比例省略为 `0.5`。`breakevenAtR` 只给 `measureDoubleTopBottom`：达到该 R 后，下一根 K 起止损改到入场价。这三个字段页面任务体不读。

`onProgress` 可选。不传时不调用，页面和 `POST /api/score` 都不传。窗口里没有 K 时也不调用。有窗口时，建市场带之前发一次 `{ phase: "detect" }`。窗口内每一笔候选开始过滤前发 `{ phase: "filter", index, total }`，`index` 从 1 计。收下的每一笔在结算前发 `{ phase: "settle", index, total }`。没有入场就不发 filter 和 settle。按笔上报，不按 K 线。

## 因果

每个考核格只把截止 `to` 的 K 交给分类器一次。`Entry.time` 落在 `from` 到 `to` 里的候选都收下，按入场时间排序后再套重叠规则。入场更早、要等后面的 K 才被认出来的信号也收下，因为摆动确认本来就在突破根之后。同一 `basis + direction + entryTime + entry` 只处理一次。`from` 之前的 K 只作结构，不发单。

成交沿用 `resolveTradeResult`：入场 K 当根起，先碰到 `Entry` 才成交；更早碰到止损为未成交。同一根里有采样时按采样先后，没有采样时整根高低价算一次。`to` 之后的 K 不参与。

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

- 胜率 = `wins / (wins + losses)`，没有已决交易时为 `null`。已离场单的总盈亏大于 0 记盈，否则记亏
- 盈亏比 = 盈利单平均实际 R / 亏损单平均实际 R 的绝对值。缺盈利或缺亏损时为 `null`
- 数学期望 = 已离场单实际 R 的平均。实际 R 是总盈亏 / 初始风险。没有成交明细时，盈利用计划 `rewardRisk`，亏损用 `-1`

`SetupStats.avgRewardRisk` 不变。比率在 `scoreTradeStats`。

## 后台与页面

`POST /api/score` 校验配置并返回 `{ id }`。计算在 `worker_threads` 里，避免堵住 `GET /api/bars`。worker 入口先用 esbuild 打成单个 JavaScript 再启动：Node 22 能直接执行 `.ts` worker，但不会把其中的 `.js` 导入解析到 `.ts` 源文件。`GET /api/score/:id` 返回 `running` / `done` / `error`、`total` 和已经算完的行。加载或计算抛错时，该行写下 `error`，任务立刻标成 `error`，后面的组合不再算。没有 K 线仍只记在该行，任务继续。Worker 退出时若还在 `running`，错误是「考核中断」。

每一行是品种 + 周期 + 时间段 + 分析函数，并带笔数、胜、负、持仓、未成交和三项比率。加载时在 `from` 之前多取 300 根作为结构（`SCORE_WARMUP_BARS`）。MT5 请求 5 秒无响应即中止；超时或连不上时，同品种同周期的缓存会拼到一起，拼完的两端能盖住这次加载窗口就截取后继续考核。

结算前对截止 `to` 的窗口建一次市场带（`buildMarketTape`）。持仓管理里的 `cycleSnapshot` 与 `reversalSequence` 读带上对应前缀的格子，不再对每一根重扫整段。结构类 judge 仍各自分类。

## 命令行批量

`npm run score -- --batch <file>` 把 JSON 里的每个 judge set 当作一次独立计算。多于一个 set 时按 CPU 核数开 worker；`--jobs` 可以改这个上限，`--jobs 1` 仍在主线程里逐个算，并保留 detect / filter / settle 进度。同一个 `symbol|timeframe|from|to` 只拉一次 K 线。结果行、Run ID 和导出文件按 JSON 里的 case、set 顺序。某个 set 计算失败只记在该行；K 线为空或加载失败则整次退出。评分页仍是单个 worker，组合之间串行。

页面是 [`web/score.html`](../../web/score.html)。复盘页不改画法，只加一个到评分页的链接。顶部是品种、周期和可增删的时间段。时间段写在浏览器本地，下次打开沿用上次的开始和结束。分钟只能选 00、15、30、45。颈部是三个重叠勾选、分析函数勾选，以及勾选后才展开的子项：有档位的函数各自选 `TP1` / `TP2` / `TP3`，Second entry 另有次数 1、2、3（默认 2）和上述 9 个 judge，默认全选。胜率、数学期望、盈亏比的列开关也在颈部。肩部是开始考核、进度条和状态栏。进行中显示 `考核 3/12`。当前这一格还没算完时停在 `考核 0/N · 计算中`，进度条保持活动状态；整格算完才增加已完成数并写出该行。请求失败或任务 `error` 时停止轮询并写出错误。剩下的高度是结果表，只滚动表体，列头固定并可排序；数值空值在两种方向里都排在末尾。笔数、胜、负、持仓、未成交始终显示。没有已决交易时三项比率是 `—`。每一行有「条件」，写出当时勾中的重叠、止盈档、Second entry 次数和 judge。没有错误的行可以「固定」：快照留在表顶，不参与排序，下一次考核仍在，用来对照不同勾选。同一轮同一格再点是取消，不复制第二份。刷新页面后固定行消失。肩部可以「保存」当前固定行和本轮结果，最多留下 30 条；刷新后最近一条回到表顶，其余列在表上方，可以载入或删除。进行中可以「取消」，服务端停掉该任务，已算完的行留下，状态是「已取消」。再点「开始考核」会先取消上一轮。

## 错误

| 情况 | 行为 |
|------|------|
| `bars` 非数组、为空或时间倒序 | `TypeError` |
| `to` 早于 `from` | `TypeError` |
| 未知函数，或单目标函数带了止盈档 | `TypeError` |
| 未知 judge、重复 judge，或非 Second entry 带了 `judges` | HTTP 400 |
| 非 Second entry 带了 `entryCount`，或次数不是大于等于 1 的整数 | HTTP 400 |
| 任务体缺字段、时间段反了、未知周期 | HTTP 400 |
| 某一组合没有 K | 该行 `error: no bars`，其余继续 |
| 某一组合加载或计算抛错 | 该行 `error`，任务停止 |
