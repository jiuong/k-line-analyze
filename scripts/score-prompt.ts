import path from "node:path";
import { emitKeypressEvents } from "node:readline";
import { loadTradingCatalog } from "../src/page/tradingCatalog.js";
import {
  SCORE_FUNCTIONS,
  SECOND_ENTRY_JUDGES,
  type ScoreFunctionId,
  type ScoreJudgeId,
} from "../src/strategy/scoreCatalog.js";
import type { PatternOverlap } from "../src/strategy/scoreEntrySetups.js";
import { TIME_FRAMES, type TimeFrame } from "../src/types/bars.js";
import type { TakeProfitName } from "../src/utils/takeProfit.js";

export type PromptOutputFormat = "json" | "csv" | "xlsx";

export type PromptOutput =
  | { kind: "console" }
  | { kind: "file"; path: string; format: PromptOutputFormat };

export type PromptDefaults = {
  symbol?: string;
  timeframe?: TimeFrame;
  from?: number;
  to?: number;
  functionId?: ScoreFunctionId;
  target?: TakeProfitName;
  entryCount?: number;
  overlap?: PatternOverlap;
  swingSpan?: number;
  judges?: ScoreJudgeId[];
  out?: string;
  format?: PromptOutputFormat;
  includeTrades?: boolean;
};

export type PromptResult = {
  symbol: string;
  timeframe: TimeFrame;
  from: number;
  to: number;
  functionId: ScoreFunctionId;
  target?: TakeProfitName;
  entryCount?: number;
  overlap: PatternOverlap;
  swingSpan: number;
  judges: ScoreJudgeId[];
  output: PromptOutput;
  includeTrades: boolean;
};

export class PromptCancelledError extends Error {
  constructor() {
    super("已取消");
    this.name = "PromptCancelledError";
  }
}

type Option<T> = {
  label: string;
  value: T;
  hint?: string;
};

type KeyLike = {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  sequence?: string;
};

const CUSTOM_SYMBOL = "\u0000custom-symbol";
const HIDE_CURSOR = "\x1b[?25l";
const SHOW_CURSOR = "\x1b[?25h";
const CLEAR_LINE = "\x1b[2K";
const REVERSE = "\x1b[7m";
const RESET = "\x1b[0m";

