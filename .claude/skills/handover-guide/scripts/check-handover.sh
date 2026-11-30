#!/usr/bin/env bash
# check-handover.sh — 引継ぎガイド（1 ファイルの HTML）を機械的に確かめる
#
# 使い方（リポジトリの中で実行）:
#   bash <このスキル>/scripts/check-handover.sh                       # docs/handover/index.html
#   bash <このスキル>/scripts/check-handover.sh path/to/guide.html
#
# 誤り（終了コード 1）:
#   - ひな形の {{…}} が残っている／「書き方:」のコメントが残っている
#   - ページ内のリンク（href="#…"）の行き先の id が無い／id が重複している
#   - 外部のファイルを読んでいる（script の src・CSS・画像・@import・url()・iframe）。1 ファイルで完結させるため
#   - secret に見える文字列がある（トークン・鍵・JWT の実物など）
# 注意（終了コードは変えない）:
#   - <code> に書いたパスがリポジトリに無い（生成物・Git 管理外なら問題ない）
#   - 地図帳の検証リビジョン（先頭 7 文字）が資料に書かれていない
#   - メールアドレスに見える文字列がある（個人の情報を書いていないか）
#   - 用語（id="t-…"）が本文から一度もリンクされていない／チェックリストの data-key が重複している
# 依存: bash・grep・sed・sort（git があればリポジトリの根を使う）
# 終了コード: 0=誤りなし / 1=誤りあり / 2=実行エラー

set -uo pipefail

HTML="${1:-docs/handover/index.html}"
[ -f "$HTML" ] || { echo "ERROR: ファイルがありません: $HTML" >&2; exit 2; }

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
case "$HTML" in /*) ABS="$HTML" ;; *) ABS="$(pwd)/$HTML" ;; esac

ERR=0; WARN=0
err()  { echo "  ❌ $*"; ERR=$((ERR + 1)); }
warn() { echo "  ⚠️  $*"; WARN=$((WARN + 1)); }

echo "確かめるファイル: $HTML"
echo

# --- 1. ひな形の残り -------------------------------------------------------
echo "── ひな形の残り"
N="$(grep -c '{{' "$ABS" || true)"
if [ "$N" -gt 0 ]; then
  err "{{…}} が ${N} 行に残っています:"
  grep -n '{{' "$ABS" | head -10 | sed 's/^/       /'
fi
N="$(grep -c '書き方:' "$ABS" || true)"
[ "$N" -gt 0 ] && err "「書き方:」のコメントが ${N} か所に残っています（書き終えたら消す）"
[ "$ERR" -eq 0 ] && echo "  ✅ 残りなし"

# --- 2. ページ内のリンクと id ------------------------------------------------
echo "── ページ内のリンクと id"
E0=$ERR
IDS="$(grep -o 'id="[^"]*"' "$ABS" | sed 's/^id="//; s/"$//' | sort)"
DUP="$(printf '%s\n' "$IDS" | uniq -d | grep -v '^$' || true)"
[ -n "$DUP" ] && err "id が重複しています: $(printf '%s' "$DUP" | tr '\n' ' ')"
for t in $(grep -o 'href="#[^"]*"' "$ABS" | sed 's/^href="#//; s/"$//' | sort -u); do
  [ -n "$t" ] || continue
  printf '%s\n' "$IDS" | grep -qxF "$t" || err "リンクの行き先が無い: #$t"
done
# 用語が一度もリンクされていない
for t in $(printf '%s\n' "$IDS" | grep '^t-' || true); do
  grep -q "href=\"#$t\"" "$ABS" || warn "用語 #$t は本文から一度もリンクされていない（初めて出てくる所を a.term にする）"
done
KDUP="$(grep -o 'data-key="[^"]*"' "$ABS" | sort | uniq -d || true)"
[ -n "$KDUP" ] && warn "チェックリストの data-key が重複しています: $(printf '%s' "$KDUP" | tr '\n' ' ')"
[ "$ERR" -eq "$E0" ] && echo "  ✅ リンク切れ・重複なし"

# --- 3. 外部のファイルを読んでいないか ---------------------------------------
echo "── 外部のファイル"
E0=$ERR
check_ext() {  # $1=説明 $2=正規表現
  local hits
  hits="$(grep -nE "$2" "$ABS" || true)"
  [ -n "$hits" ] && { err "$1:"; printf '%s\n' "$hits" | head -5 | sed 's/^/       /'; }
}
check_ext "script を外から読んでいる" '<script[^>]*[[:space:]]src='
check_ext "CSS を外から読んでいる" '<link[^>]*rel="?stylesheet'
check_ext "画像・埋め込みを外から読んでいる" '<(img|iframe|video|audio|source|embed|object)[^>]*[[:space:]](src|data)="?(https?:)?//'
check_ext "@import で外から読んでいる" '@import'
check_ext "url() で外から読んでいる" 'url\(["'"'"']?(https?:)?//'
[ "$ERR" -eq "$E0" ] && echo "  ✅ 外部のファイルは読んでいない（リンク a href は対象外）"

# --- 4. secret・個人の情報 ---------------------------------------------------
echo "── secret・個人の情報"
E0=$ERR
SECRET_RE='ghp_[A-Za-z0-9]{30,}|gh[osur]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[abposr]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}'
HITS="$(grep -noE "$SECRET_RE" "$ABS" | sed -E 's/^([0-9]+):(.{6}).*/\1 行目: \2…（伏せた）/' || true)"
[ -n "$HITS" ] && { err "secret に見える文字列があります（値は書かない。名前と置き場所だけ）:"; printf '%s\n' "$HITS" | head -5 | sed 's/^/       /'; }
MAILS="$(grep -noE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' "$ABS" | grep -v 'noreply' || true)"
[ -n "$MAILS" ] && { warn "メールアドレスに見える文字列があります（個人の情報なら消す）:"; printf '%s\n' "$MAILS" | head -5 | sed 's/^/       /'; }
[ "$ERR" -eq "$E0" ] && [ -z "$MAILS" ] && echo "  ✅ 見つからない"

