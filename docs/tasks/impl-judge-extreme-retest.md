# impl-judge-extreme-retest

Status: done

Parent: Judge 封装

## Goal

A with-trend retest inside the prior extreme submits a premise tighten. `against` submits nothing.

## Shape

`judgeExtremeRetest(swingSpan?)` returns a `TradeJudge`. Omitted `swingSpan` is `2`, the same default as `classifyExtremeRetest`.

## Detection

Call `classifyExtremeRetest` on `barsThroughClose`. Do not reimplement the two-push rule.

`higher_low` is an up signal. `lower_high` is a down signal. The swing is confirmed on a later bar, so the opinion is submitted only on the first bar where that retest appears. That bar must be `state.bar`.

## Behavior

- `with`, and `stopBeyond` the retest price is tighter: one `{ role: "premise", relation: "with", act: "tighten", stop }`.
- `against`: `[]`.
- The same retest was already visible on the previous bar: `[]`.

No position identity check. `swingSpan` only changes which bars count as swings.

## Test

`tests/strategy/judgeExtremeRetest.test.ts`

- Long, `higher_low`, decisive bar is current, tighter stop: one `tighten`.
- Short, `lower_high`, same: one `tighten`.
- The retest is against the position: `[]`.
- The decisive bar is not `state.bar`: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
