# k-line-analyze

K-line (candlestick) analysis helpers driven by the local MT5 microservice bars API.

## Goal & requirements

- **Goal:** [`docs/goal.md`](docs/goal.md) — locate price-action structure on a symbol/timeframe window and mark it on a chart.
- **Requirements:** [`docs/requirements.md`](docs/requirements.md) — FR-1 data (fetch + local persist), FR-2 composable analyzers, FR-3 third-party chart overlays.
- **Module specs:** [`docs/specification/`](docs/specification/) — data / analyze / chart module design.
- **Architecture:** [`docs/architecture/`](docs/architecture/) — module architecture (data + analyze + chart).
- **Brooks entry theory:** [`docs/theory/entry-setups.md`](docs/theory/entry-setups.md) — why each measure setup enters, stops, and targets (with book chapter citations).

## Setup

```bash
npm install
cp .env.example .env   # set MT5_BASE_URL if needed
```

Requires Node.js 18+. The dev page, `npm run score` and `npm run pull-bars` all read `MT5_BASE_URL` from `.env` (a real environment variable wins over the file), and fall back to `http://127.0.0.1:8000/api/v1` for the review page when neither is set.

## Pull local test K-line data

Fetch bars from the MT5 service and save under `testdata/bars/` (**gitignored** — do not commit dumps).

```bash
# Last N bars
npm run pull-bars -- --symbol EURUSD --timeframe H1 --count 100

# Time range (Unix seconds or ISO-8601 UTC)
npm run pull-bars -- --symbol XAUUSD --timeframe M5 \
  --from 2024-01-01T00:00:00Z --to 2024-01-02T00:00:00Z
```

Optional: `--out <path>`, `--base-url <url>`. Env: `MT5_BASE_URL` — exported or read from `.env` (the shell variable wins).

Fixture shape: `{ data, meta, pulledAt }` (same as MT5 API envelope). Load in tests via `loadBarsFixture` from `src/data/loadBarsFixture.ts`. Unit tests mock HTTP / use synthetic bars — they do **not** call live MT5.

```bash
npm test
```

## Review page

```bash
npm run dev
```

Opens a Vite canvas on `http://127.0.0.1:5173`. Symbol and timeframe lists come from `../trading-playback/config/trading.json` (`GET /api/catalog`). From / To use the calendar control and are sent as UTC Unix seconds. Bars load through `GET /api/bars` (`loadBarsWithMeta`: local hit, otherwise MT5, offline when local coverage exists). Analysis stays off until a sidebar checkbox is enabled. Each measure/classify appears once; checking it draws that function's full results only (no parent/child cascade). The page shows `Analyzing…` and yields two frames before sync `runReview`; overlapping Second entry / Swing trend checks share one swing (and one second-entry classify) pass. Reloading bars clears overlays first so a new time window paints before analysis re-runs. Swing trend has Small-cycle trends and Entry count toggles, both off by default. Pan, zoom, and the crosshair come from `@trading-playback/kline-chart` via `attachPointerInteraction`. Sibling checkouts required: `../trading-playback` (chart packages built, plus `config/trading.json`). Chart code is imported only from `src/chart/`.

Pattern scoring is a separate page at `http://127.0.0.1:5173/score.html`. It posts `POST /api/score` and shows win rate, expectancy, and payoff ratio. It does not draw candles. Spec: [`docs/spec/score-entry-setups.md`](docs/spec/score-entry-setups.md).

