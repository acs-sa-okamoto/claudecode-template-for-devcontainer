# 暗号の棚卸しの書き方（crypto-inventory.json）

bom スキルの init・update で読む。棚卸しは **CBOM の正本**で、`cbom.cdx.json` はここから機械的に作る。
ツール（cdxgen の CBOM の機能）は暗号を拾いきれない（2026-12 の試行で、TypeScript の本番の JWT の検証〔ライブラリ jose の RS256〕を拾わず、テストとビルドのハッシュだけを拾った）。だから AI と人が、根拠を確かめながら書く。

## 1. 何を探すか（範囲は「すべて」）

上から順に探す。見つけたものは 1 つの使い方につき 1 項目にする（同じ SHA-256 でも、目的が違えば別の項目）。

| 区分 | 探し方 | よくある項目 |
|---|---|---|
| **自分たちのコード（本番）** | `node scripts/bom/bom.mjs scan` の ⚠️ の行を 1 つずつ読む。地図帳（`docs/code-atlas/`）があれば、認証・署名・暗号化を扱う区画のページも読む | JWT の検証・署名、パスワードのハッシュ、データの暗号化、HMAC の署名（Webhook の検証）、乱数（トークン・ID の生成） |
| **自分たちのコード（ビルド・テスト）** | scan の結果のうち、ビルドの台本とテストのファイル | 生成物の名前のハッシュ、テスト用の鍵と署名 |
| **依存ライブラリの暗号** | 上で見つけた使用が、どのライブラリの関数か。SBOM の部品の名前（`group/name`）を `library` に書く | jose・jsonwebtoken・bcrypt・cryptography・Spring Security など |
| **外部サービスの中（platform）** | 運用の文書（`docs/operations.md`）・README・環境変数の一覧（`.env.example`・`prep.md`）・デプロイの設定・CI の定義 | TLS と証明書、IdP のトークンの署名、API トークン、クライアントシークレット、サービスのトークン |
| **改ざん検知（build）** | lockfile、CI の定義（Action のハッシュ固定）、コンテナのイメージ（digest 固定） | lockfile の integrity（npm・pnpm は SHA-512）、Action のコミットの SHA-1、イメージの SHA-256 digest |
| **この仕組み自身** | ひな形に最初から入っている | 部品表の完全版の通し番号（乱数の UUID） |

**含めないもの**: 外部サービスが自分のために内部で使う暗号（保管時の暗号化など。このシステムから設定も確認もできない）。含めない理由は `scopeNote` に書く。

## 2. 項目の書き方

```json
{
  "id": "api-jwt-rs256",
  "name": "RS256（IdP の発行した JWT の署名を確かめる）",
  "assetType": "algorithm",
  "scope": "production",
  "purpose": "API が、IdP の付けた JWT の署名・宛先・発行者・期限を確かめ、ログインした本人かを判定する。RS256 以外の alg は受け付けない",
  "provider": "検証はライブラリ jose（自分たちのコードが呼ぶ）。署名は IdP",
  "library": "jose",
  "locations": ["src/auth/verify-jwt.ts:20", "src/auth/verify-jwt.ts:98"],
  "confidence": "🔵",
  "oid": "1.2.840.113549.1.1.11",
  "algorithm": {
    "primitive": "signature",
    "cryptoFunctions": ["verify"],
    "parameterSetIdentifier": "RSASSA-PKCS1-v1_5 with SHA-256",
    "nistQuantumSecurityLevel": 0
  },
  "pqc": "RSA は量子計算機で破られる。署名の方式は IdP が決めるので、IdP が耐量子の署名に移ったら受け付ける alg を合わせる",
  "notes": "鍵の長さは IdP の公開鍵による（リポジトリでは確かめていない）"
}
```

