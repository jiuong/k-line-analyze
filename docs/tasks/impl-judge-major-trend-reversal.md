# impl-judge-major-trend-reversal

Status: done

Parent: Judge 封装

## Goal

A major trend reversal that matches the open position submits an exit opinion when it triggers against that position.

## Detection

`judgeMajorTrendReversal(swingSpan?)` returns a `TradeJudge`. Omitted `swingSpan` is `2`, the same default as `classifyMajorTrendReversal`. `bull_major_reversal` is up. `bear_major_reversal` is down. The decisive bar is the `Entry` level, the bar that closes through the retest extreme. It must be `state.bar`.

`samePosition` must match. `signalTime` is the `Entry` time. Otherwise `[]`.

## Behavior

- `against`: one `{ role: "premise", relation: "against", act: "exit" }`.
- `with`: `[]`.
- A line break alone is not this judge's tighten. That stays on `judgeTrendlineBreak`. A retest alone is not an exit.

## Test

`tests/strategy/judgeMajorTrendReversal.test.ts`

- Matching position, reversal against it, Entry is current: one `exit` opinion.
- Matching position, reversal with it: `[]`.
- A different position, or Entry is not current: `[]`.
- A line break without the reversal's Entry: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
