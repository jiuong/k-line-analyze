/**
 * Choose a Python interpreter that is able to run `score_xlsx.py` (needs openpyxl).
 *
 * Precedence:
 *   1. `--python <exe>`   (explicit; never overridden)
 *   2. `PYTHON` env var   (explicit; never overridden)
 *   3. `python` / `python3` on PATH
 *   4. `py -3` (Windows launcher)
 *   5. the Python bundled with DSH: `$DSH_HOME/dsh-runtimes/<runtime>/dependencies/python`
 *      (also `~/.dsh/dsh-runtimes`, because DSH_HOME only exists in DSH shells)
 *
 * Automatic candidates must import openpyxl, so a bare interpreter (or the
 * Microsoft Store alias that only opens the Store) is skipped instead of
 * failing halfway through an export. An explicit choice is reported as-is.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export type PythonProbeResult = {
  /** Exit status when the process ran; `null` when it could not start. */
  status: number | null;
  /** Node error code such as `ENOENT`, or `ETIMEDOUT` when the probe hung. */
  errorCode?: string;
};

export type PythonProbe = (command: string, args: readonly string[]) => PythonProbeResult;

export type PythonOrigin = "explicit" | "env" | "path" | "launcher" | "dsh";

export type PythonCandidate = {
  command: string;
  /** Leading args, e.g. `["-3"]` for the Windows `py` launcher. */
  args: string[];
  origin: PythonOrigin;
  /** Human readable name used in logs and error messages. */
  label: string;
};

export type PythonChoice = PythonCandidate & { openpyxl: boolean };

export type PythonTrial = {
  label: string;
  reason: string;
  /** Interpreter path, kept so the failure message can suggest `pip install`. */
  command: string;
};

export type PythonResolution = {
  /** `null` when every candidate was rejected. */
  choice: PythonChoice | null;
  tried: PythonTrial[];
  /** `--python`/`PYTHON` was given, so failures are reported instead of retried. */
  pinned: boolean;
};

export type ResolvePythonOptions = {
  /** `--python` value. */
  explicit?: string | undefined;
  env?: NodeJS.ProcessEnv;
  probe?: PythonProbe;
  platform?: NodeJS.Platform;
  /** Pin the DSH install dir; defaults to `$DSH_HOME` plus `~/.dsh`. */
  dshHome?: string | undefined;
};

const RUN_CHECK = "import sys";
const STORE_CHECK = "import openpyxl";

/** Exit code the Microsoft Store app-execution alias returns. */
const STORE_ALIAS_STATUS = 9009;

const DEFAULT_PROBE_TIMEOUT_MS = 20_000;

/**
 * Probe by exit status only. `stdio: "ignore"` keeps this working in sandboxes
 * that refuse piped stdio, and the status is all we need to know.
 */
export const defaultPythonProbe: PythonProbe = (command, args) => {
  const result = spawnSync(command, [...args], {
    stdio: "ignore",
    timeout: DEFAULT_PROBE_TIMEOUT_MS,
    windowsHide: true,
  });
  if (result.error !== undefined) {
    const errorCode = (result.error as NodeJS.ErrnoException).code ?? "UNKNOWN";
    return { status: null, errorCode };
  }
  return { status: result.status };
};

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed !== "" ? trimmed : undefined;
}

function dedupeKey(candidate: PythonCandidate, platform: NodeJS.Platform): string {
  const command = platform === "win32" ? candidate.command.toLowerCase() : candidate.command;
  return `${command}\u0000${candidate.args.join("\u0001")}`;
}

/** `undefined` when the probe succeeded, otherwise why it did not. */
function probeFailure(result: PythonProbeResult): string | undefined {
  if (result.errorCode !== undefined) {
    return result.errorCode === "ENOENT"
      ? "找不到该命令"
      : `无法启动（${result.errorCode}）`;
  }
  if (result.status === 0) return undefined;
  if (result.status === STORE_ALIAS_STATUS) {
    return "Microsoft Store 应用执行别名，未真正安装 Python";
  }
  if (result.status === null) return "进程被信号终止";
  return `退出码 ${result.status}`;
}

function probeRun(probe: PythonProbe, candidate: PythonCandidate, expression: string): string | undefined {
  return probeFailure(probe(candidate.command, [...candidate.args, "-c", expression]));
}

type CandidateVerdict =
  | { ok: true; choice: PythonChoice }
  | { ok: false; reason: string };

function tryCandidate(probe: PythonProbe, candidate: PythonCandidate): CandidateVerdict {
  const runFailure = probeRun(probe, candidate, RUN_CHECK);
  if (runFailure !== undefined) return { ok: false, reason: runFailure };
  const storeFailure = probeRun(probe, candidate, STORE_CHECK);
  if (storeFailure !== undefined) return { ok: false, reason: "缺少 openpyxl" };
  return { ok: true, choice: { ...candidate, openpyxl: true } };
}

