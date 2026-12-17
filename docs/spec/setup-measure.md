# setup-measure

Status: **implemented**. Task: [util-setup-measure](../tasks/util-setup-measure.md). Shared contract for entry measurement. Measure functions return `SetupReport`, not `AnalysisResult`.

## 职能

入场测量的共享类型与三个纯函数：计划盈亏比、成交后先碰到目标还是止损、按形态标签汇总胜率。不调用 `classify*`，不计算测量目标。

## 方向

复用 `SetupDirection`：`up` / `down`。止损在入场之下为 `up`，在入场之上为 `down`。

## 类型

```ts
type SetupOutcome = "win" | "loss" | "open" | "unfilled";

type SetupTrade = {
  basis: string;
  direction: SetupDirection;
  signalTime: TimeString;
  signalPrice: number;
  entry: number;
  stop: number;
  target: number;
  risk: number;
  reward: number;
  rewardRisk: number | null;
  /** Max favorable / risk from fill until stop or target (or end of bars). Null if unfilled or risk <= 0. */
  maxRewardRisk: number | null;
  outcome: SetupOutcome;
  /** Owning pattern span; chart draws Entry/Stop/Target only over this range. */
  range: { start: TimeString; end?: TimeString };
  /** Flattening exit on `win` / `loss`. Omitted for `open` and `unfilled`. */
  exit?: { time: TimeString; price: number };
  context?: Record<string, unknown>;
};

type SetupStats = {
  count: number;
  filled: number;
  wins: number;
  losses: number;
  open: number;
  unfilled: number;
  winRate: number | null;
  avgRewardRisk: number | null;
};

type InvalidSignal = {
  basis: string;
  direction: SetupDirection;
  signalTime: TimeString;
  signalPrice: number;
  entry: number;
  stop: number;
  target: number;
  range: { start: TimeString; end?: TimeString };
};

type SetupReport = {
  functionId: string;
  trades: SetupTrade[];
  invalid: InvalidSignal[];
  stats: SetupStats;
  byBasis: Record<string, SetupStats>;
};
```

`count = trades.length`。`filled = wins + losses + open`。四类结果互斥。`winRate = wins / (wins + losses)`，分母为 0 时为 `null`。`avgRewardRisk` 只平均已分出胜负且 `rewardRisk` 为有限数的计划值。`unfilled` 与 `open` 不进入胜率分母。

看多要求 `stop < entry < target`，看空要求 `stop > entry > target`（`setupInOrder`）。不成立的候选只进入 `invalid`，不调用 `resolveOutcome`，不进入 `stats` / `byBasis`。`measureReport` 做这次分流。

## 导出

```ts
function rewardRisk(
  entry: number,
  stop: number,
  target: number,
): { risk: number; reward: number; rewardRisk: number | null };

function resolveOutcome(
  bars: Bar[],
  prices: {
    direction: SetupDirection;
    entry: number;
    stop: number;
    target: number;
    entryTime: TimeString;
  },
): SetupOutcome;

function resolveTradeResult(
  bars: Bar[],
  prices: {
    direction: SetupDirection;
    entry: number;
    stop: number;
    target: number;
    entryTime: TimeString;
  },
): { outcome: SetupOutcome; maxFavorable: number };

function summarizeTrades(trades: SetupTrade[]): {
  stats: SetupStats;
  byBasis: Record<string, SetupStats>;
};

function tradeRangeFrom(range: {
  start: TimeString;
  end?: TimeString;
}): { start: TimeString; end?: TimeString };
```

| 函数 | 规则 |
|------|------|
| `rewardRisk` | `risk = abs(entry - stop)`，`reward = abs(target - entry)`。`risk <= 0` 时 `rewardRisk` 为 `null`，否则为 `reward / risk`。价格非有限抛 `TypeError` |
| `resolveOutcome` | 见下。`entryTime` 必须等于某根 K 的开盘 `TimeString`，对不上抛错，不猜测索引。止损相对入场与方向不符（`up` 止损应在入场之下，`down` 在之上）抛 `TypeError`。非有限价格或非法方向抛 `TypeError`。非数组 `bars` 抛 `TypeError` |
| `scanTrade` | 与下面同一次扫描。窗口结束前还没碰到入场或止损时为 `pending`。更早的采样碰到止损为 `unfilled` |
| `resolveTradeResult` | 调用 `scanTrade`。`pending` 对外仍是 `unfilled`。额外返回成交后到结案（或数据结束）的最大有利位移 `maxFavorable`。`unfilled` 时为 `0`。`settleSetup` 用 `maxFavorable / risk` 写入 `maxRewardRisk` |
| `scoreTradeStats` | 胜率、盈利单平均盈亏比、实现 R 的期望。`open` 与 `unfilled` 不进这三项。不改 `summarizeTrades` 的 `avgRewardRisk` |
| `summarizeTrades` | 整体 `stats` 与按 `basis` 分组的 `byBasis`。各组胜率互不影响 |
| `tradeRangeFrom` | 把形态 `range` 拷到 `SetupTrade.range`；无 `end` 时只带 `start` |

