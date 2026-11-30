/**
 * `.env` loading for the Node entry points (score CLI, pull-bars, tests).
 *
 * Vite loads `.env` for the dev server on its own; everything else runs on a
 * bare Node process, where `process.env` only holds what the shell exported.
 * This module gives those entry points the same `MT5_BASE_URL` the page sees.
 *
 * Precedence: an already-set (non-empty) process env var always wins, matching
 * Vite's `loadEnv` + `if (!process.env.X)` behaviour. `override: true` flips it
 * for tests.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type LoadEnvOptions = {
  /** Explicit `.env` path; wins over `root`. */
  file?: string;
  /** Directory holding `.env`. Defaults to the repo root. */
  root?: string;
  /** Overwrite variables that are already set. Default `false`. */
  override?: boolean;
};

const BOM = 0xfeff;

function moduleDir(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

/**
 * Nearest ancestor of `start` (or this module) holding a `package.json`.
 * Works from `src/`, `dist/` and `.score-dist/` alike.
 */
export function findProjectRoot(start: string = moduleDir()): string | undefined {
  let current = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(current, "package.json"))) return current;
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === BOM ? text.slice(1) : text;
}

/**
 * Minimal `.env` parser: `KEY=value`, optional `export`, single/double quotes,
 * `#` comments and `# trailing` notes. Unparseable lines are skipped.
 */
export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of stripBom(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const body = line.startsWith("export ")
      ? line.slice("export ".length).trim()
      : line;
    const separator = body.indexOf("=");
    if (separator <= 0) continue;
    const key = body.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = body.slice(separator + 1).trim();
    const quoted =
      value.length >= 2 &&
      (value[0] === '"' || value[0] === "'") &&
      value.at(-1) === value[0];
    if (quoted) {
      value = value.slice(1, -1);
    } else {
      const comment = value.indexOf(" #");
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    values[key] = value;
  }
  return values;
}

/**
 * Copy parsed values into `process.env`, keeping existing non-empty values
 * unless `override` is set. Returns the keys that were written.
 */
export function applyEnv(
  values: Readonly<Record<string, string>>,
  override = false,
): string[] {
  const applied: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    const current = process.env[key];
    if (!override && current !== undefined && current.trim() !== "") continue;
    process.env[key] = value;
    applied.push(key);
  }
  return applied;
}

/**
 * Load `.env` into `process.env`. Returns the file path it read, or
 * `undefined` when the file is not there (never throws).
 */
export function loadProjectEnv(options: LoadEnvOptions = {}): string | undefined {
  const file =
    options.file ??
    path.join(options.root ?? findProjectRoot() ?? process.cwd(), ".env");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  applyEnv(parseEnvFile(text), options.override === true);
  return file;
}
