# impl-judge-failed-breakout

Status: done

Parent: Judge 封装

## Goal

A failed breakout that matches the open position submits an exit opinion only when that signal is against the position.

## Detection

Call `classifyFailedBreakout` on `barsThroughClose`. The trade direction in `evidence.directions` is the signal direction. The decisive bar is the `Entry` level, and it must be `state.bar`.

`samePosition` must match `basis`, `signalTime` (`Entry` time), and `range`. Otherwise `[]`.

The function itself is the `TradeJudge`.

## Behavior

- Same position, signal `against`: one `{ role: "premise", relation: "against", act: "exit" }`.
- Same position, basis is already `failed_breakout`, signal `with`: `[]`. Do not add and do not exit.
- Not a new reverse entry.

## Test

`tests/strategy/judgeFailedBreakout.test.ts`

- Matching position, signal against: one `exit` opinion.
- Matching `failed_breakout` position, signal with: `[]`.
- Different basis, signal time, or range: `[]`.
- Entry is not the current bar: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
