# impl-judge-micro-double

Status: done

Parent: Judge 封装

## Goal

A micro double that matches the open position submits an exit opinion when it triggers against that position.

## Detection

Call `classifyMicroDouble` on `barsThroughClose`. Do not pass a swing span. `micro_double_top` is down. `micro_double_bottom` is up. The decisive bar is the `Entry` level, and it must be `state.bar`.

`samePosition` must match. `signalTime` is the `Entry` time. Otherwise `[]`.

The function itself is the `TradeJudge`.

## Behavior

- `against`: one `{ role: "premise", relation: "against", act: "exit" }`.
- `with`: `[]`.

## Test

`tests/strategy/judgeMicroDouble.test.ts`

- Matching long, micro double top Entry is current: one `exit` opinion.
- Matching short, micro double bottom Entry is current: one `exit` opinion.
- The micro double agrees with the position: `[]`.
- A different position, or Entry is not current: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
