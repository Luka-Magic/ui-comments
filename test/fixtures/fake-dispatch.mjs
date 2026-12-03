// テスト用の送る先。受け取った引数と環境変数を記録する(本物の claude は動かさない)
//   node fake-dispatch.mjs <記録ファイル> [待つミリ秒] [終了コード]
import { appendFileSync } from "node:fs";

const [log, wait = "0", code = "0"] = process.argv.slice(2);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("UI_COMMENTS_")));
const start = Date.now();
await new Promise((r) => setTimeout(r, Number(wait)));
appendFileSync(log, JSON.stringify({ args: process.argv.slice(2), env, start, end: Date.now() }) + "\n");
process.exit(Number(code));
