#!/usr/bin/env bash
# check-secrets.sh のテスト。使い捨てのリポジトリを作って動かす（ネットワークは使わない）。
# 1 件ずつ別のフォルダで、同時に 6 件ずつ動かす（Windows の Git Bash はプロセスの起動が遅いため）
#   bash <beam-sync>/tests/check-secrets.test.sh
#
# 本物に見える値をこのファイルに書かない（この台本自身や GitHub の検査に掛かるため、実行時に組み立てる）。
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK="$HERE/../scripts/check-secrets.sh"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

rep() { local s=""; for _ in $(seq 1 "$2"); do s="$s$1"; done; printf '%s' "$s"; }
V="Zq7$(rep k9 8)"                              # 値らしい文字列（意味は無い）
PEM="-----BEGIN $(printf 'RSA') PRIVATE $(printf 'KEY')-----"
GHP="gh""p_$(rep a1 18)"
AWS="AK""IA$(rep Q7 8)"

new_repo() { # リモートに main がある状態から始める
  rm -rf "$W/r" "$W/o.git"
  git init -q --bare -b main "$W/o.git"; git init -q -b main "$W/r"; cd "$W/r" || exit 9
  git config user.email t@example.com; git config user.name t; git config commit.gpgsign false
  echo a > a.txt; git add -A; git commit -qm init; git remote add origin "$W/o.git"; git push -q -u origin main 2>/dev/null
}
check() { # $1=名前 $2=期待する終了コード $3=出力に含むもの（省略可）
  local out rc; out="$(bash "$CHECK" 2>&1)"; rc=$?
  if [ "$rc" -eq "$2" ] && { [ -z "${3:-}" ] || printf '%s' "$out" | grep -qF -- "$3"; } \
     && ! printf '%s' "$out" | grep -qF -e "$V" -e "$GHP" -e "$AWS"; then
    echo "  ✅ $1"
  else
    echo "  ❌ $1（終了コード $rc、期待 $2）"; printf '%s\n' "$out" | sed 's/^/       /'
  fi
}


# ── 止める
case_01() {
  new_repo; mkdir k; echo x > k/server.pem; git add -A;
  check "鍵のファイル名" 1 "k/server.pem  【鍵・証明書のファイル】 ファイル名  指紋"
}
case_02() {
  new_repo; echo '{}' > client_secret_1.json; git add -A;
  check "認証情報のファイル名" 1 "認証情報"
}
case_03() {
  new_repo; mkdir 設定; echo A=1 > 設定/.env; git add -A;
  check "日本語のフォルダの下の .env" 1 "設定/.env"
}
case_04() {
  new_repo; echo A=1 > "my file.env"; mkdir "a b"; echo A=1 > "a b/.env"; git add -A; check "空白を含むパスの .env" 1 "a b/.env"
}
case_05() {
  new_repo; echo "$PEM" > memo.txt; git add -A;
  check "名前では分からない秘密鍵" 1 "memo.txt:1"
}
case_06() {
  new_repo; printf 'x\ny\nDB_PASSWORD=%s\n' "$V" > prep.md; git add -A;
  check "文書に書いた値（行番号）" 1 "prep.md:3"
}
case_07() {
  new_repo; echo "| API_KEY | \`$V\` |" > t.md; git add -A;
  check "表に書いた値" 1 "t.md:1"
}
case_08() {
  new_repo; echo "パスワード：$V" > t.md; git add -A;
  check "日本語の項目名" 1 "t.md:1"
}
case_09() {
  new_repo; echo "const t = '$GHP'" > a.test.ts; git add -A;
  check "テストの中でも、形の決まったトークン" 1 "GitHub"
}
case_10() {
  new_repo; echo "k: $AWS" > c.yml; git add -A;
  check "AWS のアクセスキー" 1 "AWS"
}
case_11() {
  new_repo; echo "u=postgres://app:$V@db.internal.co.jp:5432/x" > c.txt; git add -A; check "パスワード入りの接続先" 1 "接続先"
}
case_12() {
  new_repo; printf 'a\n++ b/zzz\nx %s\n' "$GHP" > d.txt; git add -A;
  check "差分の見出しに似た行があっても場所がずれない" 1 "d.txt:3"
}
case_13() {
  new_repo; echo "$GHP" > z.txt; git add -A; git commit -qm add; check "コミット済みで、まだ push していないもの" 1 "コミット"
  git rm -q z.txt; git commit -qm rm;
  check "後のコミットで消したもの" 1 "z.txt"
}
case_14() {
  new_repo; for i in 1 2 3; do echo "$GHP" > z.txt; git add -A; git commit -qm "a$i"; git rm -q z.txt; git commit -qm "r$i"; done; check "同じ行は 1 回だけ出す" 1 "1 件"
}
case_15() {
  new_repo; git checkout -q -b s; echo b > b.txt; git add -A; git commit -qm b; git checkout -q main; echo c > c.txt; git add -A; git commit -qm c
  git merge -q --no-commit --no-ff s >/dev/null 2>&1; echo "$GHP" > a.txt; git add -A; git commit -qm merge; check "マージのコミットで足したもの" 1 "a.txt"
}