Live monitoring is `http://127.0.0.1:5173/monitor.html`. The page reads the MT5 terminal account through `GET /api/monitor/account` (`fetchAccount` / `mt5Json`, same `MT5_BASE_URL` as bars). Starting capital is the account `balance` at start. The dev server can run several named sessions at once; at most one of them may send orders to the logged-in demo account `1610136011` on `STARTRADERFinancial-Demo` (`MT5_DEMO_LOGIN` / `MT5_DEMO_SERVER` override the defaults; the password stays in the terminal). Each session pulls the latest bars about every 5 seconds and runs the checked measures on closed bars when that series or the options change. A setup arms when the signal bar closes and the planned entry is known. Price reaching that entry fills at the planned price. A setup recognized after price has already passed the entry is skipped. One H/L pullback keeps one pending order; if the next bar still does not break the prior trend-side extreme, that same order moves to the new signal bar and entry. The page shares one chart and one trade table; picking a session switches that session's start mark, trade marks, and rows. The chart draws filled trades only; pending `unfilled` orders stay in the table. A collapsible list sits over the right edge of the chart. Hiding or closing the page does not stop a running session. Stopping the dev server, or reloading its monitor modules, stops polling and marks those sessions stopped. They do not resume on the next start. Second entry can take an entry count of 1, 2, or 3 (default 2) and the same optional judges as the score page. Sessions, trade rows, and summaries are stored in `testdata/monitor/monitor.db`. Spec: [`docs/spec/live-monitor.md`](docs/spec/live-monitor.md).

## Run a score assessment from the CLI

`npm run score` runs the same `scoreEntrySetups` pipeline without the page. It loads bars once, scores one or more judge sets, prints progress to stderr, and can write JSON, CSV, or XLSX.

The command compiles the CLI with `tsc` on the first run and caches it in `.score-dist/`; later runs skip the build. This avoids requiring `tsx`/esbuild, which some sandboxes block. `npm run score:tsx` is the direct `tsx` entry.

Progress goes to stderr: the start line gives the case/set totals, each case line gives symbol, timeframe, range, and function, bar loading shows its source and duration, and each judge set reports its own step while it runs. `detect` is the one classify of the window. `filter 12/40` is the candidate about to be checked. `settle 3/18` is the trade about to be settled. A terminal rewrites that line in place. A redirected log keeps one line per step, with the same prefix. When the set finishes, its counters, duration, overall percentage, and an ETA estimated from the sets already done are appended to the last step line. The run ends with a total duration and error count. `--no-console` / `--quiet` only hide the result table; progress stays, so redirected background logs keep it:

```text
score: start 2026-12-01 22:50 — 2 case(s), 12 set(s)
score: case 1/2 — M5 explicit judgeSets · XAUUSD M5 · 2026-09-07 06:00 → 2026-11-28 05:00 · measureSecondEntry TP1 · swingSpan=2 · overlap=none
score: bars loading ... 11,177 (local, 61ms)
[case 1/2 · set 1/8 · run 1/12] all ... detect
[case 1/2 · set 1/8 · run 1/12] all ... filter 12/40
[case 1/2 · set 1/8 · run 1/12] all ... settle 3/18 trades=42 filled=40 win=22 loss=17 open=1 unfill=1 skip=0 inval=0 winRate=54.8% expR=0.32 payoff=1.80 (12.3s · 8% · ETA ~2m 27s)
...
score: done — 2 case(s), 12 set(s) in 2m 58s, 1 error(s)
```

If loading or writing fails, the unfinished line is closed first and the error prints as `score: failed — … (after …)`.

Run it with no arguments (or `--interactive`) in a terminal to use the arrow-key wizard:

```text
npm run score
npm run score -- --interactive
```

The wizard selects symbol → timeframe → start/end (local date/time) → analysis function → its options (target, entry count, swing span, overlap) → judge functions → output (console/Excel/JSON/CSV). Use `↑/↓` to move, `Enter` to confirm, `Space` to toggle a judge or overlap, and `Esc` to cancel. Interactive mode needs a real TTY; in the DSH agent shell or a redirected pipe it exits with a clear message, so use flags there.

