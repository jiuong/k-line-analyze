# selectEntrySetups

Status: **implemented**. Tasks: `spec-select-entry-setups`, `impl-higher-context`, `impl-select-entry-setups`.

理论基础：[entry-setups.md — 多周期选择](../theory/entry-setups.md#多周期选择)。

## 职能

用高周期 K 判断趋势还是震荡，并取出该段极值。再按可替换的规则表，决定低周期跑哪些已有入场形态、只留哪个方向。

入场、止损、止盈仍是该形态 classify 已写出的 `Entry` / `Stop` / `Target`（或 `TP*`）。本函数不改这些价格，也不调用 `measure*`。

返回 `EntryPlan`，不是 `AnalysisResult`：输入是两套 K，职责是选择。

## 输入

```ts
function readHigherContext(
  higherBars: Bar[],
  entryBars: Bar[],
  options?: {
    nearRatio?: number;
    preferRangeOverTrend?: boolean;
    ignoreMinorTrend?: boolean;
    swingSpan?: number;
  },
): HigherContext;

function selectEntrySetups(
  higherBars: Bar[],
  entryBars: Bar[],
  config?: Partial<EntryStrategyConfig>,
): EntryPlan;
```

两套 `Bar[]` 都由调用方按时间升序传入。函数不拉行情，也不把低周期重采样成高周期。

`higherTimeframe` / `entryTimeframe` 只写入摘要，不参与裁剪或分类。

| 字段 | 默认 | 含义 |
|------|------|------|
| `higherTimeframe` | `H1` | 摘要用的高周期名 |
| `entryTimeframe` | `M5` | 摘要用的低周期名 |
| `nearRatio` | `0.25` | 靠近极值的跨度比例，`(0, 1]` |
| `preferRangeOverTrend` | `true` | 最后一根高周期同时落在区间和趋势里时，用区间 |
| `ignoreMinorTrend` | `true` | `minor_*` 不作为主趋势 |
| `swingSpan` | 省略 | 传给接受该参数的分类器；省略则用各函数自己的默认 |
| `rules` | 见下表 | 整表替换。命中第一条即停 |

决策时刻是 `entryBars` 最后一根。高周期只保留 `time <=` 该时刻的 K。

## 高周期上下文

1. 空数组或非数组抛 `TypeError`。决策 K 的 `time` / `close` 不是有限数，同样抛 `TypeError`。
2. 裁完后没有高周期 K：`regime = unclear`，`extremes = null`，`location = middle`。不调用分类器。
3. 对其余高周期 K 调用 `classifySwingTrend`（`attachEntryMarks: false`）和 `classifyTradingRange`。
4. 活跃段看裁剪后最后一根高周期 K 的开盘时间 `t`。先取 `range.start <= t` 且 `t <= range.end` 的段（没有 `end` 时 `end = start`）。一段都没有时，用已经开始、且 `range.end` 最晚的那段。摆动极值要靠右侧 K 确认，所以最后一根常常落在 `range.end` 之后，这时仍沿用最近一段，直到更晚的一段开始。`unclear` 不参与。
5. 区间标签：`broad_trading_range`、`tight_trading_range`、`barbwire`、`breakout_mode`，以及摆动趋势上的 `trading_range`。同时有 Brooks 区间和摆动 `trading_range` 时，用 Brooks 区间。多个候选取高低价跨度更大的一段。
6. 趋势用盖住该 K 的 `bull_trend` / `bear_trend`。`ignoreMinorTrend` 为假时，`minor_*` 也算，并映射成 `bull_trend` / `bear_trend`。多个都盖住时，取 `range.start` 更早的外层。
7. 最后一根同时落在区间和趋势里时，`preferRangeOverTrend` 为真用区间，为假用趋势。只有一侧盖住则用那一侧。两侧都不盖住时，用 `range.end` 更晚的一段；结束时间相同再套用上面的优先规则。都没有：`unclear`。
8. 区间极值是 `RangeHigh` / `RangeLow`。趋势极值是 `BullTrendStart|End` 或 `BearTrendStart|End` 里价格更高的一侧为 `high`，更低的一侧为 `low`。缺极值则该段作废，继续找；找不到则 `unclear`。

位置用低周期最后一根的 `close`，相对极值的较高价与较低价：

- 跨度 `<= 0`：`middle`
- 距高点比例 `<= nearRatio`：`near_high`
- 距低点比例 `<= nearRatio`：`near_low`
- 两侧都满足：离得更近的一侧；距离相同则 `middle`
- 其余：`middle`

收盘高于高点算 `near_high`，低于低点算 `near_low`。

## 默认规则

| id | regime | location | family | setups | direction |
|----|--------|----------|--------|--------|-----------|
| `bull-away-high` | `bull_trend` | `away_from_high` | `trend` | `second_entry`, `breakout_pullback` | `long` |
| `bull-near-high` | `bull_trend` | `near_high` | `range` | `failed_breakout`, `double_top_bottom`, `wedge` | `short` |
| `bear-away-low` | `bear_trend` | `away_from_low` | `trend` | `second_entry`, `breakout_pullback` | `short` |
| `bear-near-low` | `bear_trend` | `near_low` | `range` | `failed_breakout`, `double_top_bottom`, `wedge` | `long` |
| `range-near-high` | `trading_range` | `near_high` | `range` | `failed_breakout`, `double_top_bottom`, `wedge` | `short` |
| `range-near-low` | `trading_range` | `near_low` | `range` | `failed_breakout`, `double_top_bottom`, `wedge` | `long` |
| `range-middle` | `trading_range` | `middle` | `none` | （空） | `either` |

`away_from_high` 匹配 `near_low` 与 `middle`。`away_from_low` 匹配 `near_high` 与 `middle`。

`unclear` 没有规则。没有命中的规则时 `family = none`，`setups` 为空，`ruleId = null`。`family` 为 `none` 时不跑形态。

`major_trend_reversal` 可以写进自定义规则，不在默认表里。

## 低周期过滤

只跑命中规则里的形态，每个 id 一次，顺序与规则相同。`swingSpan` 会传给 `classifySecondEntry`、`classifyBreakoutPullback`、`classifyWedge`、`classifyMajorTrendReversal`、`classifyDoubleTopBottom`。`classifyFailedBreakout` 没有该参数，仍用它自己的默认。

留下同时满足的结果：

- `name` 不是 `unclear`
- `levels` 里有 `Entry`
- 方向与规则一致（`long` = `up`，`short` = `down`，`either` 都留）

方向：

| 结果 | 方向 |
|------|------|
| `highN` / `double_bottom` / `wedge_bottom` / `bull_major_reversal` | `up` |
| `lowN` / `double_top` / `wedge_top` / `bear_major_reversal` | `down` |
| `failed_breakout` / `breakout_pullback` | `evidence.directions[i]`，与 `results` 下标对齐 |

窗口里所有已触发、且方向相符的形态都返回。不要求入场 K 就是最后一根。点位原样保留。

## 输出

```ts
type HigherContext = {
  regime: "bull_trend" | "bear_trend" | "trading_range" | "unclear";
  location: "near_high" | "near_low" | "middle";
  extremes: { high: Level; low: Level } | null;
  sourceLabel: AnalysisLabel | null;
};

type EntryPlan = {
  regime: HigherContext["regime"];
  location: HigherContext["location"];
  family: "trend" | "range" | "none";
  extremes: HigherContext["extremes"];
  ruleId: string | null;
  setups: { functionId: string; result: AnalyzeResult; direction: "up" | "down" }[];
  summary: string;
};
```

### 摘要模板

```text
regime={regime}; location={location}; family={family}; rule={ruleId}; setups={count}; higher={higherTimeframe}; entry={entryTimeframe}
```

没有规则时 `rule` 为 `-`。

## 错误

| 情况 | 行为 |
|------|------|
| `higherBars` / `entryBars` 非数组或为空 | `TypeError` |
| 决策 K 的时间或收盘不是有限数 | `TypeError` |
| `nearRatio` 不是 `(0, 1]` 的有限数 | `TypeError` |
| `swingSpan` 不是 `>= 1` 的整数 | `TypeError` |
| 周期名不是 `TimeFrame` | `TypeError` |
| 规则缺字段、位置或方向非法、未知 `setups` id | `TypeError` |
| 高周期在决策时刻之前没有 K | 不抛；`unclear` |
| 低周期没有符合方向的已触发形态 | 不抛；`setups` 为空 |

## 测试大纲

| 用例 | 期望 |
|------|------|
| 高周期多头，低周期收盘不在高点附近，且存在 `high2` | `family=trend`，留下方向为 `up` 的 `high2` |
| 高周期区间，收盘贴近高点，且存在已触发的 `double_top` | `family=range`，只留 `down` |
| 高周期区间，收盘在中部 | `family=none`，`setups` 为空 |
| 决策时刻之后还有高周期 K | 这些 K 不参与 regime |
| 空数组 / 非法 `nearRatio` | `TypeError` |

注入合成 `Bar[]`。不调用 MT5。
