#!/usr/bin/env bash
# refresh-skills-from-template.sh のテスト。使い捨てのリポジトリで動かす（ネットワークは使わない）。
#   bash <skills-update>/tests/refresh.test.sh
# git の url.insteadOf で、テンプレートの取得先を手元のリポジトリに向ける（取得からの流れを通すため）。
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../scripts/refresh-skills-from-template.sh"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
OK=0; NG=0
t() { local n="$1"; shift; if "$@"; then OK=$((OK+1)); echo "  ✅ $n"; else NG=$((NG+1)); echo "  ❌ $n"; printf '%s\n' "$OUT" | sed 's/^/       /'; fi; }
has() { printf '%s' "$OUT" | grep -qF -- "$1"; }
hasnt() { ! has "$1"; }
rc_is() { [ "$RC" -eq "$1" ]; }
same_skills() { diff -r "$W/tpl/.claude/skills" "$W/r/.claude/skills" >/dev/null; }

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$W/gitconfig"
unset TEMPLATE_REPO TEMPLATE_REPO_PATH
git config --file "$W/gitconfig" user.name t; git config --file "$W/gitconfig" user.email t@example.com
git config --file "$W/gitconfig" "url.file://$W/tpl.insteadOf" "https://template.test/o/r"
git config --file "$W/gitconfig" protocol.file.allow always
run() { OUT="$(cd "$W/r" && PATH="$W/bin:$PATH" bash "$SCRIPT" "$@" 2>&1)"; RC=$?; }
mkdir "$W/bin"; printf '#!/bin/sh\nexit 1\n' > "$W/bin/gh"; chmod +x "$W/bin/gh"   # gh は使わせず、git での取得に進ませる

# テンプレート v1 と、それを持つリポジトリ
mkdir -p "$W/tpl/.claude/skills/power" "$W/tpl/docs/rule"; cd "$W/tpl" || exit 9
git init -q -b main; echo v1 > .claude/skills/power/SKILL.md; echo g > docs/rule/ai-security-guardrails.md
echo "TEMPLATE_REPO=template.test/o/r" > .claude/skills/template.conf; git add -A; git commit -qm "first"
mkdir "$W/r"; cp -r "$W/tpl/.claude" "$W/tpl/docs" "$W/r/"; cd "$W/r" || exit 9; git init -q -b main; git add -A; git commit -qm init
V1="$(git -C "$W/tpl" rev-parse HEAD)"

run
t "同じ中身なら更新なし（終了コード 0）" rc_is 0
t "更新なしなら作業ツリーを汚さない" test -z "$(git -C "$W/r" status --porcelain)"
t "更新なしでも版を見せる" has "${V1:0:12}"

# v2: 変更・追加（スクリプトを含む）
cd "$W/tpl" || exit 9; mkdir -p .claude/skills/new/scripts
echo v2 >> .claude/skills/power/SKILL.md; echo 'echo hi' > .claude/skills/new/scripts/run.sh; echo n > .claude/skills/new/SKILL.md
git add -A; git commit -qm "second の件名"; V2="$(git rev-parse HEAD)"

run --check
t "--check は差分あり（終了コード 1）" rc_is 1
t "--check は何も書かない" test -z "$(git -C "$W/r" status --porcelain)"
run
t "更新した（終了コード 1）" rc_is 1
t "止まらずに、すべて上書きされる" same_skills
t "版と件名を見せる" has "second の件名"
t "初回は、前回の版の記録なし" has "記録なし"
t "変わったファイルを行数つきで見せる" has "power/SKILL.md（+1 −0 行）"
t "新しいフォルダは件数を見せる" has "new/（2 ファイル）"
t "実行されるものを見せる" has ".claude/skills/new/scripts/run.sh"
t "実行されないものは、その一覧に入れない" hasnt "     .claude/skills/new/SKILL.md"
t "版を記録する" grep -qx "commit=$V2" "$W/r/.claude/template-version"
t "power 自身の更新を知らせる" has "★ power/SKILL.md 自身が更新されました"
git -C "$W/r" add -A; git -C "$W/r" commit -qm sync
run
t "もう一度動かすと更新なし" rc_is 0
t "記録のファイルを「テンプレに無いファイル」に数えない" hasnt "template-version"

# v3: 比較の URL
echo v3 >> "$W/tpl/.claude/skills/power/SKILL.md"; git -C "$W/tpl" commit -qam third; V3="$(git -C "$W/tpl" rev-parse HEAD)"
run
t "前回の版からの比較の URL を出す" has "https://template.test/o/r/compare/$V2...$V3"
git -C "$W/r" add -A; git -C "$W/r" commit -qm sync3

# 記録が新しく見えても、中身が違えば必ず上書きする（版で判定しない）
echo tampered > "$W/r/.claude/skills/power/SKILL.md"; run
t "記録の版が同じでも、中身が違えば上書きする" same_skills
# 壊れた記録
echo 'commit=$(echo x)' > "$W/r/.claude/template-version"; echo z > "$W/r/.claude/skills/power/SKILL.md"; run
t "壊れた記録は「記録なし」として扱う" has "記録なし"
# ローカル指定で、コミットしていない変更がある
echo dirty >> "$W/tpl/.claude/skills/power/SKILL.md"
OUT="$(cd "$W/r" && TEMPLATE_REPO_PATH="$W/tpl" bash "$SCRIPT" 2>&1)"; RC=$?
t "ローカル指定の未コミットの変更を知らせる" has "コミットしていない変更があります"
# 取得できないとき
echo "TEMPLATE_REPO=template.test/none/none" > "$W/r/.claude/skills/template.conf"
git config --file "$W/gitconfig" "url.file://$W/nothing.insteadOf" "https://template.test/none/none"; run
t "取得できなければ続行を案内する（終了コード 2）" rc_is 2

echo; echo "結果: 成功 $OK / 失敗 $NG"
[ "$NG" -eq 0 ] && [ "$OK" -eq 22 ]