const FALLBACK_SYMBOLS = [
  "XAUUSD",
  "XAGUSD",
  "EURUSD",
  "GBPUSD",
  "USDJPY",
  "AUDUSD",
  "USDCAD",
  "USDCHF",
  "NZDUSD",
  "BTCUSD",
  "ETHUSD",
  "US30",
  "NAS100",
  "SPX500",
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

export function canPrompt(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

let keypressReady = false;
let activeRestore: (() => void) | undefined;

process.on("SIGINT", () => {
  activeRestore?.();
  process.stdout.write(SHOW_CURSOR);
  process.exit(130);
});

function startKeys(handler: (str: string, key: KeyLike) => void): () => void {
  const stdin = process.stdin;
  if (!keypressReady) {
    emitKeypressEvents(stdin);
    keypressReady = true;
  }
  const wasRaw = Boolean((stdin as { isRaw?: boolean }).isRaw);
  stdin.setRawMode?.(true);
  stdin.resume();
  stdin.on("keypress", handler);
  let closed = false;
  const restore = () => {
    if (closed) return;
    closed = true;
    stdin.off("keypress", handler);
    if (!wasRaw) stdin.setRawMode?.(false);
    stdin.pause();
    if (activeRestore === restore) activeRestore = undefined;
  };
  activeRestore = restore;
  return restore;
}

class BlockRenderer {
  private lines = 0;
  private open = false;

  render(lines: readonly string[]): void {
    if (!this.open) {
      process.stdout.write(HIDE_CURSOR);
      this.open = true;
    }
    if (this.lines > 0) {
      process.stdout.write(`\x1b[${this.lines}A`);
      for (let index = 0; index < this.lines; index += 1) {
        process.stdout.write(`${CLEAR_LINE}\n`);
      }
      process.stdout.write(`\x1b[${this.lines}A`);
    }
    // Clear each line before writing it. `2K` erases the whole line; writing it
    // after the text would erase the menu in a real terminal.
    process.stdout.write(lines.map((line) => `${CLEAR_LINE}${line}`).join("\n") + "\n");
    this.lines = lines.length;
  }

  commit(): void {
    if (!this.open) return;
    process.stdout.write(SHOW_CURSOR);
    this.open = false;
    this.lines = 0;
  }

  cancel(): void {
    if (!this.open) return;
    process.stdout.write(`\x1b[${this.lines}A`);
    for (let index = 0; index < this.lines; index += 1) {
      process.stdout.write(`${CLEAR_LINE}\n`);
    }
    process.stdout.write(`\x1b[${this.lines}A`);
    process.stdout.write(SHOW_CURSOR);
    this.open = false;
    this.lines = 0;
  }
}

function isReturn(key: KeyLike, str: string): boolean {
  return key.name === "return" || key.name === "enter" || str === "\r" || str === "\n";
}

function isEscape(key: KeyLike): boolean {
  return key.name === "escape";
}

function isCancel(key: KeyLike): boolean {
  return Boolean(key.ctrl && key.name === "c");
}

function indexOfValue<T>(options: readonly Option<T>[], value: T | undefined): number {
  if (value === undefined) return 0;
  const index = options.findIndex((option) => option.value === value);
  return index < 0 ? 0 : index;
}

function optionsWindow<T>(
  title: string,
  options: readonly Option<T>[],
  index: number,
  extra: readonly string[],
  visible = 12,
): string[] {
  const start = Math.max(
    0,
    Math.min(index - Math.floor(visible / 2), Math.max(0, options.length - visible)),
  );
  const lines = [title];
  if (start > 0) lines.push("  ↑");
  for (let item = start; item < Math.min(options.length, start + visible); item += 1) {
    const marker = item === index ? "❯" : " ";
    lines.push(`${marker} ${options[item]!.label}`);
  }
  if (start + visible < options.length) lines.push("  ↓");
  lines.push(...extra);
  return lines;
}

async function select<T>(
  title: string,
  options: readonly Option<T>[],
  initialIndex = 0,
  extra: readonly string[] = [],
): Promise<T> {
  if (options.length === 0) throw new Error("select: no options");
  const startIndex = Math.max(0, Math.min(initialIndex, options.length - 1));
  return new Promise<T>((resolve, reject) => {
    let index = startIndex;
    const block = new BlockRenderer();
    const render = () => block.render(optionsWindow(title, options, index, extra));
    const cleanup = startKeys((str, key) => {
      if (key.name === "up") {
        index = (index - 1 + options.length) % options.length;
        render();
      } else if (key.name === "down") {
        index = (index + 1) % options.length;
        render();
      } else if (key.name === "home") {
        index = 0;
        render();
      } else if (key.name === "end") {
        index = options.length - 1;
        render();
      } else if (isReturn(key, str)) {
        cleanup();
        block.commit();
        resolve(options[index]!.value);
      } else if (isEscape(key) || isCancel(key)) {
        cleanup();
        block.cancel();
        reject(new PromptCancelledError());
      }
    });
    render();
  });
}

async function multiSelect<T>(
  title: string,
  options: readonly Option<T>[],
  initiallySelected: readonly number[],
  extra: readonly string[] = [],
): Promise<T[]> {
  if (options.length === 0) return [];
  return new Promise<T[]>((resolve, reject) => {
    let index = 0;
    const selected = new Set(initiallySelected.filter((item) => item >= 0 && item < options.length));
    const block = new BlockRenderer();
    const render = () => {
      const lines: string[] = [title];
      const start = Math.max(
        0,
        Math.min(index - Math.floor(10 / 2), Math.max(0, options.length - 10)),
      );
      if (start > 0) lines.push("  ↑");
      for (let item = start; item < Math.min(options.length, start + 10); item += 1) {
        const cursor = item === index ? "❯" : " ";
        const mark = selected.has(item) ? "[x]" : "[ ]";
        lines.push(`${cursor} ${mark} ${options[item]!.label}`);
      }
      if (start + 10 < options.length) lines.push("  ↓");
      lines.push(`已选 ${selected.size}/${options.length}`);
      lines.push(...extra);
      block.render(lines);
    };
    const cleanup = startKeys((str, key) => {
      if (key.name === "up") {
        index = (index - 1 + options.length) % options.length;
        render();
      } else if (key.name === "down") {
        index = (index + 1) % options.length;
        render();
      } else if (key.name === "space" || str === " ") {
        if (selected.has(index)) selected.delete(index);
        else selected.add(index);
        render();
      } else if (key.name === "a" || str === "a") {
        options.forEach((_, item) => selected.add(item));
        render();
      } else if (key.name === "n" || str === "n") {
        selected.clear();
        render();
      } else if (isReturn(key, str)) {
        cleanup();
        block.commit();
        resolve(options.filter((_, item) => selected.has(item)).map((option) => option.value));
      } else if (isEscape(key) || isCancel(key)) {
        cleanup();
        block.cancel();
        reject(new PromptCancelledError());
      }
    });
    render();
  });
}

async function textInput(
  title: string,
  initial: string,
  validate: (value: string) => string | undefined,
  extra: readonly string[] = [],
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let value = initial;
    let error = "";
    const block = new BlockRenderer();
    const render = () => {
      block.render([
        title,
        `> ${value}▌`,
        error ? `! ${error}` : "",
        ...extra,
      ]);
    };
    const cleanup = startKeys((str, key) => {
      if (isReturn(key, str)) {
        const trimmed = value.trim().replace(/^["']|["']$/g, "");
        const message = validate(trimmed);
        if (message !== undefined) {
          error = message;
          render();
          return;
        }
        cleanup();
        block.commit();
        resolve(trimmed);
        return;
      }
      if (isEscape(key) || isCancel(key)) {
        cleanup();
        block.cancel();
        reject(new PromptCancelledError());
        return;
      }
      if (key.ctrl && key.name === "u") {
        value = "";
        error = "";
        render();
        return;
      }
      if (key.name === "backspace" || str === "\x7f") {
        value = value.slice(0, -1);
        error = "";
        render();
        return;
      }
      if (typeof str === "string" && str.length > 0 && !key.ctrl && !key.meta) {
        const printable = [...str].filter((char) => char >= " " && char !== "\x7f").join("");
        if (printable.length > 0) {
          value += printable;
          error = "";
          render();
        }
      }
    });
    render();
  });
}

type DateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function partsFromUnix(unix: number): DateParts {
  const date = new Date(unix * 1000);
  date.setSeconds(0, 0);
  date.setMinutes(Math.round(date.getMinutes() / 15) * 15);
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
  };
}

function partsToUnix(parts: DateParts): number {
  return Math.floor(
    new Date(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      0,
      0,
    ).getTime() / 1000,
  );
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function clampDay(parts: DateParts): void {
  parts.day = Math.max(1, Math.min(parts.day, daysInMonth(parts.year, parts.month)));
}

function adjustDate(parts: DateParts, field: number, delta: number): void {
  if (field === 0) {
    parts.year = Math.max(2000, Math.min(2100, parts.year + delta));
  } else if (field === 1) {
    let month = parts.month + delta;
    if (month < 1) {
      month = 12;
      parts.year -= 1;
    }
    if (month > 12) {
      month = 1;
      parts.year += 1;
    }
    parts.year = Math.max(2000, Math.min(2100, parts.year));
    parts.month = month;
  } else if (field === 2) {
    parts.day += delta;
  } else if (field === 3) {
    parts.hour = (parts.hour + delta + 24) % 24;
  } else {
    parts.minute = (parts.minute + delta * 15 + 60) % 60;
  }
  clampDay(parts);
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

function dateLine(parts: DateParts, field: number): string {
  const segments = [
    { text: pad(parts.year, 4), width: 4 },
    { text: "-", width: 0 },
    { text: pad(parts.month, 2), width: 2 },
    { text: "-", width: 0 },
    { text: pad(parts.day, 2), width: 2 },
    { text: " ", width: 0 },
    { text: pad(parts.hour, 2), width: 2 },
    { text: ":", width: 0 },
    { text: pad(parts.minute, 2), width: 2 },
  ];
  const fieldIndexes = [0, 2, 4, 6, 8];
  return segments
    .map((segment, index) => {
      if (segment.width === 0) return segment.text;
      const active = fieldIndexes[field] === index;
      return active ? `${REVERSE}${segment.text}${RESET}` : segment.text;
    })
    .join("");
}

async function pickDateTime(title: string, initialUnix: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const parts = partsFromUnix(initialUnix);
    let field = 0;
    const block = new BlockRenderer();
    const weekday = () =>
      new Intl.DateTimeFormat("zh-CN", { weekday: "long" }).format(
        new Date(parts.year, parts.month - 1, parts.day),
      );
    const render = () => {
      const unix = partsToUnix(parts);
      block.render([
        title,
        dateLine(parts, field),
        `本地 ${parts.year}-${pad(parts.month, 2)}-${pad(parts.day, 2)} ${pad(parts.hour, 2)}:${pad(parts.minute, 2)}  ${weekday()}`,
        `UTC  ${new Date(unix * 1000).toISOString()}`,
        "←/→ 选字段 · ↑/↓ 调整 · Enter 确认 · Esc 取消",
      ]);
    };
    const cleanup = startKeys((str, key) => {
      if (key.name === "left") {
        field = (field + 4) % 5;
        render();
      } else if (key.name === "right" || key.name === "tab") {
        field = (field + 1) % 5;
        render();
      } else if (key.name === "up") {
        adjustDate(parts, field, 1);
        render();
      } else if (key.name === "down") {
        adjustDate(parts, field, -1);
        render();
      } else if (key.name === "pageup") {
        parts.day += 7;
        clampDay(parts);
        render();
      } else if (key.name === "pagedown") {
        parts.day -= 7;
        clampDay(parts);
        render();
      } else if (isReturn(key, str)) {
        cleanup();
        block.commit();
        resolve(partsToUnix(parts));
      } else if (isEscape(key) || isCancel(key)) {
        cleanup();
        block.cancel();
        reject(new PromptCancelledError());
      }
    });
    render();
  });
}

function localStamp(unix: number): string {
  const date = new Date(unix * 1000);
  return `${pad(date.getFullYear(), 4)}${pad(date.getMonth() + 1, 2)}${pad(date.getDate(), 2)}_${pad(date.getHours(), 2)}${pad(date.getMinutes(), 2)}`;
}

function defaultRange(): { from: number; to: number } {
  const date = new Date();
  date.setSeconds(0, 0);
  date.setMinutes(Math.floor(date.getMinutes() / 15) * 15);
  const to = Math.floor(date.getTime() / 1000);
  return { from: to - 7 * 24 * 60 * 60, to };
}

async function loadWizardOptions(defaults: PromptDefaults): Promise<{
  symbols: Option<string>[];
  timeframes: Option<TimeFrame>[];
}> {
  let symbols: Option<string>[] = [];
  let timeframes: Option<TimeFrame>[] = [];
  try {
    // Explicit path keeps the sibling catalog working from the compiled
    // `.score-dist` copy as well as from `tsx`.
    const catalogPath = path.resolve(
      process.cwd(),
      "..",
      "trading-playback",
      "config",
      "trading.json",
    );
    const catalog = await loadTradingCatalog(catalogPath);
    symbols = catalog.symbols.map((item) => ({
      label: `${item.code}  ${item.label}`,
      value: item.code,
    }));
    timeframes = catalog.timeframes
      .filter((item): item is { code: TimeFrame; label: string } => {
        return (TIME_FRAMES as readonly string[]).includes(item.code);
      })
      .map((item) => ({ label: `${item.code}  ${item.label}`, value: item.code }));
  } catch {
    // The catalog is a sibling checkout. A standalone CLI can still work.
  }
  if (symbols.length === 0) {
    symbols = FALLBACK_SYMBOLS.map((symbol) => ({ label: symbol, value: symbol }));
  }
  if (timeframes.length === 0) {
    timeframes = TIME_FRAMES.map((timeframe) => ({ label: timeframe, value: timeframe }));
  }
  if (defaults.symbol !== undefined && !symbols.some((item) => item.value === defaults.symbol)) {
    symbols = [{ label: `${defaults.symbol}  (当前)`, value: defaults.symbol }, ...symbols];
  }
  if (
    defaults.timeframe !== undefined &&
    !timeframes.some((item) => item.value === defaults.timeframe)
  ) {
    timeframes = [
      { label: `${defaults.timeframe}  (当前)`, value: defaults.timeframe },
      ...timeframes,
    ];
  }
  symbols = [...symbols, { label: "自定义输入…", value: CUSTOM_SYMBOL }];
  return { symbols, timeframes };
}

function outputDefaults(defaults: PromptDefaults): {
  kind: PromptOutputFormat | "console";
  path?: string;
} {
  if (defaults.out === undefined) {
    return { kind: defaults.format ?? "console" };
  }
  const ext = defaults.out.toLowerCase().endsWith(".xlsx")
    ? "xlsx"
    : defaults.out.toLowerCase().endsWith(".json")
      ? "json"
      : defaults.out.toLowerCase().endsWith(".csv")
        ? "csv"
        : defaults.format ?? "console";
  return { kind: ext, path: defaults.out };
}

function normalizeOutputPath(value: string, format: PromptOutputFormat): string {
  const trimmed = value.trim();
  const ext = trimmed.toLowerCase().endsWith(`.${format}`)
    ? ""
    : `.${format}`;
  return `${trimmed}${ext}`;
}

function judgeText(ids: readonly ScoreJudgeId[]): string {
  if (ids.length === 0) return "无";
  if (ids.length === SECOND_ENTRY_JUDGES.length) return "全部 9 个";
  const wanted = new Set(ids);
  return SECOND_ENTRY_JUDGES.filter((item) => wanted.has(item.id))
    .map((item) => `${JUDGE_CODES[item.id]}`)
    .join("+");
}

export async function promptScoreConfig(defaults: PromptDefaults): Promise<PromptResult> {
  if (!canPrompt()) {
    throw new Error(
      "交互模式需要终端（TTY）。请改用 --symbol/--from/--to 参数，或在终端中运行。",
    );
  }

  const { symbols, timeframes } = await loadWizardOptions(defaults);
  console.log("交互式考核向导：↑/↓ 选择，←/→ 选日期字段，Enter 确认，Esc 取消\n");
  let symbol = "";
  const symbolChoice = await select(
    "选择品种（↑/↓，Enter 确认）",
    symbols,
    indexOfValue(symbols, defaults.symbol),
  );
  if (symbolChoice === CUSTOM_SYMBOL) {
    symbol = await textInput(
      "输入品种代码",
      defaults.symbol ?? "",
      (value) => {
        if (value === "") return "品种不能为空";
        if (!/^[A-Za-z0-9._+\-]+$/.test(value)) return "只允许字母、数字、. _ + -";
        return undefined;
      },
      ["例如 XAUUSD、EURUSD、BTCUSD"],
    );
  } else {
    symbol = symbolChoice;
  }

  const timeframe = await select(
    "选择周期（↑/↓，Enter 确认）",
    timeframes,
    indexOfValue(timeframes, defaults.timeframe ?? "M5"),
  );

  const defaultSpan = defaultRange();
  const from = await pickDateTime(
    "开始时间（本地时区）",
    defaults.from ?? defaultSpan.from,
  );
  let to = await pickDateTime(
    "结束时间（本地时区）",
    defaults.to ?? Math.max(defaultSpan.to, from + 60 * 60),
  );
  while (to <= from) {
    console.log("\n结束时间必须晚于开始时间。\n");
    to = await pickDateTime("结束时间（本地时区）", from + 60 * 60);
  }

  const functions: Option<ScoreFunctionId>[] = SCORE_FUNCTIONS.map((item) => ({
    label: `${item.label}  (${item.id})`,
    value: item.id,
  }));
  const functionId = await select(
    "选择形态分析函数（↑/↓，Enter 确认）",
    functions,
    indexOfValue(functions, defaults.functionId),
  );
  const functionSpec = SCORE_FUNCTIONS.find((item) => item.id === functionId)!;

  let target: TakeProfitName | undefined;
  if (functionSpec.targets.length > 0) {
    const targets: Option<TakeProfitName>[] = functionSpec.targets.map((item) => ({
      label: item,
      value: item,
    }));
    target = await select(
      `选择 ${functionSpec.label} 止盈档`,
      targets,
      indexOfValue(targets, defaults.target ?? "TP1"),
    );
  }

  let entryCount: number | undefined;
  if (functionId === "measureSecondEntry") {
    const counts: Option<number>[] = [
      { label: "1  (H1/L1)", value: 1 },
      { label: "2  (H2/L2，默认)", value: 2 },
      { label: "3  (H3/L3)", value: 3 },
    ];
    entryCount = await select(
      "Second entry 次数",
      counts,
      indexOfValue(counts, defaults.entryCount ?? 2),
    );
  }

  const spans: Option<number>[] = [1, 2, 3, 4].map((value) => ({
    label: value === 2 ? "2  (默认)" : String(value),
    value,
  }));
  const swingSpan = await select(
    "Swing span（主摆动，默认 2）",
    spans,
    indexOfValue(spans, defaults.swingSpan ?? 2),
  );

  const overlapOptions: Option<keyof PatternOverlap>[] = [
    { label: "部分重叠 (partial)", value: "partial" },
    { label: "内嵌 (nested)", value: "nested" },
    { label: "外包 (outer)", value: "outer" },
  ];
  const overlapInitial = overlapOptions
    .map((option, index) => (defaults.overlap?.[option.value] ? index : -1))
    .filter((index) => index >= 0);
  const selectedOverlap = await multiSelect(
    "重叠规则（可多选，默认全不选）",
    overlapOptions,
    overlapInitial,
    ["Space 勾选 · A 全选 · N 清空 · Enter 确认"],
  );
  const overlap: PatternOverlap = {
    partial: selectedOverlap.includes("partial"),
    nested: selectedOverlap.includes("nested"),
    outer: selectedOverlap.includes("outer"),
  };

  let judges: ScoreJudgeId[] = [];
  if (functionId === "measureSecondEntry") {
    const judgeOptions: Option<ScoreJudgeId>[] = SECOND_ENTRY_JUDGES.map((item) => ({
      label: `${JUDGE_CODES[item.id]}  ${item.label}  ${item.id}`,
      value: item.id,
    }));
    const initialJudges =
      defaults.judges === undefined
        ? judgeOptions.map((_, index) => index)
        : defaults.judges
            .map((id) => judgeOptions.findIndex((option) => option.value === id))
            .filter((index) => index >= 0);
    judges = await multiSelect(
      "Judge 函数（可多选，默认全选）",
      judgeOptions,
      initialJudges,
      ["Space 勾选 · A 全选 · N 清空 · Enter 确认"],
    );
  }

  const defaultsOutput = outputDefaults(defaults);
  const outputChoices: Option<PromptOutputFormat | "console">[] = [
    { label: "控制台（不写文件）", value: "console" },
    { label: "Excel (.xlsx)", value: "xlsx" },
    { label: "JSON (.json)", value: "json" },
    { label: "CSV (.csv)", value: "csv" },
  ];
  const outputKind = await select(
    "输出方式",
    outputChoices,
    indexOfValue(outputChoices, defaultsOutput.kind),
  );

  let output: PromptOutput = { kind: "console" };
  let includeTrades = false;
  if (outputKind !== "console") {
    const format = outputKind;
    const defaultPath =
      defaultsOutput.path ??
      `reports/${symbol}_${timeframe}_${localStamp(from)}_${localStamp(to)}.${format}`;
    // Do not name this `path`: it would shadow the `node:path` import in TDZ
    // while the validator below calls `path.extname` during the prompt.
    const outputPath = await textInput(
      `输出 ${format.toUpperCase()} 文件路径`,
      defaultPath,
      (value) => {
        if (value === "") return "路径不能为空";
        const ext = path.extname(value).toLowerCase();
        if (ext === "") return undefined;
        if (ext !== `.${format}`) return `扩展名应为 .${format}`;
        return undefined;
      },
      ["Enter 确认 · Esc 取消"],
    );
    output = { kind: "file", path: normalizeOutputPath(outputPath, format), format };
    if (format !== "csv") {
      includeTrades = await select(
        "是否包含逐笔明细？",
        [
          { label: "是", value: true },
          { label: "否", value: false },
        ],
        defaults.includeTrades === false ? 1 : 0,
      );
    }
  }

  console.log("");
  console.log("================ 考核配置 ================");
  console.log(`品种        ${symbol}`);
  console.log(`周期        ${timeframe}`);
  console.log(
    `开始        ${new Date(from * 1000).toLocaleString("zh-CN", { hour12: false })}  ` +
      `(${new Date(from * 1000).toISOString()})`,
  );
  console.log(
    `结束        ${new Date(to * 1000).toLocaleString("zh-CN", { hour12: false })}  ` +
      `(${new Date(to * 1000).toISOString()})`,
  );
  console.log(`函数        ${functionSpec.label}  (${functionId})`);
  if (target !== undefined) console.log(`止盈        ${target}`);
  if (entryCount !== undefined) console.log(`次数        ${entryCount}`);
  console.log(`Swing span  ${swingSpan}`);
  console.log(
    `重叠        ${[
      overlap.partial ? "partial" : "",
      overlap.nested ? "nested" : "",
      overlap.outer ? "outer" : "",
    ].filter(Boolean).join(",") || "无"}`,
  );
  if (functionId === "measureSecondEntry") console.log(`Judges      ${judgeText(judges)}`);
  console.log(`输出        ${output.kind === "console" ? "控制台" : output.path}`);
  if (output.kind === "file") console.log(`逐笔明细    ${includeTrades ? "是" : "否"}`);
  console.log("==========================================");
  console.log("");

  const confirmed = await select(
    "确认开始考核？",
    [
      { label: "开始考核", value: true },
      { label: "取消", value: false },
    ],
    0,
  );
  if (!confirmed) throw new PromptCancelledError();

  return {
    symbol,
    timeframe,
    from,
    to,
    functionId,
    ...(target !== undefined ? { target } : {}),
    ...(entryCount !== undefined ? { entryCount } : {}),
    overlap,
    swingSpan,
    judges,
    output,
    includeTrades,
  };
}
