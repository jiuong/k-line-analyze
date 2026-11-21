# impl-judge-inside-bar

Status: done

Parent: Judge 封装

## Goal

An inside bar submits a management tighten when the mother bar's adverse side is tighter.

## Detection

Call `isInsideBar` with `state.bar` and the previous bar in `barsThroughClose`. No swing scan.

## Behavior

- Inside, and `stopBeyond` the mother bar is tighter: one `{ role: "manage", relation: "with", act: "tighten" }`. A long uses the mother low. A short uses the mother high.
- Not inside, or the mother side is not tighter: `[]`.
- Never an exit.

No position identity check.

## Test

`tests/strategy/judgeInsideBar.test.ts`

- Long, mother low is tighter: one `tighten`.
- Short, mother high is tighter: one `tighten`.
- Mother side is not tighter: `[]`.
- Not an inside bar: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
