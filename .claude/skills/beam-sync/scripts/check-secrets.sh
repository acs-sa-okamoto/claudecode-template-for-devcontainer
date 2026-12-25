#!/usr/bin/env bash
# check-secrets.sh — push の前に、秘密らしいファイルと値が混ざっていないかを確かめる
#
# 見る範囲: 「これから push されるもの」すべて。
#   1) ステージ済みの変更
#   2) まだリモートに無いコミット（power の各工程や power6 が先に作ったコミットも含む。
#      後のコミットで消していても、履歴ごと push されるので 1 つずつ見る）
#
# 見るもの: ファイル名（鍵・認証情報らしい名前）と、足された行の中身（鍵・トークンの形、項目名と値の組）。
#
# 値は絶対に表示しない（P0-LOG-1）。出すのは、場所・種類・指紋（下の許可の一覧に書くためのハッシュ）だけ。
#
# 限界: 決まった形の秘密しか拾えない。バイナリの中身は見ない。通ったことは「秘密が無い」ことの証明ではない。
#
# 許可の一覧: .beam-sync-allow（リポジトリ直下。コミットする＝PR で人が見られる。本家へ出す PR には入れない）
#   人が「秘密ではない」と確かめたものだけを、1 行に 1 つ「<指紋>  # 場所 種類 理由」で書く。
#   指紋は「種類・ファイル・行の中身」から作るので、行が変われば、もう一度確かめることになる。
#
# 使い方（対象のリポジトリの中で実行）: bash <beam-sync>/scripts/check-secrets.sh
#
# 終了コード: 0 = 見つからない ／ 1 = 疑わしいものがある（push しない。人に聞く）
#            2 = 確かめられなかった（push しない）
#
# git・awk・grep・sed だけで動く（コンテナ・WSL・Git Bash のどれでも同じに動かすため）。

set -uo pipefail
export LC_ALL=C

cannot() { echo "SECRET_CHECK_FAILED: 確かめられませんでした（$1）。push しないでください。" >&2; exit 2; }

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || cannot "Git のリポジトリの中ではありません"
cd "$ROOT" || cannot "リポジトリの根へ移れません"

umask 077
TMP="$(mktemp -d)" || cannot "一時フォルダを作れません"
trap 'rm -rf "$TMP"' EXIT

ALLOW=".beam-sync-allow"

# ── 1. 差分を集める ──────────────────────────────
# 利用者の git の設定（外部の差分ツール・接頭辞・色）に左右されないように、形を固定する。
OPTS=(--no-color --no-ext-diff --no-textconv --no-renames --src-prefix=a/ --dst-prefix=b/)
G=(git -c core.quotepath=false)

"${G[@]}" diff --cached -U0 "${OPTS[@]}" > "$TMP/diff" 2>"$TMP/err" || cannot "ステージの差分を読めません"
"${G[@]}" diff --cached --name-only --diff-filter=d --no-renames -z > "$TMP/names0" 2>"$TMP/err" || cannot "ステージの一覧を読めません"
if git rev-parse --verify --quiet HEAD >/dev/null; then
  # -c: マージコミットは、どの親とも違う部分だけを出す
  "${G[@]}" log -p -c -U0 "${OPTS[@]}" --format='commit %h' HEAD --not --remotes >> "$TMP/diff" 2>"$TMP/err" \
    || cannot "コミットの差分を読めません"
  "${G[@]}" log -c --name-only --diff-filter=d --no-renames -z --format= HEAD --not --remotes >> "$TMP/names0" 2>"$TMP/err" \
    || cannot "コミットの一覧を読めません"
fi
# 名前の中の改行は ? に置き換える（1 行に 1 つの形を保つため）
tr '\n\0' '?\n' < "$TMP/names0" | sed 's/^?*//' | grep -v '^$' | sort -u > "$TMP/names"

