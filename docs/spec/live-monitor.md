# live-monitor

Status: **implemented**. Tasks: `spec-live-monitor`, `trade-exit-field`, `chart-active-levels`, `monitor-journal`, `api-monitor-journal`, `ui-live-monitor`, `monitor-session-account`, `monitor-detect-from`, `monitor-judge-epoch`, `monitor-epoch-start`, `monitor-session-delete`, `monitor-entry-fill`, `monitor-symbol-lots`, `monitor-session-initial`, `monitor-margin-cap`, `monitor-trade-lots-pnl`, `spec-mt5-live-monitor`, `mt5-trade-api`, `fetch-mt5-account`, `monitor-capital-from-account`, `monitor-live-gate`, `monitor-live-pending`, `monitor-live-sync`, `monitor-live-judges`, `monitor-live-flatten`, `ui-mt5-account`, `monitor-confirm-realtime-entry`, `monitor-touch-entry`, `monitor-reload-stop`, `monitor-idle-running`, `monitor-hl-one-pullback`, `switch-startrader-demo`, `chart-hide-unfilled`, `mt5-trade-clock`, `monitor-live-deal-refresh`, `monitor-live-keep-positions`, `monitor-live-resume`, `monitor-filled-table`, `monitor-live-backfill`.

页面：[`web/monitor.html`](../../web/monitor.html)。拉取和分析在开发服务进程里。可以同时跑多路命名会话。页面隐藏或关闭后，进行中的会话仍继续，直到点「停止」、开发服务退出，或开发服务热重载监控模块。退出或热重载后，先停掉上一轮轮询，再把这些会话标成已停止，下次不自动恢复。已停止的真实会话可以点「继续」，同一路再跑起来。已停止的会话不能被旧轮询写回进行中。数据库写着进行中、当前进程却没有这一路时，列表和明细显示已停止；对这一路点停止，也标成已停止。

纸面会话不下单。信号 K 收盘且已经能算出计划入场价时待命，不等后续 K 线确认。价格到达计划入场价即按该价进场，不等这根 K 收盘。识别时价格已经越过计划入场价，不再追。Second entry 按 H/L 计数：连续未突破前一根趋势侧极值的 K 是同一段回调，同一段只保留一笔待命单。下一根仍未突破时，把这笔单改到新的信号 K 和入场价。窄通道里每根都突破前一根趋势侧极值时，序号不加，也不挂单。勾选「真实下单」的会话把挂单、改仓和平仓发到本机 MT5 终端当前登录的模拟账号。待命时挂停损单，到价由 MT5 成交。密码不进本仓库。终端须用主密码登录；只读密码不能下单。

## 纸面与真实进场

两边共用同一套信号：只在信号 K 收盘且计划入场价可算时待命；价格到达计划价才进场；识别时价格已越过入场价则放弃。同一段 H/L 回调只保留一笔待命；回调延续则改信号 K 和入场价。手数按权益 × 单笔风险 / 止损距离，再受持仓保证金上限约束。

纸面不下单。轮询看到形成中 K 线触及计划价，按该价记账。挂单过期后仍留在会话 `trades` 里，供触及成交和对账，不进交易表和汇总。

真实会话在信号 K 收盘后向 MT5 模拟账号挂 `buy_stop` / `sell_stop`，并带上 SL/TP。成交、离场、盈亏以 MT5 持仓和成交为准。入场 K 收盘仍未成交且回调结束则撤单。同时只允许一路真实会话。下单前若 MT5 已有同 `comment` 的挂单或持仓，不再发新单。撤单时撤掉该 `comment` 下全部挂单。回调改挂时把旧 `comment` 留在这一行上，旧单后来成交仍能对上日志。同一 `comment` 成交多笔时按 MT5 持仓各记一笔，key 为 `原key|#position_id`。本会话 magic 的成交若对不上现有行，按 `comment` 还原 trade key 并补行；已平仓写入 `win` / `loss` 和 `brokerPnl`。读取真实会话明细时做同样回填，已停止的会话也能补历史。

## 行为

