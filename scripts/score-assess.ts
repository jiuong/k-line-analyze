#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadProjectEnv } from "../src/config/env.js";
import { loadBarsWithMeta } from "../src/data/loadBars.js";
import { datetimeLocalToUnix } from "../src/page/queryTime.js";
import { SCORE_WARMUP_BARS } from "../src/page/scoreJob.js";
import {
  SCORE_FUNCTIONS,
  SECOND_ENTRY_JUDGES,
  assertScoreTarget,
  isScoreFunctionId,
  isScoreJudgeId,
  type ScoreFunctionId,
  type ScoreJudgeId,
} from "../src/strategy/scoreCatalog.js";
import { type PatternOverlap } from "../src/strategy/scoreEntrySetups.js";
import {
  TIME_FRAMES,
  isTimeFrame,
  timeframeSeconds,
  type Bar,
  type TimeFrame,
} from "../src/types/bars.js";
import type { TakeProfitName } from "../src/utils/takeProfit.js";
import { toTimeString, toUnixSeconds } from "../src/utils/time.js";
import {
  PromptCancelledError,
  canPrompt,
  promptScoreConfig,
  type PromptDefaults,
  type PromptOutputFormat,
} from "./score-prompt.js";
import {
  pythonFailureMessage,
  resolvePython,
  type PythonChoice,
} from "./python-resolver.js";
import {
  estimateEtaMs,
  formatCount,
  formatDuration,
  formatProgressPercent,
  formatSetPhase,
  progressTag,
} from "./score-progress.js";
import {
  hardwareParallelism,
  resolveWorkerCount,
  runSetPool,
  scoreWindowKey,
  ScoreWorkerPool,
} from "./score-pool.js";
import {
  scoreSet,
  toScoreSetConfig,
  type ScoreJudgeSet,
  type ScoreRow,
} from "./score-set.js";

type Row = ScoreRow;
type JudgeSet = ScoreJudgeSet;

/** Everything that affects one scoring run; output settings live outside it. */
type Config = {
  /** Human readable case name; defaults to symbol/timeframe/range/function. */
  label: string;
  symbol: string;
  timeframe: TimeFrame;
  from: number;
  to: number | undefined;
  functionId: ScoreFunctionId;
  target: TakeProfitName | undefined;
  entryCount: number | undefined;
  overlap: PatternOverlap;
  swingSpan: number | undefined;
  /** Level-matching / rounding knobs forwarded to the measure functions. */
  tickSize: number | undefined;
  priceTolerance: number | undefined;
  entrySwingSpan: number | undefined;
  majorSwingSpan: number | undefined;
  minRewardRisk: number | undefined;
  scaleOutAtR: number | undefined;
  scaleOutFraction: number | undefined;
  breakevenAtR: number | undefined;
  baseUrl: string | undefined;
  includeTrades: boolean;
  maxCombos: number | undefined;
  judgeSpecs: string[];
  judgeSetsFile: string | undefined;
  /** Judge id arrays from a batch case (`judgeSets`), bypassing `--judges`. */
  judgeSetsRaw: ScoreJudgeId[][] | undefined;
};

type OutputFormat = PromptOutputFormat;

/** One `--case`/`--batch` entry: overrides the top-level flags for one run. */
type CaseSpec = {
  label?: string;
  symbol?: string;
  timeframe?: string;
  from?: string;
  to?: string;
  function?: string;
  target?: string;
  entryCount?: number | string;
  swingSpan?: number | string;
  tickSize?: number | string;
  priceTolerance?: number | string;
  entrySwingSpan?: number | string;
  majorSwingSpan?: number | string;
  minRewardRisk?: number | string;
  scaleOutAtR?: number | string;
  scaleOutFraction?: number | string;
  breakevenAtR?: number | string;
  overlap?: string | PatternOverlap;
  judges?: string | string[];
  judgeSets?: string[][];
  trades?: boolean;
};

type RunPlan = {
  label: string;
  config: Config;
  sets: JudgeSet[];
};

type RunOutcome = {
  runId: string;
  runAt: string;
  label: string;
  config: Config;
  bars: { count: number; first: string | null; last: string | null; source: string };
  rows: Row[];
};

type Column = {
  key: string;
  label: string;
  /** Excel number format, e.g. `0.0%`. */
  format?: string;
  width?: number;
};

const SCHEMA_VERSION = 2;

const RESULT_COLUMNS: readonly Column[] = [
  { key: "run_id", label: "Run ID", width: 20 },
  { key: "run_at", label: "Run at", width: 24 },
  { key: "case", label: "Case", width: 34 },
  { key: "symbol", label: "Symbol", width: 9 },
  { key: "timeframe", label: "TF", width: 6 },
  { key: "from_local", label: "From (local)", width: 17 },
  { key: "to_local", label: "To (local)", width: 17 },
  { key: "from_iso", label: "From (UTC)", width: 20 },
  { key: "to_iso", label: "To (UTC)", width: 20 },
  { key: "function", label: "Function", width: 22 },
  { key: "target", label: "Target", width: 7 },
  { key: "entry_count", label: "Entry count", width: 11 },
  { key: "swing_span", label: "Swing span", width: 11 },
  { key: "fn_params", label: "Function params", width: 30 },
  { key: "overlap", label: "Overlap", width: 14 },
  { key: "judge_set", label: "Judge set", width: 24 },
  { key: "judge_ids", label: "Judge IDs", width: 46 },
  { key: "trades", label: "Trades", width: 8 },
  { key: "filled", label: "Filled", width: 8 },
  { key: "wins", label: "Wins", width: 7 },
  { key: "losses", label: "Losses", width: 8 },
  { key: "open", label: "Open", width: 7 },
  { key: "unfilled", label: "Unfilled", width: 8 },
  { key: "skipped", label: "Skipped", width: 8 },
  { key: "invalid", label: "Invalid", width: 8 },
  { key: "win_rate", label: "Win rate", format: "0.0%", width: 9 },
  { key: "expectancy_r", label: "Expectancy (R)", format: "0.00", width: 13 },
  { key: "payoff_ratio", label: "Payoff ratio", format: "0.00", width: 11 },
  { key: "error", label: "Error", width: 40 },
];

const RUN_COLUMNS: readonly Column[] = [
  { key: "run_id", label: "Run ID", width: 20 },
  { key: "run_at", label: "Run at", width: 24 },
  { key: "case", label: "Case", width: 34 },
  { key: "symbol", label: "Symbol", width: 9 },
  { key: "timeframe", label: "TF", width: 6 },
  { key: "from_local", label: "From (local)", width: 17 },
  { key: "to_local", label: "To (local)", width: 17 },
  { key: "from_iso", label: "From (UTC)", width: 20 },
  { key: "to_iso", label: "To (UTC)", width: 20 },
  { key: "function", label: "Function", width: 22 },
  { key: "target", label: "Target", width: 7 },
  { key: "entry_count", label: "Entry count", width: 11 },
  { key: "swing_span", label: "Swing span", width: 11 },
  { key: "fn_params", label: "Function params", width: 30 },
  { key: "overlap", label: "Overlap", width: 14 },
  { key: "bars", label: "Bars", width: 8 },
  { key: "bars_first", label: "Bars first", width: 20 },
  { key: "bars_last", label: "Bars last", width: 20 },
  { key: "source", label: "Source", width: 10 },
  { key: "judge_sets", label: "Judge sets", width: 10 },
  { key: "trades_included", label: "Trades", width: 8 },
];

const TRADE_COLUMNS: readonly Column[] = [
  { key: "run_id", label: "Run ID", width: 20 },
  { key: "run_at", label: "Run at", width: 24 },
  { key: "case", label: "Case", width: 28 },
  { key: "symbol", label: "Symbol", width: 9 },
  { key: "timeframe", label: "TF", width: 6 },
  { key: "function", label: "Function", width: 20 },
  { key: "target", label: "TP", width: 6 },
  { key: "judge_set", label: "Judge set", width: 22 },
  { key: "trade_no", label: "#", width: 5 },
  { key: "basis", label: "Basis", width: 14 },
  { key: "direction", label: "Direction", width: 9 },
  { key: "signal_time", label: "Signal time", width: 22 },
  { key: "entry_price", label: "Entry", format: "0.00", width: 10 },
  { key: "stop_price", label: "Stop", format: "0.00", width: 10 },
  { key: "target_price", label: "Target price", format: "0.00", width: 12 },
  { key: "risk", label: "Risk", format: "0.00", width: 9 },
  { key: "reward", label: "Reward", format: "0.00", width: 9 },
  { key: "reward_risk", label: "Reward/Risk", format: "0.00", width: 11 },
  { key: "max_rr", label: "Max R/R", format: "0.00", width: 10 },
  { key: "outcome", label: "Outcome", width: 10 },
  { key: "remaining", label: "Remaining", format: "0.00", width: 10 },
  { key: "active_stop", label: "Active stop", format: "0.00", width: 11 },
  { key: "active_target", label: "Active target", format: "0.00", width: 12 },
];

const JUDGE_COLUMNS: readonly Column[] = [
  { key: "code", label: "Code", width: 7 },
  { key: "id", label: "Judge ID", width: 30 },
  { key: "label", label: "Label", width: 22 },
  { key: "role", label: "Role", width: 28 },
];