# ── 2. 差分を「場所」と「中身」の 2 つのファイルに分ける（同じ行番号が対応する） ──
# 中身の行は必ず + - 空白 \ のどれかで始まるので、それ以外で始まる行だけを構造として読む。
awk -v loc="$TMP/loc" -v txt="$TMP/txt" '
  BEGIN { c = "ステージ"; printf "" > loc; printf "" > txt }
  /^commit / { c = "コミット " $2; hunk = 0; next }
  /^diff /   { hunk = 0; file = ""; next }
  /^@@/ {
    hunk = 1
    match($0, /^@+/); cols = RLENGTH - 1               # 親の数（マージは 2 以上）
    s = $0; sub(/^@+ [^+]*\+/, "", s); line = s + 0
    next
  }
  !hunk && /^\+\+\+ / {
    file = substr($0, 5); sub(/\t$/, "", file); gsub(/^"|"$/, "", file); sub(/^b\//, "", file)
    next
  }
  hunk && /^[-+ ]/ {
    mark = substr($0, 1, cols)
    if (mark ~ /-/) next
    if (mark ~ /\+/) {
      t = substr($0, cols + 1); sub(/\r$/, "", t)
      print file "\t" line "\t" c > loc
      print t > txt
    }
    line++
  }
' "$TMP/diff" || cannot "差分を読み取れません"
[ "$(wc -l < "$TMP/loc")" -eq "$(wc -l < "$TMP/txt")" ] || cannot "差分の行がそろいません"

# ── 3. 調べる ─────────────────────────────────
: > "$TMP/hits"
fingerprint() { printf '%s\n' "$1" | git hash-object --stdin | cut -c1-16; }
is_allowed() { [ -f "$ALLOW" ] && grep -qE "^$1([[:space:]]|\$)" "$ALLOW"; }
hit() { # $1=種類 $2=ファイル $3=行（名前のときは空） $4=どこ $5=指紋の材料
  local fp; fp="$(fingerprint "$1|$2|$5")"
  is_allowed "$fp" && return 0
  grep -qF "$fp" "$TMP/hits" && return 0            # 同じ行が別のコミットにもあるときは 1 回だけ出す
  printf '%s\t%s\t%s\t%s\t%s\n' "$2" "${3:--}" "$1" "$fp" "$4" >> "$TMP/hits"
}

# 3-1. ファイル名
while IFS= read -r f; do
  b="$(printf '%s' "${f##*/}" | tr 'A-Z' 'a-z')"
  kind=""
  case "$b" in
    .env.example|.env.sample|.env.template|.env.*.example|.env.*.sample|.env.*.template) ;;
    .env|.env.*) kind="環境変数のファイル" ;;
    *.pub) ;;
    *.pem|*.key|*.p8|*.p12|*.pfx|*.jks|*.keystore|*.ppk|*.kdbx|id_rsa*|id_dsa*|id_ecdsa*|id_ed25519*) kind="鍵・証明書のファイル" ;;
    credentials|credentials.json|client_secret*.json|service-account*.json|service_account*.json|serviceaccount*.json|*-adminsdk-*.json|*firebase-adminsdk*.json)
      kind="認証情報のファイル" ;;
    .netrc|_netrc|.git-credentials|.pgpass|.pypirc|.htpasswd|.dockercfg) kind="認証情報のファイル" ;;
    secrets.json|secrets.yml|secrets.yaml|secrets.toml|secret.json|secret.yml|secret.yaml) kind="認証情報のファイル" ;;
    *.tfstate|*.tfstate.backup) kind="Terraform の状態（秘密を平文で含む）" ;;
  esac
  [ -n "$kind" ] && hit "$kind" "$f" "" "ファイル名" "name"
done < "$TMP/names"

# 3-2. 中身。$1=種類 $2=拾う形 $3=外す形（空なら無し） $4=外すファイル（空なら無し） $5=大文字小文字を区別しない（i）
scan() {
  local kind="$1" re="$2" not="${3:-}" notfile="${4:-}" ci="${5:-}" n t rc
  grep -anE${ci} -e "$re" "$TMP/txt" > "$TMP/m"; rc=$?
  [ "$rc" -le 1 ] || cannot "「$kind」の検査が動きません"
  while IFS=: read -r n t; do
    [ -n "$n" ] || continue
    if [ -n "$not" ] && ! printf '%s\n' "$t" | grep -aoE${ci} -e "$re" | grep -aqviE -e "$not"; then continue; fi
    IFS=$'\t' read -r file line where < <(sed -n "${n}p" "$TMP/loc")
    [ "$file" = "$ALLOW" ] && continue
    if [ -n "$notfile" ] && printf '%s\n' "$file" | grep -qiE -e "$notfile"; then continue; fi
    hit "$kind" "$file" "$line" "$where" "$t"
  done < "$TMP/m"
}