```bash
# Console: XAUUSD M5, Second entry, TP1, entry count 1, the recommended core judges
npm run score -- --symbol XAUUSD --timeframe M5 \
  --from 2026-11-02T06:00 --to 2026-11-07T05:00 \
  --target TP1 --entry-count 1 --judges core

# Several sets + Excel (Python with openpyxl; auto-detected)
npm run score -- --symbol XAUUSD --timeframe M5 \
  --from 2026-11-02T06:00 --to 2026-11-07T05:00 \
  --target TP1 --entry-count 1 \
  --judges none --judges structure --judges core --judges all \
  --trades --out reports/xauusd-second-entry.xlsx

# All 2^9 judge subsets (cap it while experimenting)
npm run score -- ... --judges subsets --max-combos 32 --out reports/subsets.json
```

`--from` / `--to` use local Asia/Shanghai wall time when written as `YYYY-MM-DDTHH:mm`; append `Z` for UTC. `--swing-span` changes the major swing span (default 2). Judge presets: `all`, `none`, `core` (`R+V+T`), `structure` (`R`), `bars` (`T+S+I`), `protect` (`L+V+R`), `trend` (`R+T+S+I+C`), `full-minus-doji`. A comma list of judge ids or `file:<path>` (JSON array of id arrays) also works. `--out` takes `.json`, `.csv`, or `.xlsx`. `.xlsx` needs a Python with `openpyxl`: `--python <exe>` wins, then `PYTHON`, then `python`/`python3` on PATH, then the Windows `py -3` launcher, then the Python bundled with DSH (`$DSH_HOME/dsh-runtimes/...`, or `~/.dsh/dsh-runtimes/...` in a plain terminal where `DSH_HOME` is unset). Auto-detected interpreters are probed for `openpyxl` and skipped when it is missing; an explicit `--python`/`PYTHON` is never overridden — when it cannot be used the CLI lists what it tried and how to fix it. Detection runs before scoring, so a broken interpreter fails immediately.

### Batch runs

One invocation can score many conditions and write a single unified output:

```bash
npm run score -- --batch cases.json --trades --out reports/batch.xlsx
```

`cases.json` is a JSON array (or `{"cases": [...]}`); each case may set `label`, `symbol`, `timeframe`, `from`, `to`, `function`, `target`, `entryCount`, `swingSpan`, `tickSize`, `priceTolerance`, `entrySwingSpan`, `majorSwingSpan`, `overlap`, `judges` and `judgeSets`, plus `trades`. Top-level flags act as defaults for cases that omit a field, so a batch that only varies the range stays short:

```json
[
  { "label": "sec-core", "symbol": "XAUUSD", "from": "2026-11-02T06:00", "to": "2026-11-07T05:00", "judges": "core" },
  { "label": "failed-tp2", "symbol": "XAUUSD", "from": "2026-11-02T06:00", "to": "2026-11-07T05:00", "function": "measureFailedBreakout", "target": "TP2" }
]
```

`judges` accepts a preset string, a comma list, `subsets`, or an array of specs (`["core", "none"]` = two judge sets); `judgeSets` takes raw id arrays (`[["judgeTrendBar"], ["judgeTrendBar","judgeDoji"]]`). `--case '<json>'` adds one inline case and is repeatable. Bars are loaded once per distinct `(symbol, timeframe, from, to)`, so cases that share a window do not re-read or re-fetch. Each run gets a `Run ID` (`R<local timestamp>-<ordinal>`) plus a `Case` label (auto-derived from symbol/range/function when omitted). A full example that exercises every field lives in [docs/score-cases.example.json](docs/score-cases.example.json).

The other five measure functions (everything except Second entry) are in [scripts/batch_score_measures.json](scripts/batch_score_measures.json): XAUUSD M5 and H1, `2026-11-07T06:00` through `2026-11-28T05:00`, failed breakout at `TP1` with a half scale-out at 1R, wedge only when planned R is at least 1, double top/bottom moves its stop to entry after 0.5R, trade rows on, and no judge or overlap knobs. Output goes under `reports/`, which is gitignored:

