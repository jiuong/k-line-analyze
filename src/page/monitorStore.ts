import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  MonitorJournalError,
  assertMonitorName,
  emptyMonitorJournal,
  parseMonitorBody,
  type MonitorJournalFile,
} from "./monitorJournal.js";

export const DEFAULT_MONITOR_STORE_ROOT = path.join("testdata", "monitor");

export function monitorJournalPath(
  symbol: string,
  timeframe: string,
  storeRoot: string = DEFAULT_MONITOR_STORE_ROOT,
): string {
  assertMonitorName(symbol, timeframe);
  const root = path.resolve(storeRoot);
  const file = path.join(root, `${symbol}_${timeframe}.json`);
  const relative = path.relative(root, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new MonitorJournalError(400, "journal path escapes the store");
  }
  return file;
}

export async function readMonitorJournal(
  symbol: string,
  timeframe: string,
  storeRoot: string = DEFAULT_MONITOR_STORE_ROOT,
): Promise<MonitorJournalFile> {
  const frame = assertMonitorName(symbol, timeframe);
  const file = monitorJournalPath(symbol, frame, storeRoot);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (err) {
    if (isNotFound(err)) return emptyMonitorJournal(symbol, frame);
    throw new MonitorJournalError(500, "journal could not be read");
  }
  try {
    return parseMonitorBody(JSON.parse(text) as unknown, symbol, frame);
  } catch (err) {
    const message = err instanceof Error ? err.message : "invalid journal";
    throw new MonitorJournalError(500, message);
  }
}

export async function writeMonitorJournal(
  journal: MonitorJournalFile,
  storeRoot: string = DEFAULT_MONITOR_STORE_ROOT,
): Promise<string> {
  const checked = parseMonitorBody(journal, journal.symbol, journal.timeframe);
  const file = monitorJournalPath(checked.symbol, checked.timeframe, storeRoot);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(checked, null, 2)}\n`, "utf8");
  await rename(temp, file);
  return file;
}

function isNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "ENOENT"
  );
}