1. 只监控一个品种、一个周期。形态是评分目录里的 6 个 `measure*`。勾选 Second entry 后可以选次数 1、2、3（默认 2，即 H2/L2）、止盈 `TP1` / `TP2` / `TP3`（默认 `TP1`），并勾选 judge，目录与评分页相同。次数只传给 Second entry 的分类和测量。止盈只作为该函数的胜率目标。空名单成交后不再改止损或仓位。省略 `judges` 时，复盘页的 Second entry 仍用默认 9 个。勾选 Failed breakout 后同样可选 `TP1` / `TP2` / `TP3`，默认 `TP1`。其它 measure 不挂 judge，也没有止盈档。省略止盈时这两个函数仍用 `TP1`。
2. 开始时要有名称（去空白后 1–32 字，库里已有会话含已停止的不能重名），并生成 session id。会话、交易明细和交易汇总写入 `testdata/monitor/monitor.db`（`node:sqlite`）。记下开始时间、品种、周期、起始资金、单笔最大风险比例、持仓保证金比例、是否真实下单、检测起点。起始资金取当时 MT5 账户 `balance`，页面不再手填。MT5 不可用，或 `balance` 不大于 0，不能开新会话。检测起点是包含「现在」的那根 K 的开盘时间。先取它之前的 500 根作背景，之后大约每 5 秒拉最新 500 根（`refresh`）并只追加：新时间补上，同一时间用新的 OHLC，左端不裁。`signalTime` 早于检测起点的信号不入账。每一路各自做这件事。不再写 `sessions/<id>.json`。
3. 整次 `runReview` 只在已收盘序列变化，或形态、次数、judge、止盈变化时跑，放在开发服务的 worker 线程里。线程入口先用 esbuild 打成单个 JavaScript 再启动：Node 22 能直接执行 `.ts` worker，但不会把其中的 `.js` 导入解析到 `.ts` 源文件。未收盘的那一次只把正在形成的 K 线放进快照，不重扫、不写日志。每一轮仍记下这根 K 当时的最高和最低。它收盘后的扫描用这份采样判断入场、止损、止盈谁先到。`judgeDoji` 和 `judgeClimax` 只按收盘价行动，也只在这次收盘扫描里跑。未收盘 K 线不进入入场和离场。背景 K 仍交给复盘，用来形成结构。进程重启后，已经收完、没有留下采样的 K 只用最终高低价。真实下单会话的成交、部分平和离场以 MT5 持仓与成交回报为准，扫描不再做纸面成交。成交查询的 `from` / `to` 与仓库其它接口一样是 UTC Unix 秒。若 MT5 成交时间仍是经纪商墙钟，客户端按 tick 相对 UTC 的整小时偏移加宽查询上界，并把成交时间减回 UTC。页面展示仍用北京时间。持仓消失但还没有对应平仓成交时，这笔单保持持仓。已停止的真实会话在读取明细时再对一次 MT5 回报。
4. 服务用 `GET /api/monitor/stream` 推送 `{ sessions }`，只含仍在跑的快照：会话 K 线、日志和状态。页面只负责画。重新打开页面会接上仍在跑的会话。第一次 `setBars` 适配视口。之后 `setBars(bars, timeframe, { fit: false })` 只换 K 线，不再 `setTimeViewport`，也不重算槽宽。切换会话时换这一路的开始竖线、交易标注和交易表。
5. 图上线段用 `activeStop` / `activeTarget`。`targets` 仍画出；`activeTarget` 不在这些价上时再加一条 `Target`。已结束交易加一个 `Exit` 点。横向仍是 `trade.range`。监控页只画已成交的单（`open` / `win` / `loss`）；`unfilled` 挂单不画入场、止损、止盈，成交后才出现。监控页在画之前把进行中交易的右端延到最后一根已收盘 K 线，不写回文件。
6. 复盘页共用这层绘制，因此也会画出离场点，止损止盈跟着 judge 之后的价。
7. 拉 K 线或写日志失败时保留上一屏和内存中的记录，只改状态文字。扫描失败同样保留上一屏。真实下单失败同样保留上一屏，只改状态文字。

## 账户

`GET /api/monitor/account` 向 MT5 `GET /account` 取当前终端账户，返回 `login`、`name`、`server`、`balance`、`equity`、`leverage`、`currency`、`tradeMode`。页面展示这些字段。真实下单只接受模拟账户，且 login、server 与约定模拟账号一致。约定账号是 `1610136011`，服务器是 MT5 返回的 `STARTRADERFinancial-Demo`。可用 `MT5_DEMO_LOGIN`、`MT5_DEMO_SERVER` 覆盖。密码不进本仓库。对不上、不是模拟盘、或 `trade_allowed` 为假，拒绝开真实会话。

同时只允许一路真实下单会话。再开一路真实会话返回冲突。纸面会话仍可并行。

## 会话

`POST /api/monitor/session` 还要 `name`、`maxRiskPercent` 和 `maxMarginPercent`（都大于 0 且不超过 100），以及可选的 `live`（布尔，默认 false）。不再接受页面传来的起始资金；服务端写入当时账户 `balance`。库里存比例 `百分数 / 100`。页面风险和保证金默认 2。开始新增一路，不停止其它路。返回 `{ id, name, running: true }`。

