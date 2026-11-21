# impl-judge-trend-bar

Status: done

Parent: Judge 封装

## Goal

One trend bar submits a management opinion. It does not read the action list.

## Detection

Call `isBullTrendBar` and `isBearTrendBar` in `src/utils/barPredicates.ts`. Do not scan for a swing.

A bull trend bar agrees with a long. A bear trend bar agrees with a short. Use `opinionRelation`.

## Behavior

- `with`, and the new stop is tighter: one `{ role: "manage", relation: "with", act: "tighten" }`. The stop is `stopBeyond` the bar's adverse extreme: the low for a long, the high for a short.
- A close in the third against the position submits nothing. That case is not an exit.
- `against` submits nothing.
- Anything else, including a stop that is not tighter: `[]`.

No position identity check. `state.bar` is the only bar that is judged.

## Test

`tests/strategy/judgeTrendBar.test.ts`

- Long, bull trend bar, tighter low: one `tighten`.
- Short, bear trend bar, tighter high: one `tighten`.
- The stop is not tighter: `[]`.
- Close in the adverse third: `[]`.
- The other direction: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
