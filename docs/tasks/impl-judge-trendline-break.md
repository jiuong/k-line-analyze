# impl-judge-trendline-break

Status: done

Parent: Judge 封装

## Goal

A line break against the position submits a premise tighten. It does not flatten.

## Shape

`judgeTrendlineBreak(swingSpan?)` returns a `TradeJudge`. Omitted `swingSpan` is `2`.

## Detection

Call `classifyTrendlineBreak` on `barsThroughClose`. `bear_line_break` is a down signal. `bull_line_break` is an up signal. The decisive bar is `BreakBar`, and it must be `state.bar`.

## Behavior

- `against`, and the stop beyond the break bar is tighter: one `{ role: "premise", relation: "against", act: "tighten", stop }`. A long uses the break bar's low. A short uses its high.
- `with`: `[]`. A with-trend break does not loosen the stop.
- Not an exit.

No position identity check.

## Test

`tests/strategy/judgeTrendlineBreak.test.ts`

- Long, `bear_line_break` on the current bar, tighter stop: one `tighten`, not an exit.
- Short, `bull_line_break`, same.
- The break agrees with the position: `[]`.
- The decisive bar is not current: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
