# impl-judge-double-top-bottom

Status: done

Parent: Judge 封装

## Goal

A double top or double bottom that matches the open position submits an exit opinion when the neckline break is against that position.

## Detection

Call `classifyDoubleTopBottom` on `barsThroughClose`. `double_top` is down. `double_bottom` is up. The decisive bar is the `Entry` level, and it must be `state.bar`. No `Entry` means the neckline has not broken.

`samePosition` must match. `signalTime` is the `Entry` time. Otherwise `[]`.

`judgeDoubleTopBottom(swingSpan?)` returns a `TradeJudge`. Omitted `swingSpan` is `2`.

## Behavior

- `against`: one `{ role: "premise", relation: "against", act: "exit" }`.
- `with`: `[]`.

## Test

`tests/strategy/judgeDoubleTopBottom.test.ts`

- Matching long, `double_top` Entry is current: one `exit` opinion.
- Matching short, `double_bottom` Entry is current: one `exit` opinion.
- The double agrees with the position: `[]`.
- A different position, or Entry is not current: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
