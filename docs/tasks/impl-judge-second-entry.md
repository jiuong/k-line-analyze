# impl-judge-second-entry

Status: done

Parent: Judge 封装

## Goal

A with-trend second entry submits an add opinion. The opposite count does not flatten.

## Detection

Call `classifySecondEntry` on `barsThroughClose` with the default count, so only `high2` and `low2` are used. `high2` is up. `low2` is down. The add is submitted only on the first bar where that entry appears, and only when that bar is the `Entry` break bar. That bar must be `state.bar`. A later confirmation bar submits nothing.

The function itself is the `TradeJudge`. H1 and L1 are not adds.

## Behavior

- `with`: one `{ role: "premise", relation: "with", act: "add", size, price }`. `size` is the value in `docs/spec/judge-second-entry.md`. `price` is the `Entry` price.
- `against`: `[]`. An opposite H2 or L2 does not exit.
- A later count is out of scope.

No position identity check.

## Test

`tests/strategy/judgeSecondEntry.test.ts`

- The high2 or low2 is first visible after its break bar: `[]`.
- The second entry is against the position: `[]`.
- The same entry was already visible on the previous bar: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
