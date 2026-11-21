# impl-judge-reversal-signal

Status: done

Parent: Judge 封装

## Goal

A three-bar reversal against the position submits an exit opinion. The opinion is not itself a flatten.

## Detection

Call `classifyReversalSignal` on `barsThroughClose`. `bull_reversal` is up. `bear_reversal` is down. The decisive bar is the `Confirm` level, and it must be `state.bar`.

The function itself is the `TradeJudge`.

## Behavior

- `against`: one `{ role: "premise", relation: "against", act: "exit" }`.
- `with`: `[]`.
- K3 alone does not flatten. `resolveTradeConflict` still requires all four reversal steps.

No position identity check.

## Test

`tests/strategy/judgeReversalSignal.test.ts`

- Bear reversal, long, Confirm is the current bar: one `exit` opinion.
- Bull reversal, short: the same.
- The reversal agrees with the position: `[]`.
- Confirm is not the current bar: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