纸面权益 = 起始资金 + 已平仓现金盈亏。真实会话的展示权益跟账户 `equity`；开仓手数用当时账户权益。新会话按品种合约开标准手。`trading.json` 的 `contractSize` 是 1 手在价格走 1 时的账户货币盈亏。XAUUSD 是 100。品种代码去掉 `+` 等后缀后对上目录。代码是 `USD` 加三个字母（如 USDJPY）时，每点价值是 `contractSize / 入场价`。其余品种每点价值就是 `contractSize`。纸面杠杆固定 50。真实会话用账户 `leverage`。最小手和步长：纸面用目录 `minLot`，真实会话用 MT5 `volume_min` / `volume_step`。

手数 = `权益 × 单笔风险比例 / (价格风险 × 每点价值)`，不超过保证金刚好用满权益的手数，也不超过剩余持仓手数，再按最小手数向下取整。小于最小手数则不新开。持仓手数上限 = `权益 × 保证金比例 / 1000`，1 标准手按 1000 保证金计。1000 本金、2% 时同时最多 0.02 手。只统计仍是 `open` 且已有标准手的单，占用 = `positionSize × remainingSize`。未成交和已平仓不占。同一轮里先更新旧单，再按信号时间开新单，后一笔看见已经占用的手数。没有 `maxMarginRatio` 的旧会话不套这个上限。成交时冻结 `positionSize`（每 1 个扫描单位的标准手）和 `quotePerPoint`。现金盈亏：纸面是单位盈亏 × 手数 × `quotePerPoint`；真实会话用 MT5 平仓盈亏。取整前打满入场止损的亏损等于当时权益乘以单笔风险比例；取整和两个上限会让实际亏损小于等于这一份。judge 加仓的 1 份仍是再加一份同样的手数，加仓可以让合计暂时超过上限，之后的新开仓按加仓后的占用计算。没有合约规格的品种不能开新会话。没有 `quotePerPoint` 的旧单仍是 `positionSize = 权益 × 比例 / 价格风险`，价格每走 1 盈亏这份数量。扫描内部仍是单位仓位 1。权益不大于 0，或价格风险不大于 0，则不新开。

真实会话在信号 K 收盘后挂突破单：多为 `buy stop`，空为 `sell stop`，价为信号 Entry，并带初始 SL/TP。`magic` 标识本应用，`comment` 带会话 id 与 trade key。下单前若该 `comment` 已有挂单或持仓，不再发新单。入场 K 收盘仍未成交、且同一段回调还在继续时，撤掉该 `comment` 下全部旧挂单，按新的信号 K 和入场价再挂同一笔，并把旧 `comment` 留在这一行供成交对账。回调已经结束仍未成交，才撤单并记 `unfilled`。对冲账户允许同一品种多笔持仓。同一 `comment` 的多笔成交各记一行。

成交后仍按收盘跑 judge。改止损/止盈、加仓、减仓和提前离场发到 MT5。加仓价等于当根收盘则市价加仓，否则挂单。

每笔成交写一条 `entry` 事件，平仓写一条 `exit` 事件，都带 `functionId` 和该笔入场时的 judge。已平仓且已有离场价的记录不再改写。真实会话里已经记成平仓、但没有离场价的单，在后续拉到成交后回填止盈或止损、离场价和 MT5 盈亏。扫描里消失的信号也不删除。

judge、次数和止盈在点「开始」时记成这一路的初始条件。epoch 起点仍是启动那根 K 的开盘时间；条件不变时，新 K 不另开 epoch。改表单不再写入正在跑的会话，只留给下一次开始。选中会话时，表单填回这一路开始时的品种、周期、资金、单笔风险、持仓保证金、是否真实下单、形态、次数、judge 和止盈，不改已经记下的条件。旧会话没有保证金比例时，这一格留空。内存里的条件若被改过，下一轮扫描改回初始条件，新信号仍用开始时的选项。进行中的单继续用它入场时的选项复盘到离场。服务退出仍停止轮询。真实会话在停止、删除、开发服务退出或热重载时，撤销该 magic 的未成交挂单，不平掉已持仓，也不改这些持仓的止盈止损。开发服务启动时同样只撤挂单，留下残留持仓。已停止的真实会话点「继续」后，先按 MT5 持仓和成交更新这一路的状态，再恢复轮询。新开的真实会话接管本应用 magic 的残留持仓，记成持仓中的单。会话列表留在数据库里，包含已停止的会话。

