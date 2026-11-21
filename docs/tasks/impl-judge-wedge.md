# impl-judge-wedge

Status: done

Parent: Judge 封装

## Goal

A wedge that matches the open position submits an exit opinion when it completes against that position.

## Shape

`judgeWedge(swingSpan?)` returns a `TradeJudge`. Omitted `swingSpan` is `2`.

## Detection

Call `classifyWedge` on `barsThroughClose`. `wedge_top` is down. `wedge_bottom` is up. The decisive bar is the `Entry` level, and it must be `state.bar`. A wedge that has not broken yet has no `Entry` and submits nothing.

`samePosition` must match. `signalTime` is the `Entry` time. Otherwise `[]`.

## Behavior

- `against`: one `{ role: "premise", relation: "against", act: "exit" }`.
- `with`: `[]`.

## Test

`tests/strategy/judgeWedge.test.ts`

- Matching position, wedge against it, Entry is current: one `exit` opinion.
- Matching position, wedge with it: `[]`.
- A different position: `[]`.
- Entry is not the current bar: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
