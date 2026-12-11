# live-monitor

Status: **implemented**. Tasks: `spec-live-monitor`, `trade-exit-field`, `chart-active-levels`, `monitor-journal`, `api-monitor-journal`, `ui-live-monitor`.

页面：[`web/monitor.html`](../../web/monitor.html)。纸面监控，不下单。页面关闭后轮询停止。

## 行为

1. 只监控一个品种、一个周期。形态是评分目录里的 6 个 `measure*`。勾选 Second entry 后可以选次数 1、2、3（默认 2，即 H2/L2）、止盈 `TP1` / `TP2` / `TP3`（默认 `TP1`），并勾选 judge，目录与评分页相同。次数只传给 Second entry 的分类和测量。止盈只作为该函数的胜率目标。空名单成交后不再改止损或仓位。省略 `judges` 时，复盘页的 Second entry 仍用默认 9 个。勾选 Failed breakout 后同样可选 `TP1` / `TP2` / `TP3`，默认 `TP1`。其它 measure 不挂 judge，也没有止盈档。省略止盈时这两个函数仍用 `TP1`。
2. 每 5 秒 `GET /api/bars?count=500&refresh=1`。会话内的 K 线只追加：新时间补上，同一时间用新的 OHLC，左端不裁。扫描和绘图都用这份序列。开始时若日志里有早于这 500 根的交易，再请求 `from` 到最早的 `range.start`（空则用 `signalTime`），直到现在。
3. 整次 `runReview` 只在已收盘序列变化，或形态、次数、judge、止盈变化时跑，放在 Vite module worker（`web/monitorScan.worker.ts`）里。过期会话的结果丢弃。未收盘的那 5 秒只 `setBars` 更新正在形成的 K 线，不重扫、不重建表、不 `PUT`。`judgeDoji` 和 `judgeClimax` 只按收盘价行动，也只在这次收盘扫描里跑。未收盘 K 线不进入入场和离场。日志只在扫描结果变化时写回。
4. 第一次 `setBars` 适配视口。之后 `setBars(bars, timeframe, { fit: false })` 只换 K 线，不再 `setTimeViewport`，也不重算槽宽。
5. 图上线段用 `activeStop` / `activeTarget`。`targets` 仍画出；`activeTarget` 不在这些价上时再加一条 `Target`。已结束交易加一个 `Exit` 点。横向仍是 `trade.range`。监控页在画之前把进行中交易的右端延到最后一根已收盘 K 线，不写回文件。
6. 复盘页共用这层绘制，因此也会画出离场点，止损止盈跟着 judge 之后的价。
7. 拉 K 线或写日志失败时保留上一屏和内存中的记录，只改状态文字。扫描失败同样保留上一屏。

## 日志

身份：`functionId|basis|signalTime|direction`。

文件：`testdata/monitor/<symbol>_<timeframe>.json`（gitignore）。形状：

```ts
type MonitorJournalFile = {
  symbol: string;
  timeframe: TimeFrame;
  trades: { key: string; functionId: string; trade: SetupTrade }[];
  deleted: string[];
};
```

- 勾选中的函数、且 `signalTime` 不早于本会话第一根已收盘 K 线的交易，以本次扫描为准。扫描里没有的行删掉，不写入 `deleted`。未成交信号消失也走这条。窗口左端在这次会话里固定，不随最新 500 根左移。
- `signalTime` 已经早于该会话窗口的记录保留，不再改写。
- 取消勾选只停止更新，不删历史。
- 删除把 key 写入 `deleted` 并去掉该行。下次扫描不得复活。
- `GET /api/monitor/journal` 没有文件时返回空日志。坏 JSON 返回 500，不覆盖原文件。`PUT` 用查询串里的品种和周期写回校验后的日志。

表在 K 线下方，分成进行中（`open` / `unfilled`）和已完成（`win` / `loss`）。列：形态、basis、方向、入场、当前止损、当前止盈、离场、状态、删除。表上方汇总全部记录的单数，以及已平仓交易的平均胜率、平均盈亏比（赢单平均 R / 输单平均 R 的绝对值）和总盈亏。没有已平仓交易时后三项是 `—`。总盈亏用离场成交价；没有成交明细时，赢单用计划盈利，输单用 `-risk`。

## 离场价

`SetupTrade.exit` 只在 `win` / `loss` 上出现。有把剩余仓位打平的 `sizeMarks` 离场时，用那一笔的时间和价格。否则用 `exitTime`，胜为当时的 `activeTarget`，负为当时的 `activeStop`。`open` 与 `unfilled` 没有 `exit`。