`GET /api/monitor/sessions` 返回列表和已存汇总。进行中只表示当前进程仍在轮询这一路。`GET /api/monitor/sessions/:id` 返回明细、汇总、开始时间、`lastBarTime`，以及开始时的资金、单笔风险、持仓保证金、是否真实下单、形态和选项。没有保证金比例的旧会话这一项是 `null`。已停止的会话不把 K 线入库；选中时用 `detectFrom` 前 500 根到 `lastBarTime` 再拉一次。拉不到时仍显示交易表和总览，不画新标注。`PATCH /api/monitor/session` 仍接受请求，但不改变进行中会话的初始条件。`DELETE /api/monitor/session?id=`、`POST /api/monitor/session/delete` 都带会话 id。`POST /api/monitor/session/resume` 带会话 id，继续一路已停止的真实会话。`DELETE /api/monitor/sessions/:id` 删掉这一路：进行中的先停止轮询并撤销挂单，持仓留下，再从库里去掉会话、交易和汇总，名称可以再用。会话列表每一行有「删除」。删掉当前选中的会话后，列表里还有别的就改选第一行。

页面仍是一块图、一张表。会话列表浮在图表右侧，可展开和收起，不改变图和表的布局。总览写出名称、东八区开始时间（到分钟）、权益，以及单数、平均胜率、平均盈亏比和总盈亏。真实会话的权益是账户权益。K 线在 `detectFrom` 画一条竖线，文字是同一开始时间。页头展示 MT5 账号、服务器、balance、equity。风险% 和持仓保证金% 仍可改。起始资金改为只读账户余额。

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
  live?: boolean;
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

- 新信号只收 `signalTime` 不早于当前 epoch 起点、且不早于检测起点的行。选项不变时，这个起点一直是启动那根 K。同一选项被记成多段时，收回到这一段最早的起点。进行中的单只用它自己的 epoch 更新止损、止盈和离场。真实会话在信号 K 收盘后即可挂停损单，价格到达计划入场价即成交，不必等突破 K 收盘，也不等后续 K 线确认。同一段 H/L 回调只保留一笔挂单；回调延续时改信号 K 和入场价，不另开一笔。已经在跑、还没有 `seenSignals` 的会话，下一轮只记下当时已经看见的信号，不补开。
- 取消勾选只停止该形态的新信号，不删历史；已经持仓的单仍按入场时的选项管理到离场。
- 删除把 key 写入 `deleted` 并去掉该行。下次扫描不得复活。真实会话删除一笔时，同时撤销该笔挂单并平掉该笔持仓。
- `GET /api/monitor/journal` 没有文件时返回空日志。坏 JSON 返回 500，不覆盖原文件。`PUT` 仍可写回校验后的日志。监控页的删除走 `POST /api/monitor/session/delete`，带会话 id。进行中的会话会记入 `deleted`，下次扫描不得复活。已停止的会话同样改数据库里的明细和汇总。`POST /api/monitor/session` 开始。改表单不再 `PATCH` 进行中的会话。`DELETE /api/monitor/session?id=` 停止这一路。

表在 K 线下方，分成进行中（仅 `open` 持仓）和已完成（`win` / `loss`）。`unfilled` 挂单只留在会话日志里，不进表。列：形态、basis、方向、judge、手数、入场、当前止损、当前止盈、离场、状态、盈亏、删除。手数是 `positionSize` 乘上 1 和加仓单位；没有标准手时是 `—`。盈亏是该笔现金盈亏，口径与总盈亏相同；未结束是 `—`。表上方写出会话名称、东八区开始时间和权益，以及已进场单数（持仓 + 已平仓）、已平仓交易的平均胜率、平均盈亏比（赢单平均 R / 输单平均 R 的绝对值）和总盈亏。纸面和真实会话同一口径。汇总在写入时算好存进 `summaries`。没有已平仓交易时后三项比率是 `—`。有 `positionSize` 且有 `quotePerPoint` 时，总盈亏是单位盈亏乘手数再乘每点价值。只有 `positionSize` 的旧单仍是单位盈亏乘这份仓位。否则赢单用计划盈利，输单用 `-risk`。真实会话已平仓盈亏优先用 MT5 回报。

## 离场价

`SetupTrade.exit` 只在 `win` / `loss` 上出现。有把剩余仓位打平的 `sizeMarks` 离场时，用那一笔的时间和价格。否则用 `exitTime`，胜为当时的 `activeTarget`，负为当时的 `activeStop`。`open` 与 `unfilled` 没有 `exit`。真实会话的离场价和时间用 MT5 成交回报；成交时间先回到 UTC，页面再显示北京时间。
