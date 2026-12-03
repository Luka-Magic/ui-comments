import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.mjs");

function spawn(dir, args) {
  const r = spawnSync(process.execPath, [CLI, ...args, "--dir", dir], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** スレッド #num のユーザーの最後の発言 ID(保存先のファイルから読む。解決済み・返事済みでも読める) */
function latestOpen(dir, num) {
  for (const f of readdirSync(path.join(dir, "threads"))) {
    const t = JSON.parse(readFileSync(path.join(dir, "threads", f), "utf8"));
    if (String(t.number) === String(num)) return t.messages.findLast((m) => m.from !== "claude")?.id;
  }
  return undefined;
}

/**
 * Claude 用のコマンドを、指定のフォルダに対して実行する。
 * reply で --to を省いたときは、list からそのスレッドのまだ返事していない最後の発言を補う(返事の中身を試すテスト用)。
 * --raw を付けると補わない(--to の決まりそのものを試すテスト用)。
 */
export function runCli(dir, ...args) {
  if (args.includes("--raw")) return spawn(dir, args.filter((a) => a !== "--raw"));
  if (args[0] === "reply" && !args.includes("--to")) {
    const to = latestOpen(dir, args[1]);
    if (to) return spawn(dir, ["reply", args[1], "--to", to, ...args.slice(2)]);
  }
  return spawn(dir, args);
}
