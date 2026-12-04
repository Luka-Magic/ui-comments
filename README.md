# ui-comments

動いている Web アプリの最上層に重ね、画面の要素を指してコメントを書き、開発中の Claude Code が読んで直し・返事をする道具。
フレームワークに依存しない(素の DOM・Shadow DOM)。要件は `docs/specs/ui-comments.md`、承認済みテストケースは `docs/test-cases/ui-comments.md`、画面とふるまいは `docs/design.md`。

## Claude Code のスキルとして使う

```bash
git clone https://github.com/Luka-Magic/ui-comments ~/ai_agent/ui-comments
ln -s ~/ai_agent/ui-comments ~/.claude/skills/ui-comments
```

「コメント見て」で、Claude が返事待ちのスレッドを読んで直し、返事をする。手順は `SKILL.md`。

## 構成

| ファイル | 役目 |
|---|---|
| `src/overlay.js` | 画面に重ねる道具(浮かぶボタン・パネル・ピン・スレッド・トースト) |
| `src/server.mjs` | 専用サーバー。overlay.js を配り、コメントを読み書きする。127.0.0.1 だけで待ち受ける |
| `src/store.mjs` | 保存(今はファイル)。差し替えるときはここだけを替える |
| `src/threads.mjs` | スレッドの決まり(編集・削除できる発言など) |
| `src/cli.mjs` | Claude 用のコマンド(`list` / `reply`) |

## 使い方

```bash
# サーバー(プロジェクトごとに起動。--hosts は Tailscale などの名前)
node src/server.mjs --dir .ui-comments --port 4319 --hosts my-pc.example.ts.net
```

```html
<!-- アプリ側は開発中だけ 1 行 -->
<script src="http://localhost:4319/overlay.js" data-project="my-app"></script>
```

```bash
node src/cli.mjs list --dir .ui-comments
node src/cli.mjs reply 3 --to <list に出る発言 ID> "右へ移しました" --fixed --commit a3f9c21 --dir .ui-comments
```

保存先(`.ui-comments/`)は git に入れない。

## テスト

```bash
npm test          # 専用サーバーとコマンド(node:test)
npm run e2e       # 試験用の素のページで道具を動かす(Playwright・Chrome)
node scripts/lint.mjs   # Hallmark の sloplint(component scope)
```
