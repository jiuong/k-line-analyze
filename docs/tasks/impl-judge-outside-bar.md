# impl-judge-outside-bar

Status: done

Parent: Judge 封装

## Goal

An outside bar does not loosen the stop and does not flatten. The judge submits nothing.

## Detection

Call `isOutsideBar` with `state.bar` and the previous bar in `barsThroughClose`. Direction of the close is not used.

## Behavior

The result is always `[]`. A with-trend outside bar does not move the stop. An against close is not an exit. That exit belongs to a premise judge, and only as an opinion.

No position identity check.

## Test

`tests/strategy/judgeOutsideBar.test.ts`

- Outside bar closing down while long: `[]`.
- Outside bar closing up while short: `[]`.
- Not an outside bar: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
