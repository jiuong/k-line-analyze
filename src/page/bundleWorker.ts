import { build } from "esbuild";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const bundles = new Map<string, Promise<URL>>();

/**
 * Node 22 executes a `.ts` worker, then resolves `.js` imports as real files.
 * tsx does not install its `.js` → `.ts` mapping inside worker threads before
 * Node 22.22.3. Bundle the entry to plain JavaScript and run that.
 */
export function bundleWorker(entry: URL, prefix: string): Promise<URL> {
  const key = entry.href;
  const cached = bundles.get(key);
  if (cached) return cached;
  const pending = buildBundle(entry, prefix).catch((err: unknown) => {
    bundles.delete(key);
    throw err;
  });
  bundles.set(key, pending);
  return pending;
}

async function buildBundle(entry: URL, prefix: string): Promise<URL> {
  const outfile = path.join(mkdtempSync(path.join(tmpdir(), prefix)), "worker.mjs");
  await build({
    entryPoints: [fileURLToPath(entry)],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    outfile,
    sourcemap: "inline",
    logLevel: "silent",
  });
  return pathToFileURL(outfile);
}
