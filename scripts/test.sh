#!/usr/bin/env bash
# テストを回す(node --test + playwright)。子も hub もテストはこれで回す(フックが直接の実行を止める)。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
npm test && npx playwright test
