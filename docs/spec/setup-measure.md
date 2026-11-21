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
| `scanTrade` | 与下面同一次扫描。窗口结束前还没碰到入场或止损时为 `pending`。先碰到止损为 `unfilled` |
| `resolveTradeResult` | 调用 `scanTrade`。`pending` 对外仍是 `unfilled`。额外返回成交后到结案（或数据结束）的最大有利位移 `maxFavorable`。`unfilled` 时为 `0`。`settleSetup` 用 `maxFavorable / risk` 写入 `maxRewardRisk` |
| `scoreTradeStats` | 胜率、盈利单平均盈亏比、实现 R 的期望。`open` 与 `unfilled` 不进这三项。不改 `summarizeTrades` 的 `avgRewardRisk` |
| `summarizeTrades` | 整体 `stats` 与按 `basis` 分组的 `byBasis`。各组胜率互不影响 |
| `tradeRangeFrom` | 把形态 `range` 拷到 `SetupTrade.range`；无 `end` 时只带 `start` |

## 成交与结果

扫描从 `entryTime` 那根的**下一根**开始。

- `up`：`high >= entry` 成交；`low <= stop` 碰到止损；`high >= target` 碰到目标
- `down`：`low <= entry` 成交；`high >= stop` 碰到止损；`low <= target` 碰到目标
- 尚未成交时只碰到止损，或数据结束仍未碰到入场：`unfilled`
- 首次碰到入场的那根算成交。该根或之后先碰到目标为 `win`，先碰到止损为 `loss`
- 同一根同时覆盖止损和目标，记 `loss`。成交当根同时覆盖入场和止损，也记 `loss`
- 成交后到数据结束都没碰到：`open`
- 成交后在同一窗口内：`up` 取 `max(high) - entry`，`down` 取 `entry - min(low)`，再除以 `risk` 得 `maxRewardRisk`（止损前最大盈亏比）

## 成交后管理

类型在 `setupMeasure`。组装函数是 `assembleTradeManager`，位于 `src/strategy/tradeManage.ts`。`scanTrade` 不调用 `manager`。缺省时 `revisions`、`sizeMarks`、`workingOrders` 为 `[]`，`activeStop` / `activeTarget` 等于计划价，`remainingSize` 在 `open` 时为 `1`，其余结果为 `0`。因此现有胜率不变。

一根 K 先按当时的全仓 `stop` / `target` 判断离场。没有平掉剩余仓位时，才把这根已收盘的 K 交给 `TradeManager`。最终数组至多一笔 `adjust`，另可有多笔 `exit` 和 `add`。`adjust` 最先执行，只改整仓价位，从下一根生效。`exit` 与 `add` 无先后，可操作部分仓位，各自带 `price`。`price` 等于该 K 的 `close` 时立即成交，否则从下一根起挂单。

```ts
type TradeJudge = (state: TradeManageBar) => readonly TradeOpinion[];

function assembleTradeManager(judges: readonly TradeJudge[]): TradeManager;
```

一次收盘收集每个 judge 的意见，不把上一份动作列表传回去。judge 只能阅读 `barsThroughClose`，不能看到更晚的 K。组装函数再用周期快照、反转四步和 `resolveTradeConflict` 收成动作。规则见 [resolve-trade-conflict.md](resolve-trade-conflict.md)。最终仍至多一笔 `adjust`，`exit.fraction` 之和不超过 `1`，否则抛 `TypeError`。

各 `measure*` 收到 `options.judges` 时，用 `attachTradeJudges` 把组装结果写到 candidate 的 `manager`。不改 `scanTrade`。

## 不做

- 不返回 `AnalysisResult`
- 不调用 `classify*`，不投影测量目标
- 不统计信号 K、微型双顶双底

Review 页的 measure 树根勾选与 Entry/Stop/Target 叠加由 chart 层负责，不在本工具模块内。
