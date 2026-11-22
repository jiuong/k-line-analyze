# apply-second-entry-judges

Status: done

Parent: Judge 封装

## Goal

After a second entry fills, each closed bar that still has size runs the attached judges. Their actions move the stop, reduce, or add, and the outcome follows that path.

## Detection

`scanTrade` keeps the planned stop/target scan when `manager` is omitted. With a manager, the fill bar and every later bar are judged until the position is flat. A bar that is stopped or reaches the target is not judged. Unfilled bars are not judged.

`settleSetup` passes the candidate manager. `detectScoreSetups` attaches `secondEntryJudges` for `measureSecondEntry`, and `retainLive` passes that manager back into `scanTrade`.

## Behavior

- `adjust` takes effect on the next bar, and only a tighter stop is kept.
- An `exit` or `add` priced at the close fills immediately. Any other price rests until a later bar trades it.
- A stop of the remaining size is a loss. A target of the remaining size is a win. A full exit through management is a win only when the average exit price is better than the average entry.
- Planned reward/risk stays on the original Entry, Stop, and target.

## Test

`tests/utils/setupMeasure.test.ts`

- No manager: a target touch is still a win, with empty revisions.
- A tighten is judged on the fill bar and the next bar stops out, without judging the stop bar.
- A half exit at the close leaves the rest to the target, and the target bar is not judged.
- A full exit at the close does not judge later bars.
- A resting add fills on the next bar that trades its price.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