const JUDGE_CODES: Record<ScoreJudgeId, string> = {
  judgeTrendlineBreak: "L",
  judgeExtremeRetest: "R",
  judgeReversalSignal: "V",
  judgeClimax: "C",
  judgeSecondEntry: "A",
  judgeTrendBar: "T",
  judgeSignalBar: "S",
  judgeInsideBar: "I",
  judgeDoji: "D",
};

const JUDGE_ROLES: Record<ScoreJudgeId, string> = {
  judgeTrendlineBreak: "逆势前提 / 收紧",
  judgeExtremeRetest: "顺势前提 / 结构收紧",
  judgeReversalSignal: "逆势前提 / 平仓",
  judgeClimax: "顺势前提 / 减仓",
  judgeSecondEntry: "顺势前提 / 加仓",
  judgeTrendBar: "管理 / 逐 K 收紧",
  judgeSignalBar: "管理 / 信号 K 收紧",
  judgeInsideBar: "管理 / 内包 K 收紧",
  judgeDoji: "管理 / 减仓",
};

const ALL_JUDGES: ScoreJudgeId[] = SECOND_ENTRY_JUDGES.map((item) => item.id);

const PRESETS: Record<string, ScoreJudgeId[]> = {
  all: ALL_JUDGES,
  none: [],
  core: ["judgeExtremeRetest", "judgeReversalSignal", "judgeTrendBar"],
  structure: ["judgeExtremeRetest"],
  bars: ["judgeTrendBar", "judgeSignalBar", "judgeInsideBar"],
  protect: ["judgeTrendlineBreak", "judgeReversalSignal", "judgeExtremeRetest"],
  trend: [
    "judgeExtremeRetest",
    "judgeTrendBar",
    "judgeSignalBar",
    "judgeInsideBar",
    "judgeClimax",
  ],
  "full-minus-doji": ALL_JUDGES.filter((id) => id !== "judgeDoji"),
};

const CASE_FIELDS = [
  "label",
  "symbol",
  "timeframe",
  "from",
  "to",
  "function",
  "target",
  "entryCount",
  "swingSpan",
  "tickSize",
  "priceTolerance",
  "entrySwingSpan",
  "majorSwingSpan",
  "minRewardRisk",
  "scaleOutAtR",
  "scaleOutFraction",
  "breakevenAtR",
  "overlap",
  "judges",
  "judgeSets",
  "trades",
] as const;

function printUsage(): void {
  console.log(`Usage:
  npm run score -- --symbol <SYM> --timeframe <TF> --from <t> [--to <t>] [options]
  npm run score -- --batch <cases.json> --out <file> [options]
  npm run score

Score one or more judge sets with the current score pipeline and print or export
the result.

Interactive (arrow keys):
  npm run score
  npm run score -- --interactive
  --interactive, -i   Force the arrow-key wizard. Missing --symbol/--from also
                      starts it when stdin/stdout are a TTY.

Required for non-interactive:
  --symbol            Symbol, e.g. XAUUSD
  --from              Local "YYYY-MM-DDTHH:mm" (Asia/Shanghai) or ISO-8601 UTC

Batch (several conditions in one run, one unified output):
  --batch <file>      JSON array of cases, or {"cases": [...]}. Each case may set
                      label, symbol, timeframe, from, to, function, target,
                      entryCount, swingSpan, tickSize, priceTolerance,
                      entrySwingSpan, majorSwingSpan, overlap, judges, judgeSets,
                      trades. Top-level --symbol/--from/... act as defaults for
                      cases that omit them.
  --case <json>       One case as inline JSON; repeatable. Runs after --batch.
  --jobs              Parallel judge sets. Default: CPU count. 1 keeps the
                      sequential run, including per-step progress.

Common:
  --timeframe         MT5 timeframe, default M5
  --to                Local or ISO end; omit to score through the last loaded bar
  --function          ${SCORE_FUNCTIONS.map((item) => item.id).join(" | ")}
  --target            TP1 | TP2 | TP3 (only for functions with targets)
  --entry-count       Second entry only; integer >= 1, default 2
  --swing-span        Swing span, integer >= 1 (default 2)
  --tick-size         Price rounding for stops/levels, number > 0 (all functions)
  --price-tolerance   Level-match tolerance, number > 0 (only measureBreakoutPullback,
                      measureWedge, measureMajorTrendReversal, measureDoubleTopBottom)
  --entry-swing-span  Second entry only: span for pullback-window hinges (default 1)
  --major-swing-span  Second entry only: span for trend majors (overrides --swing-span)
  --judges            Repeatable. Preset, comma ids, file:<path>, or subsets:
                      all | none | core | structure | bars | protect | trend |
                      full-minus-doji | judgeExtremeRetest,judgeReversalSignal
                      (subsets = all 2^9 combinations; use --max-combos to cap)
  --judge-sets        JSON file: array of arrays of judge ids
  --overlap           Comma list: partial,nested,outer (default none)
  --max-combos        Cap the number of judge sets

Output:
  --out               .json | .csv | .xlsx (default: console only)
  --format            Override the extension: json | csv | xlsx
  --append            Append to an existing --out file instead of overwriting.
                      Rows get new Run IDs; the existing column layout must match.
  --trades            Include trade-level rows in JSON/XLSX
  --no-console        Do not print the console table
  --quiet             Same as --no-console
  --python            Python for .xlsx. Precedence: --python > PYTHON env >
                      python/python3 on PATH > py -3 > the Python bundled with
                      DSH. Auto-detected interpreters must import openpyxl.

Other:
  --base-url          Override MT5_BASE_URL (default: process env, then .env)
  --help, -h          This text

Examples:
  npm run score
  npm run score -- --interactive

  npm run score -- --symbol XAUUSD --timeframe M5 \\
    --from 2026-11-02T06:00 --to 2026-11-07T05:00 \\
    --target TP1 --entry-count 1 --judges core

  npm run score -- --symbol XAUUSD --timeframe M5 \\
    --from 2026-11-02T06:00 --to 2026-11-07T05:00 \\
    --target TP1 --entry-count 1 \\
    --judges none --judges core --judges all \\
    --trades --out reports/xauusd-second-entry.xlsx

  # Batch: two symbols and two functions, one workbook
  npm run score -- --batch cases.json --trades --out reports/batch.xlsx

  # Append a second batch to the same workbook
  npm run score -- --batch more-cases.json --out reports/batch.xlsx --append

Background (PowerShell):
  Start-Job { npm run score -- ... --out reports/score.xlsx }
  # or redirect:
  npm run score -- ... *> reports/score.log
`);
}

function stringValue(values: Record<string, unknown>, key: string): string | undefined {
  const value = values[key];
  return typeof value === "string" ? value : undefined;
}

function booleanValue(values: Record<string, unknown>, key: string): boolean {
  return values[key] === true;
}

function stringList(values: Record<string, unknown>, key: string): string[] {
  const value = values[key];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  return typeof value === "string" ? [value] : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Editors on Windows often save JSON with a BOM; JSON.parse rejects it. */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseTime(value: string, label: string): number {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const unix = datetimeLocalToUnix(trimmed);
    if (unix === undefined) throw new Error(`${label}: empty time`);
    return unix;
  }
  return toUnixSeconds(trimmed);
}

function parseOverlap(raw: string | undefined): PatternOverlap {
  const overlap: PatternOverlap = { partial: false, nested: false, outer: false };
  if (raw === undefined || raw.trim() === "" || raw.trim() === "none") return overlap;
  const parts = raw.split(",").map((item) => item.trim()).filter((item) => item !== "");
  if (parts.includes("all")) return { partial: true, nested: true, outer: true };
  for (const part of parts) {
    if (part !== "partial" && part !== "nested" && part !== "outer") {
      throw new Error(`--overlap: unknown value "${part}" (use partial,nested,outer)`);
    }
    overlap[part] = true;
  }
  return overlap;
}

function normalizeOverlap(value: string | PatternOverlap | undefined): PatternOverlap {
  if (value === undefined) return parseOverlap(undefined);
  if (typeof value === "string") return parseOverlap(value);
  return {
    partial: Boolean(value.partial),
    nested: Boolean(value.nested),
    outer: Boolean(value.outer),
  };
}

function parseEntryCount(raw: string | undefined, functionId: ScoreFunctionId): number | undefined {
  if (raw === undefined) return undefined;
  if (functionId !== "measureSecondEntry") {
    throw new Error(`--entry-count is only valid for measureSecondEntry`);
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`--entry-count must be an integer >= 1, got ${raw}`);
  }
  return value;
}

function parseSwingSpan(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`--swing-span must be an integer >= 1, got ${raw}`);
  }
  return value;
}

/** `tickSize` / `priceTolerance`: any finite number above zero. */
function parsePositiveNumber(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a finite number > 0, got ${raw}`);
  }
  return value;
}

function parseNonNegative(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a finite number >= 0, got ${raw}`);
  }
  return value;
}

/** Open-size fraction in (0, 1]. */
function parseFraction(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new Error(`${label} must be a finite number in (0, 1], got ${raw}`);
  }
  return value;
}

