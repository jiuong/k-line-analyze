# measureFailedBreakout

Status: **implemented**. Task: [impl-measure-failed-breakout](../tasks/impl-measure-failed-breakout.md). Shared rules: [setup-measure.md](setup-measure.md). Theory: [entry-setups.md — Failed breakout](../theory/entry-setups.md#failed-breakout).

## 职能

统计 `classifyFailedBreakout` 的计划盈亏比与实现胜率。

## 输入

```ts
function measureFailedBreakout(
  bars: Bar[],
  options?: {
    tickSize?: number;
    scaleOutAtR?: number;
    scaleOutFraction?: number;
    targetName?: "TP1" | "TP2" | "TP3";
  },
): SetupReport;
```

`tickSize` 传给 `classifyFailedBreakout`。`scaleOutAtR` 在有利波动达到该倍数风险时减仓一次，剩下的仓位仍用所选止盈。`scaleOutFraction` 是当时仓位的比例，省略为 `0.5`，必须在 `(0, 1]`。`targetName` 选择胜率目标，省略为 `TP1`。

## 规则

- 只收同时有 `Entry`、`Stop`、`TP1`、`SignalBar` 的 `failed_breakout`
- `basis` 为 `failed_breakout`。方向用分类结果 `evidence.directions`，不靠止损和入场谁高谁低来猜
- 看多 `stop < entry < TP1`，看空相反。达不到的进入 `invalid`，不进胜率；勾选本 measure 时图上仍画 Entry / Stop / TP1–TP3，并标 `Fail`
- 信号价是 `SignalBar`，信号时间是 `Entry` 的 K
- 价格用原子函数已有值。胜率目标默认是 `TP1`，可用 `targetName` 改为 `TP2` 或 `TP3`。`targets` 带上 TP1–TP3，未选中的档位只画线

## Review 侧边栏

树根勾选：侧栏胜率摘要 + 图上每笔 `Entry` / `Stop` / `TP1`–`TP3` 线段（仅覆盖该笔形态 `range`，两端带同色文字标注；见 [`../specification/chart.md`](../specification/chart.md)）。达不到目标顺序的信号同样画这些线，并标 `Fail`。

## 不做

- 不改 `classifyFailedBreakout`
- 不把向上失败和向下失败拆成两个函数