# ── 通す
case_16() {
  new_repo;
  check "変更なし" 0
}
case_17() {
  new_repo; echo "TOKEN=" > .env.example; git add -A;
  check ".env.example（値なし）" 0
}
case_18() {
  new_repo; printf 'password: string\nconst token = await getToken2(req)\napiKey: process.env.API_KEY_2024\nsecret: ${{ secrets.X }}\nDB_PASSWORD=changeme123456\n' > a.ts; git add -A; check "型・関数・環境変数・仮の値" 0
}
case_19() {
  new_repo; printf '（パスワードは bcrypt/Argon2）\n(Ed25519PrivateKey|X25519PrivateKey|SecretKeySpec|Argon2X)\n"password": "password123"\n' > a.md; git add -A; check "説明文・正規表現・例のパスワード" 0
}
case_20() {
  new_repo; echo "TOKEN=" > .env.local.example; git add -A;
  check ".env.local.example（値なし）" 0
}
case_21() {
  new_repo; echo "u=postgres://postgres:postgres1@localhost:5432/x" > c.txt; git add -A; check "手元の接続先" 0
}
case_22() {
  new_repo; mkdir tests; echo "password: '$V'" > tests/a.ts; git add -A;
  check "テストの中の仮のパスワード" 0
}
case_23() {
  new_repo; echo "$GHP" > z.txt; git add -A; git commit -qm add; git push -q origin main 2>/dev/null; check "push 済みのもの（範囲の外）" 0
}
case_24() {
  new_repo; echo "$GHP" > a.txt; git add -A; git commit -qm x; git push -q origin main 2>/dev/null; echo ok > a.txt; git add -A; check "秘密を消す変更" 0
}

# ── 許可の一覧
case_25() {
  new_repo; echo "DB_PASSWORD=$V" > n.md; git add -A
  FP="$(bash "$CHECK" | sed -n 's/.*指紋 \([0-9a-f]*\).*/\1/p' | head -1)"
  echo "$FP  # n.md 例の値" > .beam-sync-allow; git add -A;
  check "人が確かめたものは通す" 0
  echo "DB_PASSWORD=${V}x1" > n.md; git add -A;
  check "行が変われば、もう一度止める" 1 "n.md"
}

# ── 確かめられないとき
case_26() {
  mkdir -p "$W/none"; cd "$W/none" || exit 9; GIT_CEILING_DIRECTORIES="$W" check "Git の外" 2
}

CASES="$(declare -F | sed -n 's/^declare -f \(case_[0-9]*\)$/\1/p')"
for c in $CASES; do
  while [ "$(jobs -rp | wc -l)" -ge 6 ]; do wait -n; done
  ( W="$WORK/$c"; mkdir -p "$W"; "$c" > "$WORK/$c.out" 2>&1 ) &
done
wait
for c in $CASES; do cat "$WORK/$c.out"; done > "$WORK/all"
cat "$WORK/all"
OK="$(grep -c '^  ✅' "$WORK/all")"; NG="$(grep -c '^  ❌' "$WORK/all")"
echo; echo "結果: 成功 $OK / 失敗 $NG"
# 途中で落ちたケースを見逃さないよう、件数も確かめる（ケースを足したら増やす）
[ "$NG" -eq 0 ] && [ "$OK" -eq 28 ]
