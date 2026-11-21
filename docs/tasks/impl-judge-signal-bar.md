# impl-judge-signal-bar

Status: done

Parent: Judge 封装

## Goal

Signal-bar quality on the current bar submits a management opinion. It does not read the action list.

## Detection

Call `signalBarFacts` only. Do not call `classifySignalBar`.

Ask for the position's direction. `signalQuality: false` submits nothing.

## Behavior

- Quality holds and the stop beyond the bar is tighter: one `{ role: "manage", relation: "with", act: "tighten" }`. Long uses the low. Short uses the high.
- The same bar as a signal against the position submits nothing. It does not rest an exit beyond the bar.

No position identity check.

## Test

`tests/strategy/judgeSignalBar.test.ts`

- Long, bull signal quality, tighter low: one `tighten`.
- Short, bear signal quality, tighter high: one `tighten`.
- Quality fails: `[]`.
- A bear signal while long: `[]`.

## Done when

`npm run test` passes, and `npx tsc --noEmit` reports no errors in the files this task touches.