## 成交与结果

扫描从 `entryTime` 那根开始。这根是入场 K。

- `up`：`high >= entry` 成交；`low <= stop` 碰到止损；`high >= target` 碰到目标
- `down`：`low <= entry` 成交；`high >= stop` 碰到止损；`low <= target` 碰到目标
- 同一根里的先后用这份 K 的采样。采样按时间排，`high` / `low` 是到该次为止的极值。监测大约每 5 秒记一次正在形成的 K。某个价第一次出现在哪一次采样，就是它的到达时间
- 更早的采样碰到止损、还没碰到入场：`unfilled`。先碰到入场，之后的采样碰到止损：`loss`。先碰到止盈：`win`
- 同一次采样里才一起新出现的价，分不出先后：入场和止损记成先成交再止损（`loss`）。止损和止盈记成止损（`loss`）
- 没有采样的已收盘 K，整根高低价算一次采样
- 尚未成交时数据结束仍未碰到入场：`unfilled`
- 成交后到数据结束都没碰到：`open`
- 成交后在同一窗口内：`up` 取 `max(high) - entry`，`down` 取 `entry - min(low)`，再除以 `risk` 得 `maxRewardRisk`（止损前最大盈亏比）

## 成交后管理

类型在 `setupMeasure`。组装函数是 `assembleTradeManager`，位于 `src/strategy/tradeManage.ts`。没有 `manager` 时，`revisions`、`sizeMarks`、`workingOrders` 为 `[]`，`activeStop` / `activeTarget` 等于计划价，`remainingSize` 在 `open` 时为 `1`，其余结果为 `0`，胜负仍按计划止损和目标。因此没挂管理器的形态胜率不变。

挂了 `manager` 时，成交之后、仓位归零之前，每一根已收盘 K 都调用一次。未成交的 K 和已经平掉之后的 K 不调用。一根 K 先处理上一根留下的挂单，再按采样先后用当时的全仓 `stop` / `target` 判断离场。同一次采样里止损和止盈一起出现时，止损在前。这一步把剩余仓位打平的当根不再调用 `manager`。仍有仓位时才把截至当根的 K 交给 `TradeManager`。`adjust` 从下一根生效，止损只沿更紧方向更新。`exit` 与 `add` 的价格等于当根收盘则立即成交，否则从下一根起挂单，下一根的高低价包住该价才成交。加仓改持仓均价和仓位。

仓位第一次归零时按总盈亏判定。多单是离场金额减持仓成本，空单相反，加仓计入成本。大于 0 为 `win`，等于 0 或小于 0 为 `loss`。止损或目标打掉余仓，以及管理动作把仓位减到 0，都走这一条。`rewardRisk` 仍是最初 Entry、Stop、目标的计划盈亏比。

```ts
type TradeJudge = (state: TradeManageBar) => readonly TradeOpinion[];

function assembleTradeManager(judges: readonly TradeJudge[]): TradeManager;
```

一次收盘收集每个 judge 的意见，不把上一份动作列表传回去。judge 只能阅读 `barsThroughClose`，不能看到更晚的 K。组装函数再用周期快照、反转四步和 `resolveTradeConflict` 收成动作。规则见 [resolve-trade-conflict.md](resolve-trade-conflict.md)。最终仍至多一笔 `adjust`，`exit.fraction` 之和不超过 `1`，否则抛 `TypeError`。

各 `measure*` 收到 `options.judges` 时，用 `attachTradeJudges` 把组装结果写到 candidate 的 `manager`。`settleSetup` 把这个 `manager` 传给 `scanTrade`。`measureSecondEntry` 在省略 `judges` 时使用 `secondEntryJudges`，见 [measure-second-entry.md](measure-second-entry.md)。评分回放的二次入场候选也挂同一组。

## 不做

- 不返回 `AnalysisResult`
- 不调用 `classify*`，不投影测量目标
- 不统计信号 K、微型双顶双底

Review 页的 measure 树根勾选与 Entry/Stop/Target 叠加由 chart 层负责，不在本工具模块内。
