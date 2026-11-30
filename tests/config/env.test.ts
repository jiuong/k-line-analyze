import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  applyEnv,
  findProjectRoot,
  loadProjectEnv,
  parseEnvFile,
} from "../../src/config/env.js";

const TEST_KEY = "KLINE_ENV_TEST_KEY";
const TEST_LOADED = "KLINE_ENV_TEST_LOADED";

afterEach(() => {
  delete process.env[TEST_KEY];
  delete process.env[TEST_LOADED];
});

describe("parseEnvFile", () => {
  it("reads plain, exported, quoted and commented entries", () => {
    const values = parseEnvFile(
      [
        "# comment",
        "",
        "MT5_BASE_URL=http://127.0.0.1:8000/api/v1",
        'export QUOTED="a b"',
        "SINGLE='c d'",
        "TRAILING=value # note",
        "  SPACED =  padded  ",
        "NO_VALUE=",
        "not a pair",
      ].join("\r\n"),
    );
    expect(values).toEqual({
      MT5_BASE_URL: "http://127.0.0.1:8000/api/v1",
      QUOTED: "a b",
      SINGLE: "c d",
      TRAILING: "value",
      SPACED: "padded",
      NO_VALUE: "",
    });
  });

  it("ignores malformed lines and a leading BOM", () => {
    const values = parseEnvFile("\ufeffA=1\nB\n=2\nC=3\n");
    expect(values).toEqual({ A: "1", C: "3" });
  });
});

describe("applyEnv", () => {
  it("does not overwrite an existing value", () => {
    process.env[TEST_KEY] = "shell";
    expect(applyEnv({ [TEST_KEY]: "file" })).toEqual([]);
    expect(process.env[TEST_KEY]).toBe("shell");
  });

  it("treats an empty or blank value as unset", () => {
    process.env[TEST_KEY] = "  ";
    expect(applyEnv({ [TEST_KEY]: "file" })).toEqual([TEST_KEY]);
    expect(process.env[TEST_KEY]).toBe("file");
  });

  it("overwrites when override is set", () => {
    process.env[TEST_KEY] = "shell";
    expect(applyEnv({ [TEST_KEY]: "forced" }, true)).toEqual([TEST_KEY]);
    expect(process.env[TEST_KEY]).toBe("forced");
  });
});

describe("loadProjectEnv", () => {
  it("loads a file and reports a missing one as undefined", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "kline-env-"));
    const file = path.join(dir, ".env");
    writeFileSync(file, `${TEST_LOADED}=yes\n`, "utf8");
    try {
      expect(loadProjectEnv({ file })).toBe(file);
      expect(process.env[TEST_LOADED]).toBe("yes");
      expect(loadProjectEnv({ file: path.join(dir, "missing.env") })).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("finds the repo root from a source directory", () => {
    expect(findProjectRoot(path.join(process.cwd(), "src", "config"))).toBe(
      process.cwd(),
    );
  });
});
