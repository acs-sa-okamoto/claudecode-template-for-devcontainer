# SBOM と CBOM

{{システム名}} の**部品表**です。何に依存していて（SBOM）、どんな暗号を使っているか（CBOM）を、機械が読める形で持ちます。脆弱性が公表されたときに「使っているか」をすぐ照合し、暗号の見直し（弱い暗号・耐量子暗号への移行）に備えるためのものです。

| ファイル | 中身 | 作り方 |
|---|---|---|
| `sbom.cdx.json` | SBOM。依存しているライブラリと、その版・ライセンス・ハッシュ・依存の関係（CycloneDX {{版}}） | `node scripts/bom/bom.mjs generate` が cdxgen で作る（手で直さない） |
| `crypto-inventory.json` | **暗号の棚卸し（CBOM の正本）**。使っている暗号・鍵・証明書・プロトコルと、何のために・どこで使うか | 人と AI が書く |
| `cbom.cdx.json` | CBOM。棚卸しを CycloneDX の形にしたもの（暗号は `cryptographic-asset` の部品。ライブラリの暗号は SBOM の部品と `provides` でつなぐ） | `generate` が棚卸しから作る（手で直さない） |
| `bom.config.json` | 設定（作成者・cdxgen の版と種類・SBOM から外す場所・暗号の手がかりを探す場所） | 人が書く |

コミットする 2 つの `.cdx.json` からは、実行のたびに変わる項目（通し番号・作成日時・日時を含む説明）を外しています。同じコードからは同じ中身になるので、PR の差分で「何が変わったか」を読めます。日時の入った完全版は、main に入るたびに CI が作って Actions の成果物に 90 日残します。

## いつ更新するか

依存（{{依存のファイル}}）を変えたとき、または暗号を使うコードを足した・変えたとき。

1. 暗号を足した・変えたなら、先に `crypto-inventory.json` を直す（下の「棚卸しの書き方」）。
2. `node scripts/bom/bom.mjs generate` を実行する（cdxgen をネットワークから取るので、初回は数十秒かかる）。
3. 「棚卸しを見直してください」と出たら直し、もう一度 2 を実行する。
4. `docs/bom/` の変更をコミットする。

更新を忘れても、PR で CI（`.github/workflows/bom.yml`）が知らせます。**今は警告だけで、PR は止めません**（同じ入力から同じ結果になることを確かめる期間。安定したら `--strict` を付けて失敗に切り替える）。知らせは PR の「Checks」の警告の注記と、実行の要約欄（Summary）に出ます。手元でも `node scripts/bom/bom.mjs check` で同じ確認ができます。

cdxgen の失敗などで**確かめられなかったとき**は、警告ではなく失敗（赤）になります。緑のまま何も確かめていない状態を作らないためです。多くはネットワークの一時的な失敗なので、まず再実行してください。

| コマンド | すること |
|---|---|
| `node scripts/bom/bom.mjs generate` | SBOM と CBOM を作り直して `docs/bom/` に書く |
| `node scripts/bom/bom.mjs check` | 作り直したものとコミットされたものを比べて知らせる（ファイルは書かない） |
| `node scripts/bom/bom.mjs scan` | コードの中の暗号の使用の手がかりを一覧にする（✅ 棚卸しにある／⚠️ 無い） |
| `node scripts/bom/bom.mjs diff <git の版>` | その版から今までの依存と暗号の変化を要約する（PR の説明・レビュー） |

## 棚卸しの書き方（`crypto-inventory.json`）

- **範囲**: `scopeNote` のとおり。自分たちのコード（本番・ビルド・テスト）、依存ライブラリが提供する暗号、外部サービスの中で {{システム名}} のために動く暗号・鍵・トークン、依存とワークフローの改ざん検知のハッシュ。
- **secret の値は書かない**。名前と置き場所だけ。
- `scope`: `production`（本番で動く）／`build`（ビルド・配備）／`test`（テストだけ）／`platform`（外部サービスの中）。
- `locations`: コードの場所。`"path:line"`（その行）か `"path"`（ファイル全体。テストの部品など手がかりが多いファイル）。`platform` は空でよいが、代わりに `evidence`（根拠の文書の行）が要る。
- `confidence`: 🔵（コードか文書で確かめた）／🟡（妥当な推測。例: 外部サービスの既定）／🔴（推測）。
- `algorithm.nistQuantumSecurityLevel`: 量子計算機に対する強さ（0〜6。RSA・楕円曲線は 0）。`pqc` に移行の見通しを書く。
- 弱いとされる暗号（MD5・SHA-1 など）を、安全性に頼らない使い方（キャッシュのキー・Git の識別子）で使うときは、`notes` に理由を書く。
- 書き方の誤り・コードとの食い違いは `check` が知らせる:
  - **棚卸しに無い暗号の使用**: コードの中の暗号の名前・API（`createHash(`・`jwtVerify`・`"RS256"` など）を拾い、どの項目の `locations` にも無いもの。import などの取り込みの行は数えない。
  - **棚卸しの場所のずれ**: 書いた行に暗号の手がかりが無い（コードが動いて行がずれた）・ファイルが無い。

## 生成ツールと台本

- SBOM は [cdxgen](https://github.com/CycloneDX/cdxgen)（OWASP CycloneDX）で作る。版は `bom.config.json` の `cdxgen.version` で固定し、`npx` で実行のたびに取る。
  - アプリの依存には入れない。入れると依存が大きく増え、cdxgen 自身の依存の脆弱性が監査に出て、SBOM に cdxgen 自身が混ざるため。
  - `pnpm dlx` は使わない。cdxgen 13.9.0 は pnpm 12 以上を求め、それより古い pnpm では、キャッシュの無い CI で断られるため。
  - 版を上げるときは、公開から 1 週間以上たった版にする。上げた PR では SBOM の差分が大きく出ることがある。
- CBOM はツールに任せない。ツールは暗号を拾いきれない（本番の JWT の検証を拾わなかった例がある）ので、棚卸しを正本にし、台本がコードとの食い違いを見張る。
- `scripts/bom/` の台本は、bom スキル（`.claude/skills/bom/scripts/`）の写し。**ここを直さず**、スキルを直してから bom スキルの `upgrade` で写し直す。テストはスキルの側にある。

## 形式

CycloneDX {{版}} の JSON。CBOM を扱えるのが CycloneDX だけなので、SBOM もそろえた。SPDX を求められたら、cdxgen か Syft で変換して出す（コミットはしない）。