scan "秘密鍵" '-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY'
scan "Google のサービスアカウントの鍵" '"private_key(_id)?"[[:space:]]*:[[:space:]]*"[^"]{20,}'
scan "AWS のアクセスキー" '(^|[^A-Za-z0-9])(AKIA|ASIA)[A-Z0-9]{16}([^A-Za-z0-9]|$)' 'EXAMPLE'
scan "GitHub のトークン" '(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})'
scan "GitLab のトークン" 'glpat-[A-Za-z0-9_-]{20,}'
scan "Google の API キー" '(AIza[A-Za-z0-9_-]{35}|GOCSPX-[A-Za-z0-9_-]{20,})'
scan "Slack のトークン・Webhook" '(xox[abeprs]-[A-Za-z0-9-]{10,}|hooks\.slack\.com/services/T[A-Za-z0-9]+/B[A-Za-z0-9]+/[A-Za-z0-9]+)'
scan "LLM・決済などの API キー" '(^|[^A-Za-z0-9_-])(sk-ant-[A-Za-z0-9_-]{20,}|sk-(proj-)?[A-Za-z0-9_]{32,}|[sr]k_live_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{24,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,})'
scan "Notion のトークン" '(^|[^A-Za-z0-9_])(ntn_[A-Za-z0-9]{40,}|secret_[A-Za-z0-9]{43})([^A-Za-z0-9]|$)'
scan "npm のトークン" '(npm_[A-Za-z0-9]{36}|_authToken[[:space:]]*=[[:space:]]*[A-Za-z0-9_-]{16,})'
scan "JWT" 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'
# 例に書く接続先（手元・コンテナ内の名前）と、変数・伏せ字は外す
scan "パスワード入りの接続先" '[a-z][a-z0-9+.-]*://[^][:space:]/:@"'"'"'`<>[{}$]+:[^][:space:]/@"'"'"'`<>[{}$]{3,}@[^][:space:]/"'"'"'`)[]+' \
  '@(localhost|127\.0\.0\.1|host\.docker\.internal|db|database|postgres|postgresql|mysql|mariadb|redis|mongo|rabbitmq|host|hostname|[a-z.-]*example\.(com|org|net|co\.jp))(:|$)|:(\*+|x+|password|pass|pwd)@'

# 項目名と値の組（DB_PASSWORD=… ／ "apiKey": "…" ／ | API_KEY | … |）。
# 英字と数字の両方を含む 12 文字以上の値だけを拾う。テストのコードには仮の値が多いので、この検査だけは外す
# （上の、形の決まった検査はテストにもかかる）。
KEY='(password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|credential|パスワード|暗証|秘密鍵|トークン|キー)'
SEP='[A-Za-z0-9_-]*["'"'"'`*]*([[:space:]]*(:=|=|:|：|＝)[[:space:]]*|[[:space:]]+\|[[:space:]]+)["'"'"'`]?'
VAL='([A-Za-z0-9+/_~!@#%^&*-]*[A-Za-z][A-Za-z0-9+/_~!@#%^&*-]*[0-9]|[A-Za-z0-9+/_~!@#%^&*-]*[0-9][A-Za-z0-9+/_~!@#%^&*-]*[A-Za-z])[A-Za-z0-9+/_~!@#%^&*=-]*'
NOTVAL='example|dummy|sample|placeholder|change[_-]?me|password[0-9]+$|your[_-]|xxxx|\*\*\*|process\.env|import\.meta|os\.environ|getenv|(^|[^a-z])(test|fake|mock)([^a-z]|$)|sha(256|384|512)-'
TESTS='(^|/)(tests?|__tests__|__mocks__|e2e|fixtures?|spec)/|[._-](test|spec|node-test)\.[a-z]+$|(^|/)test_[^/]*\.py$'
LOCKS='(^|/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|poetry\.lock|uv\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock)$|\.cdx\.json$'
scan "項目名と値の組" "${KEY}${SEP}${VAL}" "$NOTVAL" "$TESTS|$LOCKS" i

# ── 4. 報告 ───────────────────────────────────
if [ ! -s "$TMP/hits" ]; then
  echo "SECRET_CHECK_OK: 決まった形の秘密は見つかりませんでした（ファイル $(wc -l < "$TMP/names" | tr -d ' ') 件・追加 $(wc -l < "$TMP/loc" | tr -d ' ') 行）"
  exit 0
fi

echo "SECRET_CHECK_STOP: 秘密らしいものが $(sort -u "$TMP/hits" | wc -l | tr -d ' ') 件あります。push しないで、人に確かめてください（値は表示しません）。"
sort -u "$TMP/hits" | while IFS=$'\t' read -r f l k fp w; do
  [ "$l" = "-" ] && l="" || l=":$l"
  echo "  - ${f}${l}  【$k】 $w  指紋 $fp"
done
exit 1
