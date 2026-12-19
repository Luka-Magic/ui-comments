# 5 プロジェクトに入れるとき、共有のスキルの場所から起動し、「送信」を標準にする

> 状態: 確定。issue #5。UI の深さは `ui:none`(文書だけの変更)。
> 計画の質問票: `ui-comments-5-no-vendor-copy`(ラウンド 1 のチャットで決定)。

## 背景

room_coordinate・birdlog・ai-video-editor は道具を `packages/ui-comments/` に写して起動しており、本体を直しても画面に古い版が出ていた。
SKILL.md は道具の場所を `$UIC = ~/.claude/skills/ui-comments` と書くだけで、プロジェクトの起動スクリプトからどう指すかの見本が無かった。
また「送信」(`--dispatch`)は「(任意)」の別の節にあり、手順どおりに入れた pixel-agents では「送信」が出なかった。

## 決めたこと

1. SKILL.md の「プロジェクトに入れる」では、道具を **共有のスキルの場所から読み込んで起動する** と書く。
   場所は `UIC="$(readlink -f ~/.claude/skills/ui-comments)"` で求め、以降の例は `$UIC` で書く
2. 起動の例は `--dispatch` 付き(パネルに「送信」が出る形)を標準にする。
   「パネルの『送信』で Claude に知らせる(任意)」の別の節はやめ、その中身(渡す環境変数・`scripts/dispatch-claude.sh` の見本)を手順 1 に入れる。
   「必須」とは書かない
3. 起動スクリプト(シェル)と `package.json` の `scripts` の両方に貼れる例を出す
4. 書かないこと: 「写さない」という禁止の文、その理由、写しを見つけたときの手順
5. README の「使い方」も同じ形(`readlink -f` で求めた `$UIC`、`--dispatch` 付き)にそろえる

## 範囲の外

- 道具のコード(`src/`)は変えない
- 各プロジェクトの写しの片付け(各プロジェクトに依頼済み)

## テストする seam(公開境界)

文書が読み手(各プロジェクトの Claude)に見せる面と、その例が実際に動くこと。

- **文書の面**: `SKILL.md` の「プロジェクトに入れる」節と、`README.md` の「使い方」節の本文
  - 起動の例が `readlink -f ~/.claude/skills/ui-comments` で求めた場所を使い、`packages/` などの写しのパスを使わない
  - 起動の例が `--dispatch` を含む
  - 「(任意)」の送信の別節が無い
  - `package.json` に貼れる例がある
- **例が動くこと**: 文書の起動の例(シェル)を、`~/.claude/skills/ui-comments` の代わりに本リポジトリを指すリンクで実行すると、
  専用サーバーが起動し、`GET /api/threads` が `dispatch: true` を返す