function pathCandidates(platform: NodeJS.Platform): PythonCandidate[] {
  const names = platform === "win32" ? ["python", "python3"] : ["python3", "python"];
  const candidates: PythonCandidate[] = names.map((name) => ({
    command: name,
    args: [],
    origin: "path",
    label: `${name} (PATH)`,
  }));
  if (platform === "win32") {
    candidates.push({
      command: "py",
      args: ["-3"],
      origin: "launcher",
      label: "py -3 (Windows 启动器)",
    });
  }
  return candidates;
}

/**
 * Interpreters shipped inside DSH. Newest runtime name first so a newer bundle
 * wins when several exist.
 */
function dshCandidates(
  homes: readonly string[],
  platform: NodeJS.Platform,
): PythonCandidate[] {
  const candidates: PythonCandidate[] = [];
  const seen = new Set<string>();
  for (const home of homes) {
    const runtimesRoot = path.join(home, "dsh-runtimes");
    let names: string[];
    try {
      names = readdirSync(runtimesRoot).sort((left, right) =>
        left < right ? 1 : left > right ? -1 : 0,
      );
    } catch {
      continue;
    }
    for (const name of names) {
      const interpreter =
        platform === "win32"
          ? path.join(runtimesRoot, name, "dependencies", "python", "python.exe")
          : path.join(runtimesRoot, name, "dependencies", "python", "bin", "python3");
      if (!existsSync(interpreter) || seen.has(interpreter)) continue;
      seen.add(interpreter);
      candidates.push({
        command: interpreter,
        args: [],
        origin: "dsh",
        label: `DSH 内置运行时 ${name}`,
      });
    }
  }
  return candidates;
}

/**
 * Where to look for DSH's bundled Python. `DSH_HOME` is only set inside DSH
 * shells, so a plain terminal also falls back to `~/.dsh`.
 */
function dshHomes(env: NodeJS.ProcessEnv, explicit: string | undefined): string[] {
  const pinned = nonEmpty(explicit);
  if (pinned !== undefined) return [pinned];
  const homes: string[] = [];
  const fromEnv = nonEmpty(env.DSH_HOME);
  if (fromEnv !== undefined) homes.push(fromEnv);
  const home = homedir();
  if (home !== "") {
    const fallback = path.join(home, ".dsh");
    if (!homes.includes(fallback)) homes.push(fallback);
  }
  return homes;
}

export function resolvePython(options: ResolvePythonOptions = {}): PythonResolution {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const probe = options.probe ?? defaultPythonProbe;

  const pinned: PythonCandidate[] = [];
  const explicit = nonEmpty(options.explicit);
  if (explicit !== undefined) {
    pinned.push({
      command: explicit,
      args: [],
      origin: "explicit",
      label: `--python ${explicit}`,
    });
  }
  const fromEnv = nonEmpty(env.PYTHON);
  if (fromEnv !== undefined) {
    pinned.push({ command: fromEnv, args: [], origin: "env", label: `PYTHON=${fromEnv}` });
  }

  const tried: PythonTrial[] = [];
  const seen = new Set<string>();

  for (const candidate of pinned) {
    const verdict = tryCandidate(probe, candidate);
    if (verdict.ok) return { choice: verdict.choice, tried, pinned: true };
    tried.push({ label: candidate.label, reason: verdict.reason, command: candidate.command });
    return { choice: null, tried, pinned: true };
  }

  const automatic = [
    ...pathCandidates(platform),
    ...dshCandidates(dshHomes(env, options.dshHome), platform),
  ];
  for (const candidate of automatic) {
    const key = dedupeKey(candidate, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    const verdict = tryCandidate(probe, candidate);
    if (verdict.ok) return { choice: verdict.choice, tried, pinned: false };
    tried.push({ label: candidate.label, reason: verdict.reason, command: candidate.command });
  }

  return { choice: null, tried, pinned: false };
}

/** Multi-line, actionable error text for {@link resolvePython} returning no choice. */
export function pythonFailureMessage(resolution: PythonResolution): string {
  const lines = [
    resolution.pinned
      ? "指定的 Python 不能用来写 .xlsx（需要 openpyxl）。"
      : "找不到能写 .xlsx 的 Python（需要 openpyxl）。",
  ];
  if (resolution.tried.length > 0) {
    lines.push("已尝试：");
    for (const trial of resolution.tried) {
      lines.push(`  - ${trial.label}：${trial.reason}`);
    }
  }
  const installable = resolution.tried.find((trial) => trial.reason === "缺少 openpyxl");
  lines.push("处理办法：");
  lines.push("  1) 指定解释器：--python <解释器路径>，或设置环境变量 PYTHON=<解释器路径>");
  lines.push(
    installable === undefined
      ? "  2) 先装 Python，再装依赖：<python> -m pip install openpyxl"
      : `  2) 给现有解释器装依赖：${installable.command} -m pip install openpyxl`,
  );
  lines.push("  3) 不写 Excel：去掉 --out，或改用 --format json / --format csv");
  return lines.join("\n");
}