# --- 5. 書いたパスがリポジトリにあるか ---------------------------------------
echo "── <code> に書いたパス"
MISS=0; NCHK=0
while IFS= read -r p; do
  [ -n "$p" ] || continue
  case "$p" in
    *'{'*|*'}'*|*'*'*|*'&'*|*' '*|*'://'*|*'<'*|*'$'*|-*|/*) continue ;;
  esac
  # 「/」を含むものだけをパスとみなす（ファイル名だけ・コマンド・スキル名〔/handover-guide〕は対象外）
  case "$p" in */*) ;; *) continue ;; esac
  q="${p#./}"
  NCHK=$((NCHK + 1))
  if [ ! -e "$ROOT/$q" ]; then
    warn "リポジトリに無い: $p（生成物・Git 管理外・ダッシュボードの名前なら問題ない）"
    MISS=$((MISS + 1))
  fi
done <<EOF
$(grep -o '<code>[^<]*</code>' "$ABS" | sed 's/^<code>//; s#</code>$##' | sort -u)
EOF
[ "$MISS" -eq 0 ] && echo "  ✅ ${NCHK} 件すべてある"

# --- 6. 地図帳の検証リビジョン ------------------------------------------------
echo "── 地図帳の検証リビジョン"
ATLAS="$ROOT/docs/code-atlas/index.md"
if [ -f "$ATLAS" ]; then
  REV="$(grep -E '検証リビジョン' "$ATLAS" | grep -oE '[0-9a-f]{40}' | head -1)"
  if [ -z "$REV" ]; then
    warn "地図帳の index.md に検証リビジョンが無い"
  elif grep -q "${REV:0:7}" "$ABS"; then
    echo "  ✅ ${REV:0:7}（地図帳と同じ）"
  else
    warn "地図帳の検証リビジョン ${REV:0:7} が資料に書かれていない（古い地図帳から作った・書き忘れ）"
  fi
else
  warn "地図帳（docs/code-atlas/index.md）が無い"
fi

echo
echo "誤り ${ERR} 件・注意 ${WARN} 件"
[ "$ERR" -gt 0 ] && exit 1
exit 0