/** `entrySwingSpan` / `majorSwingSpan`: integer bar spans. */
function parseSpanOption(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be an integer >= 1, got ${raw}`);
  }
  return value;
}

function parseMaxCombos(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`--max-combos must be an integer >= 1, got ${raw}`);
  }
  return value;
}

function inferFormat(out: string, explicit: string | undefined): OutputFormat {
  if (explicit !== undefined) {
    if (explicit !== "json" && explicit !== "csv" && explicit !== "xlsx") {
      throw new Error(`--format must be json, csv, or xlsx`);
    }
    return explicit;
  }
  const ext = path.extname(out).toLowerCase();
  if (ext === ".json") return "json";
  if (ext === ".csv") return "csv";
  if (ext === ".xlsx") return "xlsx";
  throw new Error(`--out must end with .json, .csv, or .xlsx; got ${out}`);
}

function orderedJudges(ids: readonly ScoreJudgeId[]): ScoreJudgeId[] {
  const wanted = new Set(ids);
  return ALL_JUDGES.filter((id) => wanted.has(id));
}

function judgeLabel(ids: readonly ScoreJudgeId[]): string {
  const ordered = orderedJudges(ids);
  if (ordered.length === 0) return "none";
  if (ordered.length === ALL_JUDGES.length) return "all";
  return ordered.map((id) => JUDGE_CODES[id]).join("+");
}

function makeJudgeSet(name: string | undefined, ids: readonly ScoreJudgeId[]): JudgeSet {
  const ordered = orderedJudges(ids);
  return { name: name ?? judgeLabel(ordered), ids: ordered };
}

function parseJudgeIds(raw: string): ScoreJudgeId[] {
  const ids: ScoreJudgeId[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",").map((item) => item.trim()).filter((item) => item !== "")) {
    if (!isScoreJudgeId(part)) {
      throw new Error(`--judges: unknown judge "${part}". Known: ${ALL_JUDGES.join(", ")}`);
    }
    if (seen.has(part)) throw new Error(`--judges: duplicate judge "${part}"`);
    seen.add(part);
    ids.push(part);
  }
  return orderedJudges(ids);
}

function allSubsets(limit: number | undefined): JudgeSet[] {
  const total = 1 << ALL_JUDGES.length;
  const sets: JudgeSet[] = [];
  for (let mask = 0; mask < total; mask += 1) {
    const ids = ALL_JUDGES.filter((_, index) => (mask & (1 << index)) !== 0);
    sets.push(makeJudgeSet(judgeLabel(ids), ids));
    if (limit !== undefined && sets.length >= limit) break;
  }
  return sets;
}

async function readJudgeSetsFile(filePath: string): Promise<JudgeSet[]> {
  const text = stripBom(await readFile(filePath, "utf8"));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`${filePath}: not valid JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`${filePath}: expected an array of judge-id arrays`);
  }
  const sets: JudgeSet[] = [];
  for (let index = 0; index < parsed.length; index += 1) {
    const item = parsed[index];
    if (!Array.isArray(item)) {
      throw new Error(`${filePath}: item ${index + 1} is not an array`);
    }
    const ids: ScoreJudgeId[] = [];
    for (const value of item) {
      if (typeof value !== "string" || !isScoreJudgeId(value)) {
        throw new Error(`${filePath}: item ${index + 1} has unknown judge ${String(value)}`);
      }
      ids.push(value);
    }
    const ordered = orderedJudges(ids);
    if (ordered.length !== ids.length) {
      throw new Error(`${filePath}: item ${index + 1} has duplicate judges`);
    }
    sets.push(makeJudgeSet(undefined, ordered));
  }
  return sets;
}

async function resolveJudgeSets(config: Config): Promise<JudgeSet[]> {
  const specs = [...config.judgeSpecs];
  if (config.judgeSetsFile !== undefined) {
    specs.push(`file:${config.judgeSetsFile}`);
  }
  if (config.functionId !== "measureSecondEntry") {
    if (specs.length > 0 || config.judgeSetsRaw !== undefined) {
      throw new Error("--judges/--judge-sets/judgeSets are only valid for measureSecondEntry");
    }
    return [{ name: "—", ids: [] }];
  }

  const sets: JudgeSet[] = [];
  if (config.judgeSetsRaw !== undefined) {
    if (specs.length > 0) {
      throw new Error("a case cannot use both judges and judgeSets");
    }
    for (const ids of config.judgeSetsRaw) {
      const ordered = orderedJudges(ids);
      if (ordered.length !== ids.length) {
        throw new Error("judgeSets: duplicate judges in one set");
      }
      sets.push(makeJudgeSet(undefined, ordered));
    }
  } else {
    if (specs.length === 0) {
      specs.push("all");
      process.stderr.write(
        "score: no --judges given; using all 9 judges. Use --judges core for a faster run.\n",
      );
    }
    for (const spec of specs) {
      const trimmed = spec.trim();
      if (trimmed === "subsets") {
        sets.push(...allSubsets(config.maxCombos));
        continue;
      }
      if (trimmed.startsWith("file:")) {
        const filePath = trimmed.slice("file:".length);
        sets.push(...(await readJudgeSetsFile(filePath)));
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(PRESETS, trimmed)) {
        sets.push(makeJudgeSet(trimmed, PRESETS[trimmed]!));
        continue;
      }
      sets.push(makeJudgeSet(undefined, parseJudgeIds(trimmed)));
    }
  }

  const unique: JudgeSet[] = [];
  const seen = new Set<string>();
  for (const set of sets) {
    const key = set.ids.slice().sort().join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(set);
  }
  if (unique.length === 0) throw new Error("no judge sets selected");
  return config.maxCombos === undefined ? unique : unique.slice(0, config.maxCombos);
}

