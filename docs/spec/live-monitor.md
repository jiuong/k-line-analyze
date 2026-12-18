# live-monitor

Status: **implemented**. Tasks: `spec-live-monitor`, `trade-exit-field`, `chart-active-levels`, `monitor-journal`, `api-monitor-journal`, `ui-live-monitor`, `monitor-session-account`, `monitor-detect-from`, `monitor-judge-epoch`, `monitor-epoch-start`, `monitor-session-delete`, `monitor-entry-fill`, `monitor-symbol-lots`, `monitor-session-initial`, `monitor-margin-cap`, `monitor-trade-lots-pnl`.

页面：[`web/monitor.html`](../../web/monitor.html)。纸面监控，不下单。拉取和分析在开发服务进程里。可以同时跑多路命名会话。页面隐藏或关闭后，进行中的会话仍继续，直到点「停止」或开发服务退出。退出后这些会话标成已停止，下次启动不自动恢复轮询。

## 行为

1. 只监控一个品种、一个周期。形态是评分目录里的 6 个 `measure*`。勾选 Second entry 后可以选次数 1、2、3（默认 2，即 H2/L2）、止盈 `TP1` / `TP2` / `TP3`（默认 `TP1`），并勾选 judge，目录与评分页相同。次数只传给 Second entry 的分类和测量。止盈只作为该函数的胜率目标。空名单成交后不再改止损或仓位。省略 `judges` 时，复盘页的 Second entry 仍用默认 9 个。勾选 Failed breakout 后同样可选 `TP1` / `TP2` / `TP3`，默认 `TP1`。其它 measure 不挂 judge，也没有止盈档。省略止盈时这两个函数仍用 `TP1`。
2. 开始时要有名称（去空白后 1–32 字，库里已有会话含已停止的不能重名），并生成 session id。会话、交易明细和交易汇总写入 `testdata/monitor/monitor.db`（`node:sqlite`）。记下开始时间、品种、周期、起始资金、单笔最大风险比例、持仓保证金比例、检测起点。检测起点是包含「现在」的那根 K 的开盘时间。先取它之前的 500 根作背景，之后大约每 5 秒拉最新 500 根（`refresh`）并只追加：新时间补上，同一时间用新的 OHLC，左端不裁。`signalTime` 早于检测起点的信号不入账。每一路各自做这件事。不再写 `sessions/<id>.json`。
3. 整次 `runReview` 只在已收盘序列变化，或形态、次数、judge、止盈变化时跑，放在开发服务的 worker 线程里。线程入口先用 esbuild 打成单个 JavaScript 再启动：Node 22 能直接执行 `.ts` worker，但不会把其中的 `.js` 导入解析到 `.ts` 源文件。未收盘的那一次只把正在形成的 K 线放进快照，不重扫、不写日志。每一轮仍记下这根 K 当时的最高和最低。它收盘后的扫描用这份采样判断入场、止损、止盈谁先到。`judgeDoji` 和 `judgeClimax` 只按收盘价行动，也只在这次收盘扫描里跑。未收盘 K 线不进入入场和离场。背景 K 仍交给复盘，用来形成结构。进程重启后，已经收完、没有留下采样的 K 只用最终高低价。
4. 服务用 `GET /api/monitor/stream` 推送 `{ sessions }`，只含仍在跑的快照：会话 K 线、日志和状态。页面只负责画。重新打开页面会接上仍在跑的会话。第一次 `setBars` 适配视口。之后 `setBars(bars, timeframe, { fit: false })` 只换 K 线，不再 `setTimeViewport`，也不重算槽宽。切换会话时换这一路的开始竖线、交易标注和交易表。
5. 图上线段用 `activeStop` / `activeTarget`。`targets` 仍画出；`activeTarget` 不在这些价上时再加一条 `Target`。已结束交易加一个 `Exit` 点。横向仍是 `trade.range`。监控页在画之前把进行中交易的右端延到最后一根已收盘 K 线，不写回文件。
6. 复盘页共用这层绘制，因此也会画出离场点，止损止盈跟着 judge 之后的价。
7. 拉 K 线或写日志失败时保留上一屏和内存中的记录，只改状态文字。扫描失败同样保留上一屏。

