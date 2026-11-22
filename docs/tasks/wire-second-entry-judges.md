# wire-second-entry-judges

Status: done

Parent: Judge 封装

## Goal

An H2/L2 position uses one fixed post-fill judge list. The judges do not call each other.

## Detection

`secondEntryJudges` is this order: `judgeTrendlineBreak`, `judgeExtremeRetest`, `judgeReversalSignal`, `judgeClimax`, `judgeSecondEntry`, `judgeTrendBar`, `judgeSignalBar`, `judgeInsideBar`, `judgeDoji`.

`measureSecondEntry` passes that list to `attachTradeJudges` when `options.judges` is omitted. A passed array replaces it. `judgeOutsideBar` and the same-position judges stay off this list.

`judgeSecondEntry` puts the `Entry` price on the add opinion, and only when the break bar is the current bar.

## Behavior

`scanTrade` calls the attached manager on each open bar. An empty judge list keeps the planned stop and target.

## Test

`tests/strategy/secondEntryJudges.test.ts`

- The nine functions are in that order, without the outside-bar or identity judges.
- A with-trend high2 whose break bar is already past tightens and takes one partial. It does not add.
- An against reversal on the same bar, with the four steps incomplete, produces no action.
- An against second entry adds nothing.
- Omitting `judges`, passing the default list, and passing `[]` measure the same trades.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