function formatPercent(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function formatNumber(value: number | null, digits = 2): string {
  return value === null ? "—" : value.toFixed(digits);
}

const LOCAL_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatLocal(unix: number): string {
  return LOCAL_FORMAT.format(new Date(unix * 1000)).replace(/\//g, "-");
}

function overlapText(overlap: PatternOverlap): string {
  const parts = [
    overlap.partial ? "partial" : "",
    overlap.nested ? "nested" : "",
    overlap.outer ? "outer" : "",
  ].filter((item) => item !== "");
  return parts.length === 0 ? "none" : parts.join(",");
}

/** Compact `key=value` summary of the function-specific knobs, for the tables. */
function fnParamsText(config: {
  tickSize: number | undefined;
  priceTolerance: number | undefined;
  entrySwingSpan: number | undefined;
  majorSwingSpan: number | undefined;
  minRewardRisk: number | undefined;
  scaleOutAtR: number | undefined;
  scaleOutFraction: number | undefined;
  breakevenAtR: number | undefined;
}): string {
  const parts: string[] = [];
  if (config.tickSize !== undefined) parts.push(`tick=${config.tickSize}`);
  if (config.priceTolerance !== undefined) parts.push(`tol=${config.priceTolerance}`);
  if (config.entrySwingSpan !== undefined) parts.push(`entrySpan=${config.entrySwingSpan}`);
  if (config.majorSwingSpan !== undefined) parts.push(`majorSpan=${config.majorSwingSpan}`);
  if (config.minRewardRisk !== undefined) parts.push(`minRR=${config.minRewardRisk}`);
  if (config.scaleOutAtR !== undefined) {
    parts.push(`scale=${config.scaleOutAtR}x${config.scaleOutFraction ?? 0.5}`);
  }
  if (config.breakevenAtR !== undefined) parts.push(`be=${config.breakevenAtR}`);
  return parts.length === 0 ? "—" : parts.join("; ");
}

function printConfig(config: Config, bars: readonly Bar[]): void {
  console.log(
    `${config.symbol} ${config.timeframe}  local ${formatLocal(config.from)} → ` +
      `${config.to === undefined ? "last bar" : formatLocal(config.to)}  ` +
      `(UTC ${toTimeString(config.from)} → ${
        config.to === undefined ? "last bar" : toTimeString(config.to)
      })`,
  );
  console.log(
    `function=${config.functionId}` +
      (config.target !== undefined ? ` target=${config.target}` : "") +
      (config.entryCount !== undefined ? ` entryCount=${config.entryCount}` : "") +
      ` swingSpan=${config.swingSpan ?? 2}` +
      ` overlap=${overlapText(config.overlap)}` +
      ` bars=${bars.length}` +
      (bars.length > 0
        ? ` [${toTimeString(bars[0]!.time)} → ${toTimeString(bars.at(-1)!.time)}]`
        : ""),
  );
  console.log("");
}

function printTable(rows: readonly Row[]): void {
  const headers = [
    "#",
    "judges",
    "trades",
    "win",
    "loss",
    "open",
    "unfill",
    "skip",
    "inval",
    "winRate",
    "expR",
    "payoff",
  ];
  const body = rows.map((row, index) => [
    String(index + 1),
    row.name,
    row.error !== undefined ? "ERR" : String(row.count),
    row.error !== undefined ? "—" : String(row.wins),
    row.error !== undefined ? "—" : String(row.losses),
    row.error !== undefined ? "—" : String(row.open),
    row.error !== undefined ? "—" : String(row.unfilled),
    row.error !== undefined ? "—" : String(row.skipped),
    row.error !== undefined ? "—" : String(row.invalid),
    row.error !== undefined ? "—" : formatPercent(row.winRate),
    row.error !== undefined ? "—" : formatNumber(row.expectancy),
    row.error !== undefined ? "—" : formatNumber(row.avgPayoffRatio),
  ]);
  const widths = headers.map((header, column) => {
    let width = header.length;
    for (const line of body) width = Math.max(width, line[column]!.length);
    return Math.min(width, column === 1 ? 42 : 12);
  });
  const line = (cells: readonly string[]): string =>
    cells.map((cell, column) => {
      const text = cell.length > widths[column]! ? `${cell.slice(0, widths[column]! - 1)}…` : cell;
      return column === 0 || column === 1 ? text.padEnd(widths[column]!) : text.padStart(widths[column]!);
    }).join("  ");
  console.log(line(headers));
  console.log(widths.map((width) => "-".repeat(width)).join("  "));
  for (const row of body) console.log(line(row));
  const errors = rows.filter((row) => row.error !== undefined);
  if (errors.length > 0) {
    console.log("");
    for (const row of errors) console.log(`! ${row.name}: ${row.error}`);
  }
}

function resultRecord(run: RunOutcome, row: Row): Record<string, unknown> {
  const config = run.config;
  return {
    run_id: run.runId,
    run_at: run.runAt,
    case: run.label,
    symbol: config.symbol,
    timeframe: config.timeframe,
    from_local: formatLocal(config.from),
    to_local: config.to === undefined ? null : formatLocal(config.to),
    from_iso: toTimeString(config.from),
    to_iso: config.to === undefined ? null : toTimeString(config.to),
    function: config.functionId,
    target: config.target ?? null,
    entry_count: config.entryCount ?? null,
    swing_span: config.swingSpan ?? 2,
    fn_params: fnParamsText(config),
    overlap: overlapText(config.overlap),
    judge_set: row.name,
    judge_ids: row.judges.join(","),
    trades: row.error === undefined ? row.count : null,
    filled: row.filled,
    wins: row.wins,
    losses: row.losses,
    open: row.open,
    unfilled: row.unfilled,
    skipped: row.skipped,
    invalid: row.invalid,
    win_rate: row.winRate,
    expectancy_r: row.expectancy,
    payoff_ratio: row.avgPayoffRatio,
    error: row.error ?? null,
  };
}

function runRecord(run: RunOutcome): Record<string, unknown> {
  const config = run.config;
  return {
    run_id: run.runId,
    run_at: run.runAt,
    case: run.label,
    symbol: config.symbol,
    timeframe: config.timeframe,
    from_local: formatLocal(config.from),
    to_local: config.to === undefined ? null : formatLocal(config.to),
    from_iso: toTimeString(config.from),
    to_iso: config.to === undefined ? null : toTimeString(config.to),
    function: config.functionId,
    target: config.target ?? null,
    entry_count: config.entryCount ?? null,
    swing_span: config.swingSpan ?? 2,
    fn_params: fnParamsText(config),
    overlap: overlapText(config.overlap),
    bars: run.bars.count,
    bars_first: run.bars.first,
    bars_last: run.bars.last,
    source: run.bars.source,
    judge_sets: run.rows.length,
    trades_included: config.includeTrades ? "yes" : "no",
  };
}

function tradeRecords(run: RunOutcome): Record<string, unknown>[] {
  const config = run.config;
  const records: Record<string, unknown>[] = [];
  for (const row of run.rows) {
    for (const [index, trade] of (row.trades ?? []).entries()) {
      records.push({
        run_id: run.runId,
        run_at: run.runAt,
        case: run.label,
        symbol: config.symbol,
        timeframe: config.timeframe,
        function: config.functionId,
        target: config.target ?? null,
        judge_set: row.name,
        trade_no: index + 1,
        basis: trade.basis,
        direction: trade.direction,
        signal_time: trade.signalTime,
        entry_price: trade.entry,
        stop_price: trade.stop,
        target_price: trade.target,
        risk: trade.risk,
        reward: trade.reward,
        reward_risk: trade.rewardRisk,
        max_rr: trade.maxRewardRisk,
        outcome: trade.outcome,
        remaining: trade.remainingSize,
        active_stop: trade.activeStop,
        active_target: trade.activeTarget,
      });
    }
  }
  return records;
}

function configRecord(config: Config): Record<string, unknown> {
  return {
    symbol: config.symbol,
    timeframe: config.timeframe,
    from: config.from,
    to: config.to ?? null,
    fromIso: toTimeString(config.from),
    toIso: config.to === undefined ? null : toTimeString(config.to),
    fromLocal: formatLocal(config.from),
    toLocal: config.to === undefined ? null : formatLocal(config.to),
    functionId: config.functionId,
    target: config.target ?? null,
    entryCount: config.entryCount ?? null,
    swingSpan: config.swingSpan ?? 2,
    tickSize: config.tickSize ?? null,
    priceTolerance: config.priceTolerance ?? null,
    entrySwingSpan: config.entrySwingSpan ?? null,
    majorSwingSpan: config.majorSwingSpan ?? null,
    minRewardRisk: config.minRewardRisk ?? null,
    scaleOutAtR: config.scaleOutAtR ?? null,
    scaleOutFraction: config.scaleOutFraction ?? null,
    breakevenAtR: config.breakevenAtR ?? null,
    overlap: config.overlap,
    warmupBars: SCORE_WARMUP_BARS,
  };
}

function toReportJson(runs: readonly RunOutcome[]): unknown {
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    runs: runs.map((run) => ({
      runId: run.runId,
      runAt: run.runAt,
      label: run.label,
      config: configRecord(run.config),
      bars: run.bars,
      rows: run.rows,
    })),
    judgeLegend: SECOND_ENTRY_JUDGES.map((item) => ({
      id: item.id,
      code: JUDGE_CODES[item.id],
      label: item.label,
      role: JUDGE_ROLES[item.id],
    })),
  };
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvHeader(): string[] {
  return RESULT_COLUMNS.map((column) => column.key);
}

function csvLines(runs: readonly RunOutcome[]): string[] {
  const header = csvHeader();
  const lines: string[] = [];
  for (const run of runs) {
    for (const row of run.rows) {
      const record = resultRecord(run, row);
      lines.push(header.map((key) => csvCell(record[key])).join(","));
    }
  }
  return lines;
}

/** Deep-copy of the incoming runs, used to merge into an existing JSON file. */
function incomingRuns(payload: unknown): unknown[] {
  if (!isRecord(payload) || !Array.isArray(payload.runs)) {
    throw new Error("internal: json payload has no runs array");
  }
  return payload.runs;
}

async function writeJson(
  payload: unknown,
  outputPath: string,
  append: boolean,
): Promise<void> {
  await mkdir(path.dirname(outputPath), { recursive: true });
  const runs = incomingRuns(payload);
  let existing: unknown = null;
  if (append) {
    let text: string | null = null;
    try {
      text = await readFile(outputPath, "utf8");
    } catch {
      text = null;
    }
    if (text !== null && text.trim() !== "") {
      try {
        existing = JSON.parse(stripBom(text));
      } catch (err) {
        throw new Error(
          `--append: ${outputPath} is not valid JSON (${err instanceof Error ? err.message : String(err)})`,
        );
      }
    }
  }
  if (existing === null) {
    await writeFile(outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    return;
  }
  if (
    !isRecord(existing) ||
    existing.schemaVersion !== SCHEMA_VERSION ||
    !Array.isArray(existing.runs)
  ) {
    throw new Error(
      `--append: ${outputPath} was written by an older score CLI ` +
        `(expected schemaVersion ${SCHEMA_VERSION}); use a new file or drop --append`,
    );
  }
  const legend = isRecord(payload) ? payload.judgeLegend : undefined;
  const merged = {
    ...existing,
    generatedAt: new Date().toISOString(),
    runs: [...existing.runs, ...runs],
    ...(legend !== undefined ? { judgeLegend: legend } : {}),
  };
  await writeFile(outputPath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
}

async function writeCsv(
  runs: readonly RunOutcome[],
  outputPath: string,
  append: boolean,
): Promise<void> {
  await mkdir(path.dirname(outputPath), { recursive: true });
  const header = csvHeader();
  const lines = csvLines(runs);
  const body = lines.join("\r\n");

  let existing: string | null = null;
  if (append) {
    try {
      existing = await readFile(outputPath, "utf8");
    } catch {
      existing = null;
    }
  }
  if (existing !== null && existing.trim() !== "") {
    const firstLine = (existing.split(/\r?\n/, 1)[0] ?? "").replace(/^\ufeff/, "").trim();
    if (firstLine !== header.join(",")) {
      throw new Error(
        `--append: ${outputPath} has a different column layout; ` +
          `use a new file or drop --append`,
      );
    }
    const separator = existing.endsWith("\n") ? "" : "\r\n";
    await writeFile(outputPath, `${existing}${separator}${body}\r\n`, "utf8");
    return;
  }
  await writeFile(outputPath, `\ufeff${header.join(",")}\r\n${body}\r\n`, "utf8");
}

function columnsToRow(
  columns: readonly Column[],
  record: Record<string, unknown>,
): unknown[] {
  return columns.map((column) => {
    const value = record[column.key];
    return value === undefined ? null : value;
  });
}

function toXlsxPayload(runs: readonly RunOutcome[], append: boolean): unknown {
  const summaryRows: unknown[] = [];
  const runRows: unknown[] = [];
  const tradeRows: unknown[] = [];
  for (const run of runs) {
    runRows.push(columnsToRow(RUN_COLUMNS, runRecord(run)));
    for (const row of run.rows) {
      summaryRows.push(columnsToRow(RESULT_COLUMNS, resultRecord(run, row)));
    }
    for (const trade of tradeRecords(run)) {
      tradeRows.push(columnsToRow(TRADE_COLUMNS, trade));
    }
  }
  const legendRows = SECOND_ENTRY_JUDGES.map((item) => [
    JUDGE_CODES[item.id],
    item.id,
    item.label,
    JUDGE_ROLES[item.id],
  ]);
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    append,
    sheets: [
      {
        name: "Summary",
        title: `Score Assessment — ${runs.length} run(s)`,
        columns: RESULT_COLUMNS,
        rows: summaryRows,
      },
      { name: "Runs", title: "Runs", columns: RUN_COLUMNS, rows: runRows },
      { name: "Trades", title: "Trades", columns: TRADE_COLUMNS, rows: tradeRows },
      {
        name: "Judges",
        title: "Judge legend",
        columns: JUDGE_COLUMNS,
        rows: legendRows,
        once: true,
      },
    ],
  };
}

function pythonHelperPath(): string {
  return fileURLToPath(new URL("./score_xlsx.py", import.meta.url));
}

async function writeXlsx(
  payload: unknown,
  outputPath: string,
  python: PythonChoice,
): Promise<void> {
  await mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
  const tempDir = await mkdtemp(path.join(tmpdir(), "score-xlsx-"));
  const jsonPath = path.join(tempDir, "report.json");
  try {
    await writeFile(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    const helper = pythonHelperPath();
    const result = spawnSync(
      python.command,
      [...python.args, helper, jsonPath, outputPath],
      { stdio: "inherit" },
    );
    if (result.error !== undefined) {
      throw new Error(
        `failed to start Python (${python.label}): ${result.error.message}. ` +
          `Install openpyxl or pass --python <path>.`,
      );
    }
    if (result.status !== 0) {
      throw new Error(`Python Excel writer exited with code ${String(result.status)}`);
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

function runStamp(date: Date): string {
  const pad = (value: number, width = 2): string => String(value).padStart(width, "0");
  return (
    `R${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}` +
    `${pad(date.getMilliseconds(), 3)}`
  );
}

function autoLabel(config: {
  symbol: string;
  timeframe: string;
  from: number;
  to: number | undefined;
  functionId: string;
  target: string | undefined;
}): string {
  const range =
    config.to === undefined
      ? `${formatLocal(config.from)} → last bar`
      : `${formatLocal(config.from)} → ${formatLocal(config.to)}`;
  return (
    `${config.symbol} ${config.timeframe} ${range} ${config.functionId}` +
    (config.target === undefined ? "" : ` ${config.target}`)
  );
}

type CliDefaults = {
  symbol: string | undefined;
  timeframe: string;
  from: string | undefined;
  to: string | undefined;
  function: string;
  target: string | undefined;
  entryCount: string | undefined;
  swingSpan: string | undefined;
  tickSize: string | undefined;
  priceTolerance: string | undefined;
  entrySwingSpan: string | undefined;
  majorSwingSpan: string | undefined;
  overlap: string | undefined;
  judges: string[];
  judgeSetsFile: string | undefined;
  maxCombos: number | undefined;
  trades: boolean;
  baseUrl: string | undefined;
};

/** Functions whose classifier accepts `priceTolerance`. */
const LEVEL_FUNCTIONS: readonly ScoreFunctionId[] = [
  "measureBreakoutPullback",
  "measureWedge",
  "measureMajorTrendReversal",
  "measureDoubleTopBottom",
];

function caseError(message: string): Error {
  return new Error(message);
}

/** Prefix a case-building failure with its index when a batch is running. */
function withCasePrefix<T>(index: number, build: () => T): T {
  try {
    return build();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`case ${index + 1}: ${message}`);
  }
}

function judgesForCase(
  spec: CaseSpec,
  defaults: CliDefaults,
): Pick<Config, "judgeSpecs" | "judgeSetsFile" | "judgeSetsRaw"> {
  if (spec.judgeSets !== undefined) {
    const raw: ScoreJudgeId[][] = spec.judgeSets.map((ids) => {
      const ordered: ScoreJudgeId[] = [];
      for (const id of ids) {
        if (!isScoreJudgeId(id)) {
          throw caseError(`judgeSets: unknown judge ${JSON.stringify(id)}`);
        }
        ordered.push(id);
      }
      return ordered;
    });
    return { judgeSpecs: [], judgeSetsFile: undefined, judgeSetsRaw: raw };
  }
  if (spec.judges !== undefined) {
    const specs = Array.isArray(spec.judges) ? spec.judges : [spec.judges];
    return { judgeSpecs: specs, judgeSetsFile: undefined, judgeSetsRaw: undefined };
  }
  return {
    judgeSpecs: defaults.judges,
    judgeSetsFile: defaults.judgeSetsFile,
    judgeSetsRaw: undefined,
  };
}

/** Case field wins, then the top-level flag, then undefined. */
function rawOption(
  field: number | string | undefined,
  fallback: string | undefined,
): string | undefined {
  if (field !== undefined) return String(field);
  return fallback;
}

/**
 * Parse `tickSize` / `priceTolerance` / `entrySwingSpan` / `majorSwingSpan`
 * and reject knobs the chosen function does not read.
 */
function parseMeasureKnobs(
  functionId: ScoreFunctionId,
  spec: CaseSpec | undefined,
  defaults: CliDefaults,
): {
  tickSize: number | undefined;
  priceTolerance: number | undefined;
  entrySwingSpan: number | undefined;
  majorSwingSpan: number | undefined;
  minRewardRisk: number | undefined;
  scaleOutAtR: number | undefined;
  scaleOutFraction: number | undefined;
  breakevenAtR: number | undefined;
} {
  const tickSize = parsePositiveNumber(
    rawOption(spec?.tickSize, defaults.tickSize),
    "--tick-size",
  );
  const priceTolerance = parsePositiveNumber(
    rawOption(spec?.priceTolerance, defaults.priceTolerance),
    "--price-tolerance",
  );
  const entrySwingSpan = parseSpanOption(
    rawOption(spec?.entrySwingSpan, defaults.entrySwingSpan),
    "--entry-swing-span",
  );
  const majorSwingSpan = parseSpanOption(
    rawOption(spec?.majorSwingSpan, defaults.majorSwingSpan),
    "--major-swing-span",
  );
  if (priceTolerance !== undefined && !LEVEL_FUNCTIONS.includes(functionId)) {
    throw caseError(`--price-tolerance only applies to ${LEVEL_FUNCTIONS.join(", ")}`);
  }
  if (
    (entrySwingSpan !== undefined || majorSwingSpan !== undefined) &&
    functionId !== "measureSecondEntry"
  ) {
    throw caseError("--entry-swing-span/--major-swing-span only apply to measureSecondEntry");
  }
  const minRewardRisk = parseNonNegative(
    rawOption(spec?.minRewardRisk, undefined),
    "minRewardRisk",
  );
  const scaleOutAtR = parsePositiveNumber(
    rawOption(spec?.scaleOutAtR, undefined),
    "scaleOutAtR",
  );
  const scaleOutFraction = parseFraction(
    rawOption(spec?.scaleOutFraction, undefined),
    "scaleOutFraction",
  );
  const breakevenAtR = parsePositiveNumber(
    rawOption(spec?.breakevenAtR, undefined),
    "breakevenAtR",
  );
  if (minRewardRisk !== undefined && functionId !== "measureWedge") {
    throw caseError("minRewardRisk only applies to measureWedge");
  }
  if (
    (scaleOutAtR !== undefined || scaleOutFraction !== undefined) &&
    functionId !== "measureFailedBreakout"
  ) {
    throw caseError("scaleOutAtR/scaleOutFraction only apply to measureFailedBreakout");
  }
  if (scaleOutFraction !== undefined && scaleOutAtR === undefined) {
    throw caseError("scaleOutFraction requires scaleOutAtR");
  }
  if (breakevenAtR !== undefined && functionId !== "measureDoubleTopBottom") {
    throw caseError("breakevenAtR only applies to measureDoubleTopBottom");
  }
  return {
    tickSize,
    priceTolerance,
    entrySwingSpan,
    majorSwingSpan,
    minRewardRisk,
    scaleOutAtR,
    scaleOutFraction,
    breakevenAtR,
  };
}

function buildConfig(spec: CaseSpec, defaults: CliDefaults): Config {
  const symbol = (spec.symbol ?? defaults.symbol)?.trim();
  if (symbol === undefined || symbol === "") {
    throw caseError("missing symbol (set --symbol or add it to the case)");
  }
  const timeframeRaw = (spec.timeframe ?? defaults.timeframe).trim();
  if (!isTimeFrame(timeframeRaw)) {
    throw caseError(
      `timeframe must be one of: ${TIME_FRAMES.join(", ")} (got ${JSON.stringify(timeframeRaw)})`,
    );
  }
  const fromRaw = spec.from ?? defaults.from;
  if (fromRaw === undefined || fromRaw.trim() === "") {
    throw caseError("missing from (set --from or add it to the case)");
  }
  const from = parseTime(fromRaw, "--from");
  const toRaw = spec.to ?? defaults.to;
  const to =
    toRaw === undefined || toRaw.trim() === "" ? undefined : parseTime(toRaw, "--to");
  if (to !== undefined && to < from) throw caseError("--to is before --from");

  const functionRaw = (spec.function ?? defaults.function).trim();
  if (!isScoreFunctionId(functionRaw)) {
    throw caseError(
      `function must be one of: ${SCORE_FUNCTIONS.map((item) => item.id).join(", ")}`,
    );
  }
  const targetRaw = spec.target ?? defaults.target;
  const target = assertScoreTarget(
    functionRaw,
    targetRaw === undefined ? undefined : (targetRaw as TakeProfitName),
  );
  const entryCount = parseEntryCount(
    rawOption(spec.entryCount, defaults.entryCount),
    functionRaw,
  );
  const swingSpan = parseSwingSpan(rawOption(spec.swingSpan, defaults.swingSpan));
  const knobs = parseMeasureKnobs(functionRaw, spec, defaults);

  const overlap = normalizeOverlap(spec.overlap ?? defaults.overlap);
  const judges = judgesForCase(spec, defaults);
  const includeTrades = spec.trades ?? defaults.trades;
  const label =
    (spec.label ?? "").trim() ||
    autoLabel({ symbol, timeframe: timeframeRaw, from, to, functionId: functionRaw, target });

  return {
    label,
    symbol,
    timeframe: timeframeRaw,
    from,
    to,
    functionId: functionRaw,
    target,
    entryCount,
    overlap,
    swingSpan,
    tickSize: knobs.tickSize,
    priceTolerance: knobs.priceTolerance,
    entrySwingSpan: knobs.entrySwingSpan,
    majorSwingSpan: knobs.majorSwingSpan,
    minRewardRisk: knobs.minRewardRisk,
    scaleOutAtR: knobs.scaleOutAtR,
    scaleOutFraction: knobs.scaleOutFraction,
    breakevenAtR: knobs.breakevenAtR,
    baseUrl: defaults.baseUrl,
    includeTrades,
    maxCombos: defaults.maxCombos,
    ...judges,
  };
}

function assertCase(value: unknown, label: string): CaseSpec {
  if (!isRecord(value)) throw new Error(`${label}: expected an object`);
  const spec: CaseSpec = {};
  const allowed = new Set<string>(CASE_FIELDS);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new Error(
        `${label}: unknown field ${JSON.stringify(key)} (allowed: ${CASE_FIELDS.join(", ")})`,
      );
    }
  }
  for (const key of ["label", "symbol", "timeframe", "from", "to", "function", "target"] as const) {
    const item = value[key];
    if (item === undefined) continue;
    if (typeof item !== "string") throw new Error(`${label}: ${key} must be a string`);
    spec[key] = item;
  }
  for (const key of [
    "entryCount",
    "swingSpan",
    "tickSize",
    "priceTolerance",
    "entrySwingSpan",
    "majorSwingSpan",
    "minRewardRisk",
    "scaleOutAtR",
    "scaleOutFraction",
    "breakevenAtR",
  ] as const) {
    const item = value[key];
    if (item === undefined) continue;
    if (typeof item !== "number" && typeof item !== "string") {
      throw new Error(`${label}: ${key} must be a number or a string`);
    }
    spec[key] = item;
  }
  if (value.overlap !== undefined) {
    const item = value.overlap;
    if (typeof item === "string") {
      spec.overlap = item;
    } else if (isRecord(item)) {
      spec.overlap = {
        partial: Boolean(item.partial),
        nested: Boolean(item.nested),
        outer: Boolean(item.outer),
      };
    } else {
      throw new Error(`${label}: overlap must be a string or an object`);
    }
  }
  if (value.judges !== undefined) {
    const item = value.judges;
    if (typeof item === "string") {
      spec.judges = item;
    } else if (Array.isArray(item) && item.every((entry) => typeof entry === "string")) {
      spec.judges = item as string[];
    } else {
      throw new Error(`${label}: judges must be a string or an array of strings`);
    }
  }
  if (value.judgeSets !== undefined) {
    const item = value.judgeSets;
    if (
      !Array.isArray(item) ||
      !item.every(
        (entry) => Array.isArray(entry) && entry.every((id) => typeof id === "string"),
      )
    ) {
      throw new Error(`${label}: judgeSets must be an array of judge-id arrays`);
    }
    spec.judgeSets = item as string[][];
  }
  if (value.trades !== undefined) {
    if (typeof value.trades !== "boolean") {
      throw new Error(`${label}: trades must be a boolean`);
    }
    spec.trades = value.trades;
  }
  return spec;
}

async function readCaseSpecs(values: Record<string, unknown>): Promise<CaseSpec[]> {
  const specs: CaseSpec[] = [];
  const batchPath = stringValue(values, "batch");
  if (batchPath !== undefined) {
    let text: string;
    try {
      text = stripBom(await readFile(batchPath, "utf8"));
    } catch (err) {
      throw new Error(
        `--batch: cannot read ${batchPath} (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new Error(
        `${batchPath}: not valid JSON (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    const list = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.cases)
        ? parsed.cases
        : undefined;
    if (list === undefined) {
      throw new Error(`${batchPath}: expected an array of cases or {"cases": [...]}`);
    }
    if (list.length === 0) throw new Error(`${batchPath}: no cases`);
    for (let index = 0; index < list.length; index += 1) {
      specs.push(assertCase(list[index], `${batchPath} case ${index + 1}`));
    }
  }
  for (const inline of stringList(values, "case")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(inline);
    } catch (err) {
      throw new Error(
        `--case: not valid JSON (${err instanceof Error ? err.message : String(err)}): ${inline}\n` +
          `  hint: PowerShell strips the double quotes from inline JSON; ` +
          `write the cases to a file and use --batch <file> instead`,
      );
    }
    specs.push(assertCase(parsed, `--case ${specs.length + 1}`));
  }
  return specs;
}

let progressOpen = false;
let runStartedAt: number | null = null;

/** Write part of a progress line; the caller must finish it before another line. */
function progressAppend(text: string): void {
  process.stderr.write(text);
  progressOpen = true;
}

function progressEnd(): void {
  process.stderr.write("\n");
  progressOpen = false;
}

function progressClose(): void {
  if (!progressOpen) return;
  process.stderr.write("\n");
  progressOpen = false;
}

/**
 * Show the current set phase.
 * A terminal rewrites the open line. A redirected log keeps one line per step.
 */
function progressReplace(text: string): void {
  if (process.stderr.isTTY) {
    process.stderr.write(`\r${text}\x1b[K`);
    progressOpen = true;
    return;
  }
  if (progressOpen) progressEnd();
  progressAppend(text);
}

function progressLine(text: string): void {
  progressClose();
  process.stderr.write(`${text}\n`);
}

/** One-line case description for the progress log. */
function caseDetail(config: Config): string {
  const range =
    `${formatLocal(config.from)} → ` +
    (config.to === undefined ? "last bar" : formatLocal(config.to));
  const parts = [
    `${config.symbol} ${config.timeframe}`,
    range,
    `${config.functionId}${config.target === undefined ? "" : ` ${config.target}`}`,
    ...(config.entryCount !== undefined ? [`entryCount=${config.entryCount}`] : []),
    `swingSpan=${config.swingSpan ?? 2}`,
    `overlap=${overlapText(config.overlap)}`,
  ];
  const knobs = fnParamsText(config);
  if (knobs !== "—") parts.push(knobs);
  return parts.join(" · ");
}

/** Per-set counts shown when a set finishes, matching the result table names. */
function setSummary(row: Row): string {
  return (
    `trades=${row.count} filled=${row.filled} win=${row.wins} loss=${row.losses} ` +
    `open=${row.open} unfill=${row.unfilled} skip=${row.skipped} inval=${row.invalid} ` +
    `winRate=${formatPercent(row.winRate)} expR=${formatNumber(row.expectancy)} ` +
    `payoff=${formatNumber(row.avgPayoffRatio)}`
  );
}

function noBarsError(config: Config): Error {
  return new Error(
    `no bars loaded for ${config.symbol} ${config.timeframe}. Pull a fixture first: ` +
      `npm run pull-bars -- --symbol ${config.symbol} --timeframe ${config.timeframe} ` +
      `--from ${toTimeString(config.from)} --to ${toTimeString(config.to ?? config.from)}`,
  );
}

function parseJobs(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return hardwareParallelism();
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error("--jobs must be an integer >= 1");
  }
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < 1) {
    throw new Error("--jobs must be an integer >= 1");
  }
  return value;
}

type LoadedWindow = { bars: Bar[]; source: string; degraded: boolean };

type SetJob = {
  jobId: number;
  cacheKey: string;
  caseIndex: number;
  setIndex: number;
  config: Config;
  set: JudgeSet;
};

/**
 * Score every judge set on a worker pool. Rows stay in case/set order.
 * Console tables print in case order once earlier cases are done.
 */
async function runParallelPlans(input: {
  plans: RunPlan[];
  stamp: string;
  workerCount: number;
  consoleEnabled: boolean;
  runStarted: number;
}): Promise<RunOutcome[]> {
  const { plans, stamp, workerCount, consoleEnabled, runStarted } = input;
  const totalSets = plans.reduce((sum, plan) => sum + plan.sets.length, 0);
  const configByKey = new Map<string, Config>();
  const jobs: SetJob[] = [];
  for (let caseIndex = 0; caseIndex < plans.length; caseIndex += 1) {
    const plan = plans[caseIndex]!;
    const cacheKey = scoreWindowKey(plan.config);
    if (!configByKey.has(cacheKey)) configByKey.set(cacheKey, plan.config);
    for (let setIndex = 0; setIndex < plan.sets.length; setIndex += 1) {
      jobs.push({
        jobId: jobs.length,
        cacheKey,
        caseIndex,
        setIndex,
        config: plan.config,
        set: plan.sets[setIndex]!,
      });
    }
  }

  const caseRows: Row[][] = plans.map((plan) => new Array<Row>(plan.sets.length));
  const loadedByCase: Array<LoadedWindow | undefined> = plans.map(() => undefined);
  const caseStarted: Array<number | undefined> = plans.map(() => undefined);
  const caseRunAt: Array<string | undefined> = plans.map(() => undefined);
  const filled = plans.map(() => 0);
  let nextPrint = 0;
  let doneSets = 0;

  const flush = (): void => {
    while (nextPrint < plans.length && filled[nextPrint] === plans[nextPrint]!.sets.length) {
      const plan = plans[nextPrint]!;
      const loaded = loadedByCase[nextPrint];
      const rows = caseRows[nextPrint]!;
      if (loaded === undefined) return;
      caseRunAt[nextPrint] = new Date().toISOString();
      if (consoleEnabled) {
        printConfig(plan.config, loaded.bars);
        printTable(rows);
      }
      if (plans.length > 1) {
        const errors = rows.filter((row) => row.error !== undefined).length;
        const started = caseStarted[nextPrint] ?? runStarted;
        progressLine(
          `score: case ${nextPrint + 1}/${plans.length} done — ${plan.sets.length} set(s) in ` +
            `${formatDuration(performance.now() - started)}, ${errors} error(s)`,
        );
      }
      nextPrint += 1;
    }
  };

  const pool = new ScoreWorkerPool(workerCount);
  try {
    await runSetPool({
      jobs,
      concurrency: workerCount,
      load: async (key) => {
        const config = configByKey.get(key);
        if (config === undefined) throw new Error(`missing score window ${key}`);
        progressLine(`score: bars loading ${config.symbol} ${config.timeframe} ...`);
        const loadStarted = performance.now();
        const warmup = SCORE_WARMUP_BARS * timeframeSeconds(config.timeframe);
        const result = await loadBarsWithMeta(
          {
            symbol: config.symbol,
            timeframe: config.timeframe,
            from: Math.max(0, config.from - warmup),
            ...(config.to !== undefined ? { to: config.to } : {}),
          },
          config.baseUrl === undefined ? {} : { baseUrl: config.baseUrl },
        );
        if (result.data.length === 0) throw noBarsError(config);
        const loaded: LoadedWindow = {
          bars: result.data,
          source: result.source,
          degraded: result.meta.degraded === true,
        };
        progressLine(
          `score: bars ${config.symbol} ${config.timeframe} ${formatCount(result.data.length)} (` +
            `${loaded.source}${loaded.degraded ? ", degraded" : ""}, ` +
            `${formatDuration(performance.now() - loadStarted)})`,
        );
        return loaded;
      },
      run: async (job, loaded) => {
        if (caseStarted[job.caseIndex] === undefined) {
          caseStarted[job.caseIndex] = performance.now();
        }
        const started = performance.now();
        const row = await pool.run({
          jobId: job.jobId,
          cacheKey: job.cacheKey,
          bars: loaded.bars,
          config: toScoreSetConfig(job.config),
          set: job.set,
        });
        caseRows[job.caseIndex]![job.setIndex] = row;
        loadedByCase[job.caseIndex] = loaded;
        filled[job.caseIndex] = (filled[job.caseIndex] ?? 0) + 1;
        doneSets += 1;
        const eta = estimateEtaMs(performance.now() - runStarted, doneSets, totalSets);
        const timing = [
          formatDuration(performance.now() - started),
          formatProgressPercent(doneSets, totalSets),
          ...(eta === null ? [] : [`ETA ~${formatDuration(eta)}`]),
        ].join(" · ");
        const detail =
          row.error !== undefined
            ? `error: ${row.error} (${timing})`
            : `${setSummary(row)} (${timing})`;
        progressLine(
          `[${progressTag({
            caseIndex: job.caseIndex + 1,
            caseCount: plans.length,
            setIndex: job.setIndex + 1,
            setCount: plans[job.caseIndex]!.sets.length,
            runIndex: doneSets,
            runCount: totalSets,
          })}] ${job.set.name}  ${detail}`,
        );
        flush();
        return row;
      },
    });
  } finally {
    await pool.close();
  }

  return plans.map((plan, index) => {
    const loaded = loadedByCase[index];
    if (loaded === undefined) throw new Error(`missing bars for case ${index + 1}`);
    const bars = loaded.bars;
    return {
      runId: `${stamp}-${String(index + 1).padStart(2, "0")}`,
      runAt: caseRunAt[index] ?? new Date().toISOString(),
      label: plan.label,
      config: plan.config,
      bars: {
        count: bars.length,
        first: bars.length > 0 ? toTimeString(bars[0]!.time) : null,
        last: bars.length > 0 ? toTimeString(bars.at(-1)!.time) : null,
        source: loaded.source,
      },
      rows: caseRows[index]!,
    };
  });
}

async function main(): Promise<void> {
  // Pull MT5_BASE_URL (and friends) from `.env`; a real env var still wins.
  loadProjectEnv();
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      symbol: { type: "string" },
      timeframe: { type: "string", default: "M5" },
      from: { type: "string" },
      to: { type: "string" },
      function: { type: "string", default: "measureSecondEntry" },
      target: { type: "string" },
      "entry-count": { type: "string" },
      "swing-span": { type: "string" },
      "tick-size": { type: "string" },
      "price-tolerance": { type: "string" },
      "entry-swing-span": { type: "string" },
      "major-swing-span": { type: "string" },
      interactive: { type: "boolean", short: "i", default: false },
      batch: { type: "string" },
      case: { type: "string", multiple: true },
      judges: { type: "string", multiple: true },
      "judge-sets": { type: "string" },
      overlap: { type: "string" },
      out: { type: "string" },
      format: { type: "string" },
      append: { type: "boolean", default: false },
      trades: { type: "boolean", default: false },
      console: { type: "boolean", default: true },
      "no-console": { type: "boolean", default: false },
      quiet: { type: "boolean", default: false },
      "base-url": { type: "string" },
      python: { type: "string" },
      "max-combos": { type: "string" },
      jobs: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: false,
  });

  if (booleanValue(values, "help")) {
    printUsage();
    return;
  }

  const append = booleanValue(values, "append");
  let out = stringValue(values, "out");
  let format = out === undefined ? undefined : inferFormat(out, stringValue(values, "format"));
  if (append && out === undefined) {
    throw new Error("--append needs --out <file>");
  }

  const consoleEnabled =
    booleanValue(values, "console") &&
    !booleanValue(values, "no-console") &&
    !booleanValue(values, "quiet");
  const python = stringValue(values, "python");
  const requestedJobs = parseJobs(stringValue(values, "jobs"));

  const defaults: CliDefaults = {
    symbol: stringValue(values, "symbol")?.trim(),
    timeframe: stringValue(values, "timeframe") ?? "M5",
    from: stringValue(values, "from"),
    to: stringValue(values, "to"),
    function: stringValue(values, "function") ?? "measureSecondEntry",
    target: stringValue(values, "target"),
    entryCount: stringValue(values, "entry-count"),
    swingSpan: stringValue(values, "swing-span"),
    tickSize: stringValue(values, "tick-size"),
    priceTolerance: stringValue(values, "price-tolerance"),
    entrySwingSpan: stringValue(values, "entry-swing-span"),
    majorSwingSpan: stringValue(values, "major-swing-span"),
    overlap: stringValue(values, "overlap"),
    judges: stringList(values, "judges"),
    judgeSetsFile: stringValue(values, "judge-sets"),
    maxCombos: parseMaxCombos(stringValue(values, "max-combos")),
    trades: booleanValue(values, "trades"),
    baseUrl: stringValue(values, "base-url"),
  };

  const caseSpecs = await readCaseSpecs(values);
  const wantsInteractive = booleanValue(values, "interactive");
  if (wantsInteractive && caseSpecs.length > 0) {
    throw new Error("--batch/--case cannot be combined with --interactive");
  }
  const interactive =
    wantsInteractive ||
    (caseSpecs.length === 0 && (defaults.symbol === undefined || defaults.from === undefined));

  const plans: RunPlan[] = [];
  if (interactive) {
    if (!canPrompt()) {
      throw new Error(
        "交互模式需要终端（TTY）。请改用 --symbol/--from/--to 参数，或在终端中运行。",
      );
    }
    const promptDefaults: PromptDefaults = {
      ...(defaults.symbol !== undefined ? { symbol: defaults.symbol } : {}),
      ...(isTimeFrame(defaults.timeframe) ? { timeframe: defaults.timeframe } : {}),
      ...(defaults.from !== undefined ? { from: parseTime(defaults.from, "--from") } : {}),
      ...(defaults.to !== undefined ? { to: parseTime(defaults.to, "--to") } : {}),
      ...(isScoreFunctionId(defaults.function) ? { functionId: defaults.function } : {}),
      ...(defaults.target !== undefined ? { target: defaults.target as TakeProfitName } : {}),
      ...(defaults.entryCount !== undefined
        ? { entryCount: Number(defaults.entryCount) }
        : {}),
      ...(defaults.overlap !== undefined ? { overlap: parseOverlap(defaults.overlap) } : {}),
      ...(defaults.swingSpan !== undefined
        ? { swingSpan: parseSwingSpan(defaults.swingSpan) }
        : {}),
      ...(out !== undefined ? { out } : {}),
      ...(format !== undefined ? { format } : {}),
      includeTrades: defaults.trades,
    };
    const result = await promptScoreConfig(promptDefaults);
    if (result.output.kind === "file") {
      out = result.output.path;
      format = result.output.format;
    }
    const config: Config = {
      label: autoLabel({
        symbol: result.symbol,
        timeframe: result.timeframe,
        from: result.from,
        to: result.to,
        functionId: result.functionId,
        target: result.target,
      }),
      symbol: result.symbol,
      timeframe: result.timeframe,
      from: result.from,
      to: result.to,
      functionId: result.functionId,
      target: result.target,
      entryCount: result.entryCount,
      overlap: result.overlap,
      swingSpan: result.swingSpan,
      ...parseMeasureKnobs(result.functionId, undefined, defaults),
      baseUrl: defaults.baseUrl,
      includeTrades: result.includeTrades,
      maxCombos: undefined,
      judgeSpecs: [],
      judgeSetsFile: undefined,
      judgeSetsRaw: undefined,
    };
    const sets: JudgeSet[] = [
      {
        name: result.functionId === "measureSecondEntry" ? judgeLabel(result.judges) : "—",
        ids: result.judges,
      },
    ];
    plans.push({ label: config.label, config, sets });
  } else {
    const specs: CaseSpec[] = caseSpecs.length > 0 ? caseSpecs : [{}];
    for (let index = 0; index < specs.length; index += 1) {
      const spec = specs[index]!;
      const config =
        specs.length > 1
          ? withCasePrefix(index, () => buildConfig(spec, defaults))
          : buildConfig(spec, defaults);
      const sets = await resolveJudgeSets(config);
      plans.push({ label: config.label, config, sets });
    }
  }

  // Resolve the Excel interpreter before the (slow) scoring run, so a missing
  // Python/openpyxl fails fast instead of after every set has been scored.
  const xlsxPython = format === "xlsx" ? resolvePython({ explicit: python }) : undefined;
  if (xlsxPython !== undefined && xlsxPython.choice === null) {
    throw new Error(pythonFailureMessage(xlsxPython));
  }

  const stamp = runStamp(new Date());
  const runs: RunOutcome[] = [];
  const barCache = new Map<
    string,
    { bars: Bar[]; source: string; degraded: boolean }
  >();

  const totalSets = plans.reduce((sum, plan) => sum + plan.sets.length, 0);
  const workerCount = resolveWorkerCount(requestedJobs, totalSets);
  const runStarted = performance.now();
  runStartedAt = runStarted;
  let doneSets = 0;
  progressLine(
    `score: start ${formatLocal(Math.floor(Date.now() / 1000))} — ` +
      `${plans.length} case(s), ${totalSets} set(s)` +
      (workerCount > 1 ? `, jobs=${workerCount}` : ""),
  );

  if (workerCount > 1) {
    runs.push(
      ...(await runParallelPlans({
        plans,
        stamp,
        workerCount,
        consoleEnabled,
        runStarted,
      })),
    );
  }

  for (let index = 0; workerCount <= 1 && index < plans.length; index += 1) {
    const plan = plans[index]!;
    const config = plan.config;
    const caseStarted = performance.now();
    let caseErrors = 0;
    const labelPrefix = plan.label === autoLabel(config) ? "" : `${plan.label} · `;
    progressLine(
      `score: case ${index + 1}/${plans.length} — ${labelPrefix}${caseDetail(config)}`,
    );

    const cacheKey = scoreWindowKey(config);
    let loaded = barCache.get(cacheKey);
    const cached = loaded !== undefined;
    if (loaded === undefined) {
      progressAppend("score: bars loading ... ");
      const loadStarted = performance.now();
      const warmup = SCORE_WARMUP_BARS * timeframeSeconds(config.timeframe);
      const result = await loadBarsWithMeta(
        {
          symbol: config.symbol,
          timeframe: config.timeframe,
          from: Math.max(0, config.from - warmup),
          ...(config.to !== undefined ? { to: config.to } : {}),
        },
        config.baseUrl === undefined ? {} : { baseUrl: config.baseUrl },
      );
      const loadMs = performance.now() - loadStarted;
      loaded = {
        bars: result.data,
        source: result.source,
        degraded: result.meta.degraded === true,
      };
      barCache.set(cacheKey, loaded);
      progressAppend(
        `${formatCount(result.data.length)} (` +
          `${loaded.source}${loaded.degraded ? ", degraded" : ""}, ${formatDuration(loadMs)})`,
      );
      progressEnd();
    }
    const bars = loaded.bars;
    if (bars.length === 0) throw noBarsError(config);
    if (cached) progressLine(`score: bars ${formatCount(bars.length)} (cached)`);

    if (consoleEnabled) printConfig(config, bars);

    const rows: Row[] = [];
    for (let setIndex = 0; setIndex < plan.sets.length; setIndex += 1) {
      const set = plan.sets[setIndex]!;
      const started = performance.now();
      const prefix =
        `[${progressTag({
          caseIndex: index + 1,
          caseCount: plans.length,
          setIndex: setIndex + 1,
          setCount: plan.sets.length,
          runIndex: doneSets + 1,
          runCount: totalSets,
        })}] ${set.name} ... `;
      const row = scoreSet(bars, config, set, (progress) => {
        progressReplace(`${prefix}${formatSetPhase(progress)}`);
      });
      const phaseOpen = progressOpen;
      if (!phaseOpen) progressAppend(prefix);
      rows.push(row);
      const elapsed = performance.now() - started;
      doneSets += 1;
      const eta = estimateEtaMs(performance.now() - runStarted, doneSets, totalSets);
      const timing = [
        formatDuration(elapsed),
        formatProgressPercent(doneSets, totalSets),
        ...(eta === null ? [] : [`ETA ~${formatDuration(eta)}`]),
      ].join(" · ");
      const detail = row.error !== undefined
        ? `error: ${row.error} (${timing})`
        : `${setSummary(row)} (${timing})`;
      if (row.error !== undefined) caseErrors += 1;
      progressAppend(`${phaseOpen ? " " : ""}${detail}`);
      progressEnd();
    }

    if (consoleEnabled) printTable(rows);

    runs.push({
      runId: `${stamp}-${String(index + 1).padStart(2, "0")}`,
      runAt: new Date().toISOString(),
      label: plan.label,
      config,
      bars: {
        count: bars.length,
        first: bars.length > 0 ? toTimeString(bars[0]!.time) : null,
        last: bars.length > 0 ? toTimeString(bars.at(-1)!.time) : null,
        source: loaded.source,
      },
      rows,
    });

    if (plans.length > 1) {
      progressLine(
        `score: case ${index + 1}/${plans.length} done — ${plan.sets.length} set(s) in ` +
          `${formatDuration(performance.now() - caseStarted)}, ${caseErrors} error(s)`,
      );
    }
  }

  const errorCount = runs.reduce(
    (sum, run) => sum + run.rows.filter((row) => row.error !== undefined).length,
    0,
  );
  progressLine(
    `score: done — ${plans.length} case(s), ${totalSets} set(s) in ` +
      `${formatDuration(performance.now() - runStarted)}, ${errorCount} error(s)`,
  );

  if (out !== undefined && format !== undefined) {
    const outputPath = path.resolve(out);
    const resultRows = runs.reduce((total, run) => total + run.rows.length, 0);
    const tradeRows = runs.reduce(
      (total, run) =>
        total + run.rows.reduce((sum, row) => sum + (row.trades?.length ?? 0), 0),
      0,
    );
    progressLine(
      `score: writing ${format} -> ${outputPath} (${resultRows} result row(s), ` +
        `${tradeRows} trade row(s))`,
    );
    const writeStarted = performance.now();
    if (format === "json") {
      await writeJson(toReportJson(runs), outputPath, append);
      console.log(`\nWrote JSON -> ${outputPath}${append ? " (append)" : ""}`);
    } else if (format === "csv") {
      await writeCsv(runs, outputPath, append);
      console.log(`\nWrote CSV -> ${outputPath}${append ? " (append)" : ""}`);
    } else {
      const interpreter = xlsxPython?.choice;
      if (interpreter === undefined || interpreter === null) {
        throw new Error("xlsx export needs a Python interpreter with openpyxl");
      }
      progressLine(`score: xlsx via ${interpreter.label} -> ${interpreter.command}`);
      await writeXlsx(toXlsxPayload(runs, append), outputPath, interpreter);
      console.log(
        `\nWrote XLSX -> ${outputPath}${append ? " (append)" : ""} ` +
          `(${runs.length} run(s), ${resultRows} result row(s), ${tradeRows} trade row(s))`,
      );
    }
    progressLine(`score: wrote ${format} in ${formatDuration(performance.now() - writeStarted)}`);
  }

  const allRows = runs.flatMap((run) => run.rows);
  if (allRows.length > 0 && allRows.every((row) => row.error !== undefined)) {
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  progressClose();
  if (err instanceof PromptCancelledError) {
    console.error(err.message);
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  const elapsed =
    runStartedAt === null
      ? ""
      : ` (after ${formatDuration(performance.now() - runStartedAt)})`;
  console.error(`score: failed — ${message}${elapsed}`);
  process.exitCode = 1;
});
