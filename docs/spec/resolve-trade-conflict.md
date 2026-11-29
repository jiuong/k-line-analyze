# resolve-trade-conflict

Status: **implemented**. Tasks: [spec-resolve-trade-conflict](../tasks/spec-resolve-trade-conflict.md), [impl-resolve-trade-conflict](../tasks/impl-resolve-trade-conflict.md), [util-cycle-snapshot](../tasks/util-cycle-snapshot.md), [util-reversal-sequence](../tasks/util-reversal-sequence.md).

每根已收盘 K 上，judge 只提交意见。本规格的决议函数把意见收成 `TradeAction`。不按历史准确率加权，不给 judge 排名。

## 输入

`resolveTradeConflict` 不读 K 线，不调用 `classify*`。

```ts
type MarketForm = "spike" | "channel" | "range" | "swing";
type MarketLocation = "extreme" | "middle";

type CycleSnapshot = {
  form: MarketForm;
  location: MarketLocation;
  side?: SetupDirection;
};

type OpinionRole = "premise" | "manage";
type OpinionRelation = "with" | "against";
type OpinionAct = "tighten" | "partial" | "exit" | "add" | "none";

type TradeOpinion = {
  role: OpinionRole;
  relation: OpinionRelation;
  act: OpinionAct;
  stop?: number;
  fraction?: number;
  price?: number;
  size?: number;
};

type ReversalSteps = {
  lineBreak: boolean;
  failedRetest: boolean;
  signalBar: boolean;
  followThrough: boolean;
};

type ResolveConflictInput = {
  direction: SetupDirection;
  entry: number;
  stop: number;
  target: number;
  size: number;
  close: number;
  inProfit: boolean;
  cycle: CycleSnapshot;
  opinions: readonly TradeOpinion[];
  steps: ReversalSteps;
};
```

`inProfit` 由调用方计算。组装层用 `averageEntry`：多单收盘高于均价为浮盈，空单收盘低于均价为浮盈，相等不算。

非法方向、非有限的价格、未知的周期或意见字段、`tighten` 缺少有限 `stop`、`partial` 的 `fraction` 不在 `(0, 1]` 或缺少有限 `price`、`add` 的 `size` 不是有限正数或缺少有限 `price`，都抛 `TypeError`。`act` 为 `none` 时不检查其余字段。

## 周期快照

`cycleSnapshot` 只调用已有分类，不新增检测。可选 `swingSpan` 转给接受该参数的分类，默认 `2`。`edgeBand` 默认 `0.25`，必须是 `(0, 0.5)` 里的有限数，否则抛 `TypeError`。空数组抛 `TypeError`。考核窗口上若已建市场带，且当前 K 线是该带的前缀、`swingSpan` / `edgeBand` 一致，则直接读带上的格子。

含最后一根开盘时间的结构，按这个顺序取第一类：

| 顺序 | `form` | 标签 |
|------|--------|------|
| 1 | `spike` | `bull_spike` / `bear_spike` |
| 2 | `channel` | `tight_*_channel` / `broad_*_channel` |
| 3 | `range` | `classifyTradingRange` 的四类区间标签 |
| 4 | `swing` | `bull_trend` / `bear_trend` |

同一类里取 `range.start` 最晚的一段。都没有时为 `swing` + `middle`，不带 `side`。`minor_*` 与摆动函数自己的 `trading_range` 不参与。

`side` 来自被选中标签：名字含 `bull` 为 `up`，含 `bear` 为 `down`。区间标签没有方向，不写 `side`。

位置看这段里各 K 的最高价与最低价。高度为 0 时是 `middle`。最后一根收盘落在任一边缘的 `edgeBand` 比例内，或落在高低之外，为 `extreme`，否则为 `middle`。

## 反转四步

`reversalSequence(bars, direction)` 在整段前缀上查看已有分类。空数组或非法方向抛 `TypeError`。可选 `swingSpan` 默认 `2`。考核窗口上若已建市场带，且当前 K 线是该带的前缀、`swingSpan` 一致，则直接读带上对应方向的格子。

| 字段 | 多单 | 空单 |
|------|------|------|
| `lineBreak` | `bear_line_break` | `bull_line_break` |
| `failedRetest` | `lower_high` | `higher_low` |
| `signalBar` | `bear_reversal` | `bull_reversal` |
| `followThrough` | 跟随收盘低于被破边界 | 跟随收盘高于被破边界 |

步骤不要求落在当根。最早一步之前没有 K 时，不做极值作废。否则多单取该 K 之前的最高价，空单取最低价。从最早一步到前缀末尾，多单再创严格更高的高点，或空单再创严格更低的低点，四步全部改为 `false`。相等不算新极值。

## 决议

管理意见只执行 `tighten`，以及浮盈时的 `partial`。管理意见里的 `exit` 与 `add` 丢弃。

逆势前提：

| 周期 | 处理 |
|------|------|
| `spike` 且 `side` 与持仓相同，或没有 `side` | 不平仓。可收紧；浮盈时可减仓 |
| `spike` 且 `side` 与持仓相反 | 与摆动趋势相同：四步齐才平仓 |
| `channel` + `middle` | 逆势意见全部丢弃 |
| `channel` + `extreme` | 四步都为真且有逆势 `exit` 时平仓；否则只收紧，浮盈时可减仓 |
| `range` + `middle` | 管理意见与逆势前提都丢弃。不加仓 |
| `range` + `extreme`，或 `swing` | 四步都为真且有逆势 `exit` 时平仓；否则只收紧，浮盈时可减仓。区间边缘也不加仓 |

顺势前提的 `tighten`、浮盈时的 `partial`、以及下面允许的 `add` 保留。顺势 `exit` 丢弃。

四步齐后的平仓是一笔 `exit`，`fraction` 为 `1`。价格用该逆势 `exit` 意见的 `price`，没有则用 `close`。这一笔不附带 `adjust` 或 `add`。没有剩余仓位时，减仓或平仓抛 `TypeError`。

收紧取所有生效意见里更紧且仍合法的止损：多单更高，空单更低，且仍在目标的正确一侧。目标保持传入值。两笔里留更紧的一笔。并不更紧的止损丢弃。减仓的那一根仍然收紧。

浮盈时的减仓只留比例最大的一笔。比例相同留先出现的那一笔。未浮盈不减仓。两笔 `0.5` 不成全平。

区间里不加仓。`size > 1` 不再加仓。同一根上多笔顺势 `add` 只留第一笔，手数不超过 `1`。存在未被周期丢弃的逆势意见，且四步未齐时，不加仓。正在平仓时也不加仓。

没有动作时返回 `[]`。`adjust` 在前，然后是 `exit`，然后是 `add`。

## 测试要点

- 顺势急涨急跌中逆势 `exit` 不平仓；带更紧止损则收紧；浮盈时的逆势 `partial` 保留
- 逆势急涨急跌四步齐：一笔全平
- 通道中部丢掉逆势收紧，保留管理收紧；通道边缘四步齐全平，缺一步只收紧
- 区间中部丢掉管理收紧和逆势 `exit`；区间不加仓
- 摆动趋势四步齐：一笔全平，不加仓
- 缺一步且两边都说话：收紧，不加仓
- 两笔止损留更紧者；两笔减仓只留较大的一笔，并保留收紧
- `size > 1` 不加仓；同一根两笔加仓只留第一笔且手数不超过 1
- 管理意见的 `exit` 不执行
- 顺势新极值使四步全部为假；早于当根的破线在作废前仍算数

## 不做

- 不调用 `scanTrade`，不改入场胜率
- 不实现具体 `judge*`
- 不建权重表，不按历史准确率停用某个 judge
