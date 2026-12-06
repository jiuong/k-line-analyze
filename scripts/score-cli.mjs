#!/usr/bin/env node
/**
 * Run the score CLI without tsx/esbuild.
 *
 * Some sandboxes deny the child-process spawn that esbuild needs. This wrapper
 * compiles the score entry with the TypeScript compiler (a plain Node program)
 * and then runs the emitted JavaScript with inherited stdio, so the interactive
 * wizard still sees a real TTY.
 *
 * The build is cached under `.score-dist` and only rebuilt when a source file
 * changes. This keeps `npm run score` fast after the first run.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = path.join(root, ".score-dist");
const entry = path.join(buildDir, "scripts", "score-assess.js");
const helper = path.join(buildDir, "scripts", "score_xlsx.py");
const stamp = path.join(buildDir, ".stamp");
const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc");
const forwarded = process.argv.slice(2);

function newestSource(dir) {
  let newest = 0;
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      newest = Math.max(newest, newestSource(full));
    } else if (item.name.endsWith(".ts")) {
      newest = Math.max(newest, statSync(full).mtimeMs);
    }
  }
  return newest;
}

function sourceStamp() {
  const files = [
    path.join(root, "tsconfig.json"),
    path.join(root, "tsconfig.score.json"),
    path.join(root, "scripts", "score-assess.ts"),
    path.join(root, "scripts", "score-pool.ts"),
    path.join(root, "scripts", "score-prompt.ts"),
    path.join(root, "scripts", "score-progress.ts"),
    path.join(root, "scripts", "score-set.ts"),
    path.join(root, "scripts", "score-worker.ts"),
    path.join(root, "scripts", "python-resolver.ts"),
  ];
  let newest = newestSource(path.join(root, "src"));
  for (const file of files) {
    if (existsSync(file)) newest = Math.max(newest, statSync(file).mtimeMs);
  }
  return newest;
}

const needBuild =
  !existsSync(entry) ||
  !existsSync(stamp) ||
  statSync(stamp).mtimeMs < sourceStamp();

if (needBuild) {
  console.error("score: building CLI (tsc, no tsx)...");
  rmSync(buildDir, { recursive: true, force: true });
  const build = spawnSync(process.execPath, [tsc, "-p", "tsconfig.score.json"], {
    cwd: root,
    stdio: "ignore",
  });

  if (build.error !== undefined) {
    console.error(`score: cannot start tsc: ${build.error.message}`);
    process.exit(1);
  }

  if (!existsSync(entry)) {
    console.error("score: build failed; showing TypeScript output...");
    spawnSync(process.execPath, [tsc, "-p", "tsconfig.score.json"], {
      cwd: root,
      stdio: "inherit",
    });
    process.exit(1);
  }
  writeFileSync(stamp, new Date().toISOString(), "utf8");
} else {
  console.error("score: using cached build...");
}

copyFileSync(path.join(root, "scripts", "score_xlsx.py"), helper);

const run = spawnSync(process.execPath, [entry, ...forwarded], {
  cwd: root,
  stdio: "inherit",
});

if (run.error !== undefined) {
  console.error(`score: cannot start compiled CLI: ${run.error.message}`);
  process.exit(1);
}
process.exit(run.status ?? 1);