| 項目 | 書き方 |
|---|---|
| `id` | 英小文字・数字・ハイフン。CBOM の `bom-ref` は `crypto:<id>`。一度付けたら変えない（PR の差分を id で追う） |
| `name` | 何の暗号かと、何のためか（括弧の中）。人が一覧で読む |
| `assetType` | `algorithm`（アルゴリズム）／`related-crypto-material`（鍵・トークン・シークレット・ハッシュ値）／`certificate`（証明書）／`protocol`（TLS など） |
| `scope` | `production`／`build`／`test`／`platform` |
| `purpose` | 何のために使うか。失敗したら何が起きるかも書けるなら書く |
| `provider` | 誰が実装・管理しているか（自分たちのコード／ライブラリ名／外部サービス名） |
| `library` | ライブラリが提供する暗号なら、SBOM の部品の名前（scope 付きなら `@scope/name`）。`check` が SBOM に在るかを確かめる |
| `locations` | `"path:line"`（その行）か `"path"`（ファイル全体）。**scan の ⚠️ の行をすべて、どれかの項目で覆う**。手がかりが多いファイル（テストの部品・暗号の台本）は `"path"` でまとめてよい。platform は空でよい。`calls` を書いた項目も空でよい |
| `calls` | 任意。**暗号がライブラリの中で動く呼び出し**（例: Supabase の `signInWithOAuth`・`getUser`）を `"path:line 関数名"` で書く（例: `"src/auth/login.ts:28 signInWithOAuth"`）。scan の ⚠️ に出ない行だけに使い、⚠️ の行は `locations` に書く。`check` は、その行に関数名が在るかを確かめる |
| `evidence` | コードの外の根拠（`docs/operations.md:62` のような文書の行）。platform では必須。行のずれは確かめないので、コードの行は書かない（`locations` か `calls` に書く） |
| `confidence` | 🔵 コードか文書で確かめた／🟡 妥当な推測（外部サービスの既定など）／🔴 推測。🟡・🔴 は `notes` に何が未確認かを書く |
| `oid` | 分かるものだけ（下の表）。推測で書かない |
| `algorithm` | `primitive`（signature・hash・mac・block-cipher・ae・pke・kdf・key-agree・kem・drbg など）、`cryptoFunctions`（sign・verify・digest・encrypt・decrypt・keygen・keyderive・generate・tag など）、`parameterSetIdentifier`（方式の詳しい名前）、`nistQuantumSecurityLevel` |
| `material` | `type`（private-key・public-key・secret-key・token・credential・password・digest など）、`format`（JWK・PEM など）、`size`（ビット） |
| `certificate` | `subjectName`・`issuerName`・`certificateFormat`（分かるものだけ。値は公開の情報に限る） |
| `protocol` | `type`（tls・ssh など）、`version`（「1.2 以上」など） |
| `pqc` | 耐量子暗号への移行の見通し（誰が決めるか・何を待つか） |
| `notes` | 期限・保管場所・入れ替えの手順の場所・未確認のこと。弱いとされる暗号を使う理由 |

**secret の値は絶対に書かない。** 名前（環境変数の名前・シークレットの名前）と置き場所（GitHub の Secrets・クラウドのシークレットの管理）だけを書く。

**ライブラリの中で動く暗号の見落としに注意。** 認証の SDK（Supabase・Firebase・Auth0 など）の呼び出しは、名前に暗号の手がかりが無く、`scan` に出ない。`calls` に書いた行のずれは `check` が知らせるが、**同じ関数を別の場所で新しく呼び始めても知らせない**。認証・決済・暗号化のライブラリを使うコードを変えたら、呼び出しを検索して `calls` を見直す。

## 3. 量子計算機に対する強さ（nistQuantumSecurityLevel）

| 区分 | 例 |
|---|---|
| 0（量子計算機で破られる） | RSA・ECDSA・EdDSA・ECDH・DH（鍵の長さによらない） |
| 1 | AES-128、ML-KEM-512 |
| 2 | SHA-256（衝突）、ML-DSA-44 |
| 3 | AES-192、ML-KEM-768、ML-DSA-65 |
| 4 | SHA-384（衝突） |
| 5 | AES-256、ML-KEM-1024、ML-DSA-87 |

HMAC・ハッシュの用途（改ざん検知・識別子）で区分がはっきりしないときは書かない（省略できる）。

## 4. よく使う OID

| 方式 | OID |
|---|---|
| RS256（sha256WithRSAEncryption） | 1.2.840.113549.1.1.11 |
| RS384 / RS512 | 1.2.840.113549.1.1.12 / 1.2.840.113549.1.1.13 |
| RSASSA-PSS | 1.2.840.113549.1.1.10 |
| rsaEncryption（RSA の鍵） | 1.2.840.113549.1.1.1 |
| ES256 / ES384 / ES512（ecdsa-with-SHA256/384/512） | 1.2.840.10045.4.3.2 / .3 / .4 |
| Ed25519 / X25519 | 1.3.101.112 / 1.3.101.110 |
| SHA-256 / SHA-384 / SHA-512 | 2.16.840.1.101.3.4.2.1 / .2 / .3 |
| SHA-1 / MD5 | 1.3.14.3.2.26 / 1.2.840.113549.2.5 |
| HMAC-SHA256 | 1.2.840.113549.2.9 |
| AES-128-GCM / AES-256-GCM / AES-256-CBC | 2.16.840.1.101.3.4.1.6 / .1.46 / .1.42 |
| PBKDF2 | 1.2.840.113549.1.5.12 |

## 5. 書き終えたら

1. `node scripts/bom/bom.mjs generate` を実行し、「棚卸しを見直してください」が出なくなるまで直す。
2. `node scripts/bom/bom.mjs check` で、5 行すべてが ✅ になることを確かめる。
3. 「見直しの目安：弱いとされる暗号」に出た項目は、使ってよい理由を `notes` に書くか、使うのをやめる計画を報告に書く（棚卸しで勝手にコードを直さない）。
4. `reviewed` を今日の日付にする。
