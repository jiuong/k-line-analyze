# measureSecondEntry

Status: **implemented**. Task: [impl-measure-second-entry](../tasks/impl-measure-second-entry.md). Shared rules: [setup-measure.md](setup-measure.md). Theory: [entry-setups.md — Second entry](../theory/entry-setups.md#second-entry).

## 职能

把 `classifySecondEntry` 的 `highN` / `lowN`（默认 `high2` / `low2`）收成带计划盈亏比与实现胜率的 `SetupReport`。主目标为 **`TP1`（1.0 扩展）**。图上线段覆盖 **入场 K → 离场 K**（止损/止盈触及，或未平仓时最后一根），并标注 TP1–TP4。`SignalBar` 显示为 `HN` / `LN`。

## 输入

```ts
function measureSecondEntry(
  bars: Bar[],
  options?: {
    tickSize?: number;
    entryCount?: number;
    majorSwingSpan?: number;
    entrySwingSpan?: number;
    swingSpan?: number;
    judges?: TradeJudge[];
    targetName?: "TP1" | "TP2" | "TP3";
  },
): SetupReport;
```

除 `judges` 和 `targetName` 外，`options` 传给 `classifySecondEntry`（默认 `entryCount=2`、majorSpan=2、entrySpan=1）。省略 `judges` 时用 `secondEntryJudges`：趋势线突破、极值再测、反转信号、高潮、二次入场、趋势 K、信号 K、内包 K、十字星。传入的数组会替换这一组，空数组表示不提交意见。`judges` 挂到 candidate 的 `manager` 后，成交到离场前的每根已收盘 K 都会执行。计划 Entry、Stop 不变。`targetName` 选择胜率目标，省略为 `TP1`。胜负按管理后的止损、减仓和加仓。协议见 [setup-measure.md](setup-measure.md#成交后管理)。

## 规则

- 每条同时有 `Entry`、`Stop`、`TP1`、`SignalBar` 的 `highN`/`lowN` 是一笔。缺任一则跳过。`unclear` 跳过
- 看多 `stop < entry < target`，看空相反。达不到的进入 `invalid`，不进胜率；勾选本 measure 时图上仍画 Entry / Stop / Target（目标取所选止盈，省略为 TP1），并标 `Fail`
- `basis` 为该标签。`highN` 为 `up`，`lowN` 为 `down`
- 信号价是 `SignalBar`，信号时间是 `Entry` 的 K
- 入场、止损与目标用原子函数价（目标 = `targetName`，省略为 `TP1`；止损 = classify `Stop`，即 Fib 扩展锚点 P1 经 `stopBeyond`）。这些点位来自 classify，定位只依据入场 K 及之前的结构
- 盈亏比与胜负只调用 `rewardRisk` / `resolveOutcome` / `summarizeTrades`（入场 K 当根即成交；止损、止盈看该根采样及之后的 K 线）
- `tradeSpan: true`：`range` = `entryTime` → 离场 bar（win/loss 触及 bar；open 为序列末 bar；unfilled 为入场 bar）
- `targets` 带上 TP1–TP4 供 overlay 标注
- 胜率按 `basis` 分组

## Review 侧边栏

树根勾选：侧栏胜率摘要 + 图上每笔 `Entry` / `Stop` / `TP1`–`TP4` 线段（覆盖入场→离场）。达不到目标顺序的信号同样画线并标 `Fail`。

## 不做

- 不把 TP2–TP4 纳入胜率统计（仍画在图上）
- 不改其它 measure 的覆盖范围默认（仍用形态 `range`）
