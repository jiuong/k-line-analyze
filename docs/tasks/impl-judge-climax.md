# impl-judge-climax

Status: done

Parent: Judge 封装

## Goal

Three consecutive trend bars in the position's direction submit a premise partial. The doubled-leg path is ignored.

## Detection

Call `classifyClimax` on `barsThroughClose`. Use a result only when `evidence.items` at the same index has `source: "bars"`. `buy_climax` is up. `sell_climax` is down. The decisive bar is `range.end`, and it must be `state.bar`.

No new swing argument. The function itself is the `TradeJudge`.

## Behavior

- `with`: one `{ role: "premise", relation: "with", act: "partial", fraction, price }`. `price` is the close. `fraction` is the value in `docs/spec/judge-climax.md`.
- `against`: `[]`.
- `source: "legs"`: `[]`.
- Not a reverse entry.

No position identity check.

## Test

`tests/strategy/judgeClimax.test.ts`

- Three bull trend bars, long, last bar is current: one `partial` at the close.
- Three bear trend bars, short: the same.
- The climax is against the position: `[]`.
- A doubled-leg climax is not used.
- The decisive bar is not current: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
