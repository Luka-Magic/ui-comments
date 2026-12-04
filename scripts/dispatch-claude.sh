#!/usr/bin/env bash
# ui-comments の「送信」の送る先。名前を付けた Claude Code のセッションへ、対処を頼む知らせを 1 通送る。
#   専用サーバーの起動: node src/server.mjs --dir .ui-comments --dispatch "scripts/dispatch-claude.sh <セッション名>"
# 専用サーバーが渡すもの(環境変数): UI_COMMENTS_DIR(保存先)、UI_COMMENTS_NUMBERS(例 6,7)
# コメントの本文は受け取らない。知らせには番号と保存先だけを書き、中身は相手のセッションが list で読む。
# 起動する claude -p は ListAgents と SendMessage しか使えない(知らせに何が書かれても他の操作はさせない)。
# UI_COMMENTS_CLAUDE で claude の代わりのコマンドを指せる(テスト用)。
set -euo pipefail

usage() { echo "使い方: UI_COMMENTS_DIR=<保存先> UI_COMMENTS_NUMBERS=<6,7> $0 <セッション名>" >&2; exit 2; }

SESSION="${1:-}"
DIR="${UI_COMMENTS_DIR:-}"
NUMBERS="${UI_COMMENTS_NUMBERS:-}"
CLAUDE="${UI_COMMENTS_CLAUDE:-claude}"

[ -n "$SESSION" ] || usage
[ -n "$DIR" ] || usage
# 番号は数字とカンマだけ。セッション名と保存先は改行などの制御文字を含まない
[[ "$NUMBERS" =~ ^[0-9]+(,[0-9]+)*$ ]] || { echo "ERROR: UI_COMMENTS_NUMBERS が番号の並びでない: $NUMBERS" >&2; exit 2; }
[[ "$SESSION" =~ [[:cntrl:]] ]] && { echo "ERROR: セッション名に制御文字がある" >&2; exit 2; }
[[ "$DIR" =~ [[:cntrl:]] ]] && { echo "ERROR: 保存先に制御文字がある" >&2; exit 2; }

TAGS="#${NUMBERS//,/,#}"
NOTICE="ui-comments の ${TAGS} が送信された。${DIR} で ui-comments スキルの手順で list して対処して"
PROMPT="あなたの仕事は知らせを 1 通届けることだけ。
1. ListAgents で「${SESSION}」という名前のセッションを探す
2. SendMessage でそのセッションへ、次の --- の間の文をそのまま 1 通だけ送る
3. 見つからなければ何も送らず、見つからなかったとだけ答えて終わる
ほかの操作はしない。
---
${NOTICE}
---"

printf '%s' "$PROMPT" | "$CLAUDE" -p \
  --tools "ListAgents,SendMessage" \
  --allowedTools "ListAgents,SendMessage" \
  --strict-mcp-config \
  --no-session-persistence \
  --disable-slash-commands \
  --setting-sources "" \
  --permission-mode auto \
  --model=sonnet
