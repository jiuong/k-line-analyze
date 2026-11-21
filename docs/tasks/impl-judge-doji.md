# impl-judge-doji

Status: done

Parent: Judge 封装

## Goal

A doji while the position is in profit submits one partial. It does not read the action list.

## Detection

Call `isDoji`. In profit uses the same comparison as the assembler: a long needs `close > averageEntry`, a short needs `close < averageEntry`. Equal is not profit.

## Behavior

- Doji and in profit: one `{ role: "manage", relation: "with", act: "partial", fraction, price }`. `price` is the close. `fraction` is the value written in `docs/spec/judge-doji.md` before the code uses it.
- Not a doji, or not in profit: `[]`.
- The judge does not look for an existing exit. The resolver caps fractions.

No position identity check. The stop is not moved past the doji.

## Test

`tests/strategy/judgeDoji.test.ts`

- Long, doji, close above average entry: one `partial` at the close, with the spec fraction.
- Short, doji, close below average entry: the same.
- Close equal to average entry: `[]`.
- Not a doji: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