```bash
npm run score -- --batch scripts/batch_score_measures.json --out reports/measures.xlsx
```

### Function parameters (`measure*`)

Each analysis function forwards its own knobs to the classifier:

| Function | Knobs |
| --- | --- |
| all | `--tick-size` (price rounding for stops/levels) |
| `measureBreakoutPullback`, `measureMajorTrendReversal` | `--swing-span`, `--price-tolerance` |
| `measureSecondEntry` | `--entry-count`, `--swing-span` / `--major-swing-span`, `--entry-swing-span`, `--tick-size` |
| `measureFailedBreakout` | `--tick-size`; batch `scaleOutAtR` / `scaleOutFraction` (scale out once, default half) |
| `measureWedge` | `--swing-span`, `--price-tolerance`; batch `minRewardRisk` drops a setup below that planned R |
| `measureDoubleTopBottom` | `--swing-span`, `--price-tolerance`; batch `breakevenAtR` moves the stop to entry |

`--price-tolerance` defaults to `0.25 ×` the average bar range; a smaller value requires tighter level matches (fewer candidates), a larger one accepts looser matches. `--major-swing-span` overrides `--swing-span` for second entry. `--entry-swing-span` (default 1) only places the protective leg P1; the entry count itself is by bars inside the major trend. Passing a knob the chosen function does not read is an error, so a typo cannot silently do nothing. The same names are accepted per case in a batch (`tickSize`, `priceTolerance`, `entrySwingSpan`, `majorSwingSpan`), and the values actually used are echoed in the `fn_params` column/field (`tick=0.01; tol=0.4`) plus the structured `config` of the JSON report.

### Output layout and `--append`

`--append` adds to an existing `--out` file instead of overwriting it:

```bash
npm run score -- --batch more-cases.json --out reports/batch.xlsx --append
```

- `.xlsx` — `Summary` is a flat table (one row per run × judge set, `Run ID` first), `Runs` holds one row per run (config, bars, judge-set count), `Trades` holds trade rows tagged with `Run ID`, `Judges` is the legend. Appending verifies each sheet's header still matches the current columns and then writes below the last data row; a workbook from the older single-sheet layout is rejected with a message instead of being mixed in.
- `.csv` — the same flat `Summary` columns (`run_id`, `run_at`, `case`, config columns, metrics). Appending requires an identical header row.
- `.json` — `{"schemaVersion": 2, "generatedAt", "runs": [...]}`, one entry per run with its config, bars and rows. Appending pushes new runs onto `runs`.

The interactive wizard writes the same layout (one run). `--append` works there too, as long as the target file already uses it.

The CLI is safe to launch as a background job (progress goes to stderr):

```powershell
Start-Job { npm run score -- ... --out reports/score.xlsx }
# or: npm run score -- ... *> reports/score.log
```

The full 9-judge set is the most expensive; start with `--judges core` or `--judges none` for a quick baseline.

## Generate an analysis function

Use the project skill **`kline-analyze-fn`**:

- Invoke with `/kline-analyze-fn` or ask to add/generate a K-line analysis function from intent.
- Skill path: [`.cursor/skills/kline-analyze-fn/SKILL.md`](.cursor/skills/kline-analyze-fn/SKILL.md)
- **Authoritative function docs:** [`docs/spec/<functionId-kebab>.md`](docs/spec/) — required for every new analyzer.
- Data contract digest: skill `references/mt5-bars-contract.md` (source: `D:\code\services\mt5\docs\API.md`).

Scaffolding: `src/types/analysis.ts`, `src/utils/summary.ts`, `src/analyze/index.ts`.  
Analyzers: [`docs/spec/classify-reversal-signal.md`](docs/spec/classify-reversal-signal.md), [`docs/spec/classify-swing-trend.md`](docs/spec/classify-swing-trend.md).

## Task tracking

See [`docs/project-tasks.md`](docs/project-tasks.md).
