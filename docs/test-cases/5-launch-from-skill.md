# 5 共有のスキルの場所から起動し、「送信」を標準にする 受け入れテストケース(凍結)

- チケット: issue #5 / 仕様: `docs/specs/5-launch-from-skill.md` / seam: `SKILL.md` の「プロジェクトに入れる」節と `README.md` の「使い方」節の本文、およびその起動の例を実行したときの専用サーバー(`GET /api/threads`)
- 作成: 2026-12-19(hub)

> **このファイルは実装フェーズで編集しない。** 変更が必要になったら実装を止めて `flow stuck` で知らせ、
> 書き手(hub)が直すのを待つ。skip・削除・アサーションの弱体化は「完了」ではなく「失敗」。

「節」は、その見出しから次の同じ階層以上の見出しの手前までの本文を指す。

## R1 SKILL.md の導入手順は、共有のスキルの場所を readlink -f で求めて起動する  (リスク 高)
The SKILL.md「プロジェクトに入れる」節 shall `UIC="$(readlink -f ~/.claude/skills/ui-comments)"` で場所を求め、専用サーバーを `$UIC/src/server.mjs` で起動する例を示す

| ID | 振る舞い | 入力 | 期待結果 | 分類 |
|---|---|---|---|---|
| R1-1 | 導入手順が場所の求め方を示す | SKILL.md の「プロジェクトに入れる」節 | `readlink -f ~/.claude/skills/ui-comments` を含む | 正常系 |
| R1-2 | 起動の例が求めた場所の道具を使う | 同じ節の、`server.mjs` を含むすべての行 | どの行も `$UIC/src/server.mjs`(または `${UIC}/src/server.mjs`)として書かれ、`src/server.mjs` の前が `$UIC/`・`${UIC}/` 以外の行が 0 行 | 正常系 |
| R1-3 | 写しのパスを使わない | 同じ節 | `packages/` を含まない | 異常系 |
| R1-4 | 禁止や写しの話を書かない | 同じ節 | 「写」の字を含まない | 境界値 |

## R2 起動の例は「送信」付き(--dispatch)を標準にする  (リスク 高)
The SKILL.md「プロジェクトに入れる」節 shall 専用サーバーの起動の例に `--dispatch "$UIC/scripts/dispatch-claude.sh <セッション名>"` を含め、送信を任意の別節にしない

| ID | 振る舞い | 入力 | 期待結果 | 分類 |
|---|---|---|---|---|
| R2-1 | 起動の例に送信の送り先が入っている | SKILL.md の「プロジェクトに入れる」節で `server.mjs` を含む行(シェルの例) | 同じ行(行末 `\` の継続行を含む 1 コマンド)に `--dispatch` と `$UIC/scripts/dispatch-claude.sh` がある | 正常系 |
| R2-2 | 送信の任意の別節が無い | SKILL.md の全見出し(`#` で始まる行) | 「送信」と「任意」を同時に含む見出しが 0 件 | 異常系 |
| R2-3 | 送り先に渡るものが導入手順に書かれている | SKILL.md の「プロジェクトに入れる」節 | `UI_COMMENTS_DIR` と `UI_COMMENTS_NUMBERS` の両方を含む | 正常系 |
| R2-4 | 送信を必須とは書かない | 同じ節 | 「必須」を含まない | 境界値 |

## R3 起動スクリプトと package.json の両方に貼れる例がある  (リスク 中)
The SKILL.md「プロジェクトに入れる」節 shall シェルの例と `package.json` の `scripts` に貼れる例の両方を示す

| ID | 振る舞い | 入力 | 期待結果 | 分類 |
|---|---|---|---|---|
| R3-1 | シェルの例がある | 同じ節のコードブロック | 言語が `bash` か `sh` のブロックが 1 つ以上あり、その中に `server.mjs` と `--dispatch` がある | 正常系 |
| R3-2 | package.json の例がある | 同じ節のコードブロック | 言語が `json` のブロックが 1 つ以上あり、JSON として読めて、`scripts` の中の値の 1 つが `readlink -f ~/.claude/skills/ui-comments`・`server.mjs`・`--dispatch` をすべて含む | 正常系 |

## R4 README の「使い方」も同じ形にそろえる  (リスク 中)
The README.md「使い方」節 shall SKILL.md と同じく、`readlink -f` で求めた `$UIC` と `--dispatch` 付きで起動する例を示す

| ID | 振る舞い | 入力 | 期待結果 | 分類 |
|---|---|---|---|---|
| R4-1 | 場所の求め方が同じ | README.md の「使い方」節 | `readlink -f ~/.claude/skills/ui-comments` を含む | 正常系 |
| R4-2 | 起動の例が求めた場所と送信を使う | 同じ節で `server.mjs` を含む行(継続行を含む 1 コマンド) | `$UIC/src/server.mjs` と `--dispatch` がある。`node src/server.mjs` のように `$UIC` を通らない起動の行は 0 行 | 正常系 |
| R4-3 | 写しのパスを使わない | 同じ節 | `packages/` を含まない | 異常系 |

## R5 文書の起動の例は、そのまま動く  (リスク 高)
When SKILL.md の起動の例を、`~/.claude/skills/ui-comments` が本リポジトリを指す環境で別のプロジェクトのフォルダから実行すると, the 専用サーバー shall 起動し、送信が有効な状態で応える

前提: 一時の `HOME` の下に `.claude/skills/ui-comments` → 本リポジトリ(作業ツリー)のリンクを作り、別の一時フォルダをプロジェクトのフォルダとして、そこで実行する。ポートと `<セッション名>` は空いている値・任意の名前に置き換えてよい(置き換えるのはその 2 つだけ)。

| ID | 振る舞い | 入力 | 期待結果 | 分類 |
|---|---|---|---|---|
| R5-1 | シェルの例で専用サーバーが起動し、送信が有効 | SKILL.md の「プロジェクトに入れる」節のシェルの例(UIC を求める行と起動の行) | `GET /api/threads` が 200 で、本文の `dispatch` が `true`、`threads` が `[]` | 正常系 |
| R5-2 | 保存先はプロジェクトのフォルダにできる | R5-1 と同じ実行のあと | プロジェクトのフォルダの直下に `.ui-comments` ができ、本リポジトリの中には新しい `.ui-comments` ができない | 正常系 |
| R5-3 | package.json の例でも同じく動く | 同じ節の `package.json` の例を一時のプロジェクトの `package.json` に置き、その script を `npm run <名前>` で実行 | `GET /api/threads` が 200 で、`dispatch` が `true` | 正常系 |
| R5-4 | README の例も動く | README.md の「使い方」節のシェルの起動の例を、R5-1 と同じ環境で実行 | `GET /api/threads` が 200 で、`dispatch` が `true` | 正常系 |
| R5-5 | 共有のスキルのリンクがリンクのまま解決される | R5-1 の環境で、`~/.claude/skills/ui-comments` がシンボリックリンク | サーバーが起動する(リンクのパスのまま渡すと「直接実行されたか」の判定で起動しないため、例が `readlink -f` で実パスにしていることを確かめる) | 例外 |
