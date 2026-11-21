# impl-judge-breakout-pullback

Status: done

Parent: Judge 封装

## Goal

The breakout pullback that matches the open position submits an add when it agrees, and an exit opinion when it does not.

## Detection

Call `classifyBreakoutPullback` on `barsThroughClose`. The result direction is the signal direction. The decisive bar is the `Entry` level, and it must be `state.bar`.

`samePosition` must match. `signalTime` is the `Entry` time. Otherwise `[]`.

`judgeBreakoutPullback(swingSpan?)` returns a `TradeJudge`. Omitted `swingSpan` is `2`.

## Behavior

- `with`: one `{ role: "premise", relation: "with", act: "add", size }`. `size` is the value in `docs/spec/judge-breakout-pullback.md`.
- `against`: one `{ role: "premise", relation: "against", act: "exit" }`.

## Test

`tests/strategy/judgeBreakoutPullback.test.ts`

- Matching position, with: one `add`.
- Matching position, against: one `exit` opinion.
- A different position: `[]`.
- Entry is not the current bar: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