## 会话

`POST /api/monitor/session` 还要 `name`、`startingCapital`（大于 0）、`maxRiskPercent` 和 `maxMarginPercent`（都大于 0 且不超过 100）。库里存比例 `百分数 / 100`。页面这两项默认 2。开始新增一路，不停止其它路。返回 `{ id, name, running: true }`。

权益 = 起始资金 + 已平仓现金盈亏。新会话按品种合约开标准手。`trading.json` 的 `contractSize` 是 1 手在价格走 1 时的账户货币盈亏。XAUUSD 是 100。品种代码去掉 `+` 等后缀后对上目录。代码是 `USD` 加三个字母（如 USDJPY）时，每点价值是 `contractSize / 入场价`，保证金是 `手数 × contractSize / 50`。其余品种每点价值就是 `contractSize`，保证金是 `手数 × contractSize × 入场价 / 50`。杠杆固定 50。

手数 = `权益 × 单笔风险比例 / (价格风险 × 每点价值)`，不超过保证金刚好用满权益的手数，也不超过剩余持仓手数，再按 `minLot` 向下取整。小于最小手数则不新开。持仓手数上限 = `权益 × 保证金比例 / 1000`，1 标准手按 1000 保证金计。1000 本金、2% 时同时最多 0.02 手。只统计仍是 `open` 且已有标准手的单，占用 = `positionSize × remainingSize`。未成交和已平仓不占。同一轮里先更新旧单，再按信号时间开新单，后一笔看见已经占用的手数。没有 `maxMarginRatio` 的旧会话不套这个上限。成交时冻结 `positionSize`（每 1 个扫描单位的标准手）和 `quotePerPoint`。现金盈亏 = 单位盈亏 × 手数 × `quotePerPoint`。取整前打满入场止损的亏损等于当时权益乘以单笔风险比例；取整和两个上限会让实际亏损小于等于这一份。judge 加仓的 1 份仍是再加一份同样的手数，加仓可以让合计暂时超过上限，之后的新开仓按加仓后的占用计算。没有合约规格的品种不能开新会话。没有 `quotePerPoint` 的旧单仍是 `positionSize = 权益 × 比例 / 价格风险`，价格每走 1 盈亏这份数量。扫描内部仍是单位仓位 1。权益不大于 0，或价格风险不大于 0，则不新开。

每笔成交写一条 `entry` 事件，平仓写一条 `exit` 事件，都带 `functionId` 和该笔入场时的 judge。已平仓记录不再改写。扫描里消失的信号也不删除。

judge、次数和止盈在点「开始」时记成这一路的初始条件。epoch 起点仍是启动那根 K 的开盘时间；条件不变时，新 K 不另开 epoch。改表单不再写入正在跑的会话，只留给下一次开始。选中会话时，表单填回这一路开始时的品种、周期、资金、单笔风险、持仓保证金、形态、次数、judge 和止盈，不改已经记下的条件。旧会话没有保证金比例时，这一格留空。内存里的条件若被改过，下一轮扫描改回初始条件，新信号仍用开始时的选项。进行中的单继续用它入场时的选项复盘到离场。服务退出仍停止轮询。会话列表留在数据库里，包含已停止的会话。

`GET /api/monitor/sessions` 返回列表和已存汇总。`GET /api/monitor/sessions/:id` 返回明细、汇总、开始时间、`lastBarTime`，以及开始时的资金、单笔风险、持仓保证金、形态和选项。没有保证金比例的旧会话这一项是 `null`。已停止的会话不把 K 线入库；选中时用 `detectFrom` 前 500 根到 `lastBarTime` 再拉一次。拉不到时仍显示交易表和总览，不画新标注。`PATCH /api/monitor/session` 仍接受请求，但不改变进行中会话的初始条件。`DELETE /api/monitor/session?id=`、`POST /api/monitor/session/delete` 都带会话 id。`DELETE /api/monitor/sessions/:id` 删掉这一路：进行中的先停止轮询，再从库里去掉会话、交易和汇总，名称可以再用。会话列表每一行有「删除」。删掉当前选中的会话后，列表里还有别的就改选第一行。

