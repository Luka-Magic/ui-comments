#!/usr/bin/env node
// Claude 用のコマンド。保存先のファイルを直接読み書きする(サーバーは毎回ファイルを読むので、そのまま画面に届く)。
//   list                         返事待ちのスレッドを出す
//   reply <番号> <本文> [--fixed] [--commit <sha>]   返事を書く
// どちらも --dir <保存先>(既定は ./.ui-comments、環境変数 UI_COMMENTS_DIR)
import path from "node:path";
import { createFileStore } from "./store.mjs";
import * as T from "./threads.mjs";

function parse(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fixed") flags.fixed = true;
    else if (a === "--commit" || a === "--dir") flags[a.slice(2)] = argv[++i];
    else rest.push(a);
  }
  return { flags, rest };
}

const fmt = (iso) => {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function describe(t) {
  const lines = [`#${t.number}  ページ: ${t.page}`];
  for (const g of t.target) {
    const hints = [`セレクタ: ${g.selector || "-"}`, `文字: ${g.text || "-"}`, g.component ? `部品: ${g.component}` : null].filter(Boolean);
    lines.push(`  指した要素: ${g.label}(${hints.join(" / ")})`);
  }
  for (const m of t.messages) {
    const who = m.from === "claude" ? "Claude" : "自分";
    const marks = [m.edited ? "編集済み" : null, m.fixed ? "直した" : null, m.commit ? `コミット ${m.commit}` : null].filter(Boolean);
    lines.push(`  ${who} ${fmt(m.at)}${marks.length ? `(${marks.join("・")})` : ""}: ${m.text.replace(/\n/g, "\n    ")}`);
  }
  return lines.join("\n");
}

async function main() {
  const { flags, rest } = parse(process.argv.slice(2));
  const store = createFileStore(path.resolve(flags.dir ?? process.env.UI_COMMENTS_DIR ?? ".ui-comments"));
  const [cmd, ...args] = rest;
  if (cmd === "list") {
    const waiting = (await store.listThreads()).filter(T.isWaiting);
    process.stdout.write(waiting.length ? waiting.map(describe).join("\n\n") + "\n" : "返事待ちのコメントはありません\n");
    return 0;
  }
  if (cmd === "reply") {
    const [num, text] = args;
    const found = (await store.listThreads()).find((t) => String(t.number) === String(num));
    if (!found) throw new T.RuleError(`#${num} のスレッドはありません`, 404);
    const extra = { ...(flags.fixed ? { fixed: true } : {}), ...(flags.commit ? { commit: String(flags.commit).slice(0, 40) } : {}) };
    T.cleanText(text ?? ""); // 空ならロックを取る前に止める
    // サーバーと同じロックの中で読み直して足す(ユーザーの編集や解決を上書きしない)
    const thread = await store.updateThread(found.id, (t) => (t ? T.addMessage(t, "claude", text ?? "", extra) : null));
    process.stdout.write(`#${thread.number} に返事を書きました\n`);
    return 0;
  }
  process.stderr.write("使い方: ui-comments list | ui-comments reply <番号> <本文> [--fixed] [--commit <sha>]  [--dir <保存先>]\n");
  return 2;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    process.stderr.write(`${e instanceof T.RuleError ? e.message : e?.stack ?? e}\n`);
    process.exit(1);
  },
);
