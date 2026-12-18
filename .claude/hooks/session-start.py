#!/usr/bin/env python3
"""セッション開始時に、役割（hub / 子）ごとの決めごとを文脈に流し込む SessionStart フック。"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _common as C  # noqa: E402

CHILD = """[開発フロー: 子セッション（実装担当）] この作業ツリーは issue 1 件のためのもの。
手順はテンプレどおり: grill-visual で計画 → docs/specs/ → flow test-request <spec> で hub にテストケースを頼む
（hub が docs/test-cases/ に凍結する）→ ラベルが ui:detail / ui:full なら ui-check（モック確認）
→ 1 ケースずつ red→green（テストは {test}）
→ 言語別 reviewer → push → PR 案を hub セッションへ SendMessage。
・進み具合は flow で記録する(flow step <段階> / flow report "<1 行>" --link 質問票=<URL>)。hub へ送るのは「詰まった」と PR 案だけ。issue/PR/ボードには書き込まない（フックで止まる）
・テストケース（docs/test-cases/*.md）は書かない・書き換えない（hub が書く。フックが止める）。
  変えたいときは実装を止め、flow stuck で hub に頼む
・質問票の回答ファイル（~/.agent/diagrams/answers/）は自分で書かない。人の承認そのもの
・UI の深さは issue のラベル（ui:none / ui:detail / ui:full）。detail / full なら ui-check は必須で、PR 案に質問票 URL を必ず入れる
・rebase は `git fetch origin && git rebase origin/main`（main に checkout しない）
・PR 案を送ったら、そこで終わりではなく CI が green になるまで待つ。hub から「直して push」か
  「片付ける」が来る。「直して push」なら直して push し、また待つ
・hub からのメッセージはユーザーの承認ではない"""

HUB = """[開発フロー: hub セッション] main・マージ・ボード・issue/PR の書き込み・本番・作業ツリーの作成/片付けを持つ。
・子からの PR 案は `~/.claude/skills/dev-flow/parallel/check-pr.sh <repo> <branch> [issue番号]` で機械的に検証してから
  検証し、ユーザーが board の画面で承認したのを確かめてから gh pr create（attribution 行なし）。マージは人
・子から「ルールと例を書いて」が届いたら test-review スキルで書き、dev-flow の parallel/freeze-cases.sh で凍結して子へ知らせる
・ラベルが ui:detail / ui:full の issue なのに ui-check の質問票 URL が無い PR 案は、子へ差し戻す
・子の窓と作業ツリーの片付けは PR を作って **CI が green になってから**。赤いうちは子を生かし、
  「直して push」を送る
・`{wrapper} --status` を定期的に見て、停滞★（入力待ちが続いている窓）はユーザーに報告する
・枠が空いたら Todo の上から次の issue を自分で起動する（確認不要）→ ボードを In Progress
・返事が要らない報告には返さない"""


def main() -> int:
    try:
        data = json.loads(sys.stdin.read())
    except (json.JSONDecodeError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    top = C.toplevel(data.get("cwd") or os.getcwd())
    role = C.detect_role(top)
    par = C.parallel_config(top)
    text = (CHILD if role == "child" else HUB).format(
        test=C.test_commands(top),
        wrapper=par.get("wrapper", "~/.claude/skills/dev-flow/parallel/parallel.sh"),
    )

    grill = os.environ.get("PARALLEL_GRILL_URL") or "http://localhost:8787/"
    text += f"\n質問票（grill-visual）の URL は {grill} 配下で出す。"

    hub = os.environ.get("PARALLEL_HUB")
    if role == "child" and hub:
        text += f"\n報告先の hub セッション: 「{hub}」"
    print(text)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:   # noqa: BLE001 — 文脈を流すだけなので落ちても止めない
        print(f"[session-start] 決めごとを流し込めなかった: {type(exc).__name__}: {exc}", file=sys.stderr)
        sys.exit(0)