页面仍是一块图、一张表。会话列表浮在图表右侧，可展开和收起，不改变图和表的布局。总览写出名称、东八区开始时间（到分钟）、权益，以及单数、平均胜率、平均盈亏比和总盈亏。K 线在 `detectFrom` 画一条竖线，文字是同一开始时间。

## 日志

身份：`functionId|basis|signalTime|direction`。

进行中的会话在 `testdata/monitor/monitor.db`（gitignore）。`GET/PUT /api/monitor/journal` 仍读写 `testdata/monitor/<symbol>_<timeframe>.json`。会话形状：

```ts
type MonitorSessionFile = {
  id: string;
  name: string;
  startedAt: string;
  symbol: string;
  timeframe: TimeFrame;
  startingCapital: number;
  maxRiskRatio: number;
  maxMarginRatio?: number;
  contract?: { contractSize: number; minLot: number };
  detectFrom: string;
  epochs: { from: string; measureIds: string[]; options: ReviewRunOptions }[];
  trades: { key: string; functionId: string; judges: string[]; options: ReviewRunOptions; positionSize?: number; quotePerPoint?: number; trade: SetupTrade }[];
  events: (
    | { kind: "entry"; time: string; key: string; functionId: string; judges: string[]; positionSize: number }
    | { kind: "exit"; time: string; key: string; functionId: string; judges: string[]; outcome: "win" | "loss"; cashPnl: number }
    | { kind: "judges"; time: string; fromBar: string; judges: string[] }
  )[];
  deleted: string[];
};
```

旧日志形状：

```ts
type MonitorJournalFile = {
  symbol: string;
  timeframe: TimeFrame;
  trades: { key: string; functionId: string; trade: SetupTrade }[];
  deleted: string[];
};
```

- 新信号只收 `signalTime` 不早于当前 epoch 起点、且不早于检测起点的行。选项不变时，这个起点一直是启动那根 K。同一选项被记成多段时，收回到这一段最早的起点。进行中的单只用它自己的 epoch 更新止损、止盈和离场。
- 取消勾选只停止该形态的新信号，不删历史；已经持仓的单仍按入场时的选项管理到离场。
- 删除把 key 写入 `deleted` 并去掉该行。下次扫描不得复活。
- `GET /api/monitor/journal` 没有文件时返回空日志。坏 JSON 返回 500，不覆盖原文件。`PUT` 仍可写回校验后的日志。监控页的删除走 `POST /api/monitor/session/delete`，带会话 id。进行中的会话会记入 `deleted`，下次扫描不得复活。已停止的会话同样改数据库里的明细和汇总。`POST /api/monitor/session` 开始。改表单不再 `PATCH` 进行中的会话。`DELETE /api/monitor/session?id=` 停止这一路。

表在 K 线下方，分成进行中（`open` / `unfilled`）和已完成（`win` / `loss`）。列：形态、basis、方向、judge、手数、入场、当前止损、当前止盈、离场、状态、盈亏、删除。手数是 `positionSize` 乘上 1 和加仓单位；没有标准手时是 `—`。盈亏是该笔现金盈亏，口径与总盈亏相同；未结束是 `—`。表上方写出会话名称、东八区开始时间和权益，以及全部记录的单数、已平仓交易的平均胜率、平均盈亏比（赢单平均 R / 输单平均 R 的绝对值）和总盈亏。汇总在写入时算好存进 `summaries`。没有已平仓交易时后三项比率是 `—`。有 `positionSize` 且有 `quotePerPoint` 时，总盈亏是单位盈亏乘手数再乘每点价值。只有 `positionSize` 的旧单仍是单位盈亏乘这份仓位。否则赢单用计划盈利，输单用 `-risk`。

## 离场价

`SetupTrade.exit` 只在 `win` / `loss` 上出现。有把剩余仓位打平的 `sizeMarks` 离场时，用那一笔的时间和价格。否则用 `exitTime`，胜为当时的 `activeTarget`，负为当时的 `activeStop`。`open` 与 `unfilled` 没有 `exit`。
