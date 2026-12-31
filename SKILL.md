---
name: ui-comments
description: 動いている Web アプリの画面を指して書かれたコメントを読み、直して返事をする。「コメント見て」「コメントに返事して」、または Web アプリの開発中に画面へコメントの道具を入れたいときに使う。
---

# ui-comments — 画面を指したコメントを読んで直し、返事をする

ユーザーは開発中の Web アプリの上に重ねた道具で、画面の要素を指してコメントを書く。
Claude はそれを `list` で読み、直し、`reply` で返事をする。
話す内容はデザイン・画面遷移・要素の要否が中心。

- 道具はこのスキルのフォルダにある。以下 `$UIC` は、その場所を `readlink -f` で求めたもの:
  `UIC="$(readlink -f ~/.claude/skills/ui-comments)"`。
  実行時の依存は無く、Node 20 以上だけで動く
- 要件: `$UIC/docs/specs/ui-comments.md`、画面とふるまい: `$UIC/docs/design.md`

## コメントを読んで返事をする(「コメント見て」)

1. 返事待ちのスレッドを読む。保存先はプロジェクトの `.ui-comments/`

   ```bash
   node $UIC/src/cli.mjs list --dir .ui-comments
   ```

   出るのは「Claude の最後の返事より後に、ユーザーの発言があるスレッド」だけ。
   各スレッドには、指した要素の手がかり(ページの URL・CSS セレクタ・見えている文字の冒頭・
   React なら部品名)が付く。これでコードの場所を探す
2. 直すか、質問する。わからないことは推測で直さず、`reply` で聞く
3. 返事を書く。`list` が各スレッドの最後の発言に出す `[発言 m-…]` を `--to` で指す
   (ほかのスレッドの発言を指すと、書かずに「どのスレッドの発言か」を返す。返事の場所違いを防ぐため)。
   直したらコミットしてから `--fixed --commit <sha>` を付ける

   ```bash
   node $UIC/src/cli.mjs reply 3 --to m-abc123 "ボタンを右へ移しました" --fixed --commit a3f9c21 --dir .ui-comments
   node $UIC/src/cli.mjs reply 4 --to m-def456 "一覧と詳細のどちらに出しますか?" --dir .ui-comments
   ```

### 守ること

- **解決にするのはユーザーだけ。** Claude は「直しました」と書くが、解決にはしない
- 1 回の返事は短く。何をどう変えたか、または何を聞きたいかだけを書く
- 大きな話(複数画面にまたがる・設計を変える)は、その場で直さない。
  プロジェクトの決まりに従って issue などの案にし、返事にはその旨とリンクを書く
- 返事に画面の状態の写しや、指した物の値を書き写さない

## プロジェクトに入れる(初回だけ)

道具は共有のスキルの場所(`$UIC`)から読み込んで起動する。

1. 専用サーバーをプロジェクトごとに起動する。127.0.0.1 だけで待ち受ける。
   番号と保存先はプロジェクトごとに別にする。アプリの開発サーバーと一緒に起動するとよい。
   起動スクリプト(シェル)なら:

   ```bash
   UIC="$(readlink -f ~/.claude/skills/ui-comments)"
   node "$UIC/src/server.mjs" --dir .ui-comments --port 4319 --hosts my-pc.example.ts.net \
     --dispatch "$UIC/scripts/dispatch-claude.sh my-session"
   ```

   `package.json` の `scripts` なら:

   ```json
   "comments": "UIC=\"$(readlink -f ~/.claude/skills/ui-comments)\" && node \"$UIC/src/server.mjs\" --dir .ui-comments --port 4319 --dispatch \"$UIC/scripts/dispatch-claude.sh my-session\""
   ```

   - `--hosts` は、localhost 以外から開くときの名前(Tailscale など。カンマ区切り)。
     ここに無い名前からの読み書きは断る。localhost だけで使うなら外す
   - `--dispatch` を付けると、パネルの下に「送信」が出る。押すと、まだ送っていないコメントの番号を
     環境変数 `UI_COMMENTS_NUMBERS`(と保存先 `UI_COMMENTS_DIR`)で渡してコマンドを起こす。
     `scripts/dispatch-claude.sh <セッション名>` は、名前を付けた Claude Code のセッションへ知らせる見本。
     `my-session` はコメントに対処させるセッションの名前にする
   - `--dispatch` の文字列はシェルを通さず空白で区切られる。`$UIC` に空白が入る場所には置かない
2. アプリの HTML に、開発中だけ 1 行を足す。`data-project` はプロジェクトの名前

   ```html
   <script src="http://localhost:4319/overlay.js" data-project="my-app"></script>
   ```

   本番のビルドには入れない(ビルドツールの「開発中だけ」の仕組みで分ける)
3. `.gitignore` に `.ui-comments/` を足す
4. スマホや iPad から使うなら、アプリと専用サーバーの両方を Tailscale serve などで中継し、
   2 の `src` をその名前と番号に合わせる(ページの host を見て切り替えるとよい)

## 道具そのものを直すとき

このフォルダは git リポジトリ。テストは `npm test`(サーバーとコマンド)と
`npm run e2e`(Playwright・Chrome)。凍結したテストケースは `docs/test-cases/ui-comments.md`。
