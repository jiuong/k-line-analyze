# classifySecondEntry

Status: **implemented**. Task: [impl-classify-second-entry](../tasks/impl-classify-second-entry.md). Shared contract: [brooks-shared.md](brooks-shared.md).

## 职能

在主趋势（`bull_trend` / `bear_trend`）内按 K 计数回调。连续几根没有达到前一根趋势侧极值加 tick 的 K 算一次回调；之后第一根达到该价的 K 把序号加 1。**只输出第 `entryCount` 次**（默认 2，即 `high2` / `low2`；`1` 为 `high1` / `low1`，`4` 为 `high4` / `low4`）。创出严格新高或新低的那根 K 先完成加 1，再把序号归零，所以每一段两段式回调都可以再发一次。止盈用这段回调开始时的运行极值 P2、推向该极值的顺势腿 P1，以及触发对 K1 回调侧极值 P3 做斐波那契扩展。

`minor_*` 与 `trading_range` 不作为计数区间。Entry / Stop / TP 定位只用至突破 K；是否触及目标由 measure 看入场后 K。

理论基础：[entry-setups.md — Second entry](../theory/entry-setups.md#second-entry)。

## 输入

```ts
function classifySecondEntry(
  bars: Bar[],
  options?: {
    tickSize?: number;
    entryCount?: number;
    majorSwingSpan?: number;
    entrySwingSpan?: number;
    swingSpan?: number;
  },
): AnalysisResult<SecondEntryEvidence>;
```

| Option | Default | Role |
|--------|---------|------|
| `tickSize` | omit → `0` | 入场/止损步进 |
| `entryCount` | `2` | 一段主趋势里、自上次归零后的第几次顺势突破才发单。整数 `>= 1`。`1` → `high1`/`low1`，`2` → `high2`/`low2` |
| `majorSwingSpan` | `2` | 转发给 `classifySwingTrend`（粗 major / always-in） |
| `entrySwingSpan` | `1` | 只用于寻找 P1 的顺势腿，不决定第几次入场 |
| `swingSpan` | — | `majorSwingSpan` 未设时的别名（不改 `entrySwingSpan` 默认） |

## 算法

1. `classifySwingTrend(bars, { swingSpan: majorSwingSpan, attachEntryMarks: false })` 取主段。只在 `bull_trend` / `bear_trend` 内计数。
2. 一段开始时序号为 0，运行极值是这段第一根 K 的趋势侧极值。一根 K 没有达到前一根趋势侧极值加 tick，记为回调；连续多根只算一次。回调之后，第一根达到该价的 K 把序号加 1。信号 K 是前一根，入场价是 `K1.high + tick` 或 `K1.low - tick`。
3. 同一根若创出严格新高或新低，先完成加 1，序号等于 `entryCount` 时发单，再把序号归零。因此第一段回调直接创出新极值只计成第 1 次；第 2 次自己创出新极值时这笔仍然发出。
4. **P1/Stop 防守回退：** P2 是这次回调开始时的运行极值。用 `findSwingLegs(entrySwingSpan)` 找推向该极值的顺势腿，再交给 `resolveProtectiveImpulse`。若冲刺结束后至突破 K 的回调逆向极值已打穿冲刺起点（空：`max(high) > start`；多：`min(low) < start`），则沿更早同向腿起点回退 P1。`Stop = stopBeyond(P1)`，Fib 共用该 P1/P2。几何锚点均不超过突破 K。
5. 序号为 **`entryCount`**（默认 2）时发单，且 **Stop**（`stopBeyond(P1)`，经回退后）在 Entry 反侧（多 `stop < entry`，空相反）。同一方向、同一根突破 K 只发一次。
6. 无任何合法 `highN`/`lowN` → `unclear`。非法 `entryCount`（非整数或 `< 1`）抛 `TypeError`。

## 输出

| `results[].name` | 条件 |
|------------------|------|
| `highN` | 多头主趋势内、自上次归零后的第 N 次顺势高位突破（`N = entryCount`） |
| `lowN` | 空头主趋势内、自上次归零后的第 N 次顺势低位突破 |
| `unclear` | 没有任何达到 N 的突破 |

| LevelName | 价格 |
|-----------|------|
| `SignalBar` | K2 趋势侧极值 |
| `Entry` | `K1.high + tick` 或 `K1.low - tick`，时间 K2 |
| `Stop` | `stopBeyond(P1)`：回退后的防守锚（有 `tickSize` 时略超） |
| `P1` `P2` | P1=经回退的冲刺起点；P2=这次回调开始时的运行极值 |
| `P3` | K1 回调侧极值（多 `low` / 空 `high`） |
| `TP1`–`TP4` | `projectFibExtension(P1,P2,P3)` 在 `1` / `1.272` / `1.414` / `1.618` |

```text
entries={count}; last={lastName}
```

`evidence.items` 与非 `unclear` 结果逐条对齐。没有入场时 `items` 为 `[]`。这些字段不决定是否发单。

| 字段 | 含义 |
|------|------|
| `k1` | 被突破的 K。`signalBarFacts`：`trendBar`、`doji`、`inside`、`outside`、`closeLocation`、`adverseTailRatio`、`signalQuality`。振幅为 0 时两个比例为 `null` |
| `k2` | 突破 K。`trendBar`；`closeBeyondPrior` 表示收盘留在 K1 趋势侧极值之外 |
| `depthRatio` | 从这次回调开始时的运行极值到突破 K 的逆向极值，除以该极值与 P1 起点的幅度。幅度为 0 或没有逆向极值为 `null` |
| `p1RolledBack` | P1 是否离开推向该极值的顺势腿起点 |
| `priorLegHeld` | 本段序号里，这一次回调的逆向极值相对上一次是否守住。多头为不低于前一次；空头对称。`entryCount` 为 1 时为 `null` |
| `windowHingeCount` | 这次发出时的序号，等于 `entryCount` |

K1 不要求是 swing point。`signalQuality` 与 `classifySignalBar` 使用同一组阈值。

## 依赖

| 依赖 | 状态 |
|------|------|
| `classifySwingTrend` | 已有（`attachEntryMarks: false`） |
| `findSwingLegs` / `findSecondEntriesFrom` | 已有 |
| `projectFibExtension` / `setupPrices` | 已有 |
