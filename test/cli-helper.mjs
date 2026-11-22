import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.mjs");

/** Claude 用のコマンドを、指定のフォルダに対して実行する */
export function runCli(dir, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args, "--dir", dir], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
