// bom スキルの台本（.claude/skills/bom/scripts/ の写し。ここを直さず、スキルを直して写し直す）
//
// 暗号の棚卸し（docs/bom/crypto-inventory.json）の形と検査。
// CBOM の正本はこのファイル。ツール（cdxgen）は暗号を拾いきれない（2026-12 の試行で、TypeScript の
// 本番の JWT の検証〔jose の RS256〕を拾わなかった）ので、人と AI が書き、detect.mjs がコードとの食い違いを見張る。
// 書き方は .claude/skills/bom/references/inventory-guide.md。

/** CycloneDX 1.6 の cryptoProperties.assetType */
export const ASSET_TYPES = ["algorithm", "certificate", "protocol", "related-crypto-material"]

/** 使われる場面。production=本番で動く／build=ビルドと配備／test=テストだけ／platform=外部サービスの中 */
export const SCOPES = ["production", "build", "test", "platform"]

/** CycloneDX 1.6 の algorithmProperties.primitive */
export const PRIMITIVES = [
  "signature", "hash", "mac", "block-cipher", "stream-cipher", "pke", "kdf",
  "key-agree", "kem", "ae", "drbg", "combiner", "xof", "other", "unknown",
]

/** CycloneDX 1.6 の cryptoFunctions */
export const CRYPTO_FUNCTIONS = [
  "generate", "keygen", "encrypt", "decrypt", "digest", "tag", "keyderive",
  "sign", "verify", "encapsulate", "decapsulate", "other", "unknown",
]

/** CycloneDX 1.6 の relatedCryptoMaterialProperties.type */
export const MATERIAL_TYPES = [
  "private-key", "public-key", "secret-key", "key", "ciphertext", "signature",
  "digest", "initialization-vector", "nonce", "seed", "salt", "shared-secret",
  "tag", "additional-data", "password", "credential", "token", "other", "unknown",
]

/** CycloneDX 1.6 の protocolProperties.type */
export const PROTOCOL_TYPES = ["tls", "ssh", "ipsec", "ike", "sstp", "wpa", "other", "unknown"]

/** 確からしさ（コードや文書で確かめた／妥当な推測／推測） */
export const CONFIDENCES = ["🔵", "🟡", "🔴"]

const ID = /^[a-z0-9][a-z0-9-]*$/
const LOCATION = /^[^:\s]+(:\d+)?$/
/** "path:line 関数名"（暗号がライブラリの中で動く呼び出し） */
const CALL = /^([^:\s]+):(\d+) (\S+)$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** calls の 1 件を分ける（書き方が違えば undefined） */
export function parseCall(call) {
  const m = CALL.exec(call)
  return m ? { file: m[1], line: Number(m[2]), name: m[3] } : undefined
}

/** 形の誤りを文で返す（空なら正しい） */
export function validateInventory(inv) {
  const errors = []
  if (!inv || typeof inv !== "object") return ["棚卸しが JSON のオブジェクトでない"]
  if (!DATE.test(inv.reviewed ?? "")) errors.push("reviewed は YYYY-MM-DD で書く")
  if (!inv.scopeNote) errors.push("scopeNote（範囲の説明）が無い")
  if (!Array.isArray(inv.items)) {
    errors.push("items は配列")
    return errors
  }
  const seen = new Set()
  for (const item of inv.items) {
    const at = `items[${item.id ?? "?"}]`
    if (!ID.test(item.id ?? "")) errors.push(`${at}: id は英小文字・数字・ハイフン`)
    if (seen.has(item.id)) errors.push(`${at}: id が重複している`)
    seen.add(item.id)
    for (const key of ["name", "purpose", "provider"]) {
      if (!item[key]) errors.push(`${at}: ${key} が無い`)
    }
    if (!ASSET_TYPES.includes(item.assetType)) errors.push(`${at}: assetType が不正`)
    if (!SCOPES.includes(item.scope)) errors.push(`${at}: scope が不正`)
    if (!CONFIDENCES.includes(item.confidence)) errors.push(`${at}: confidence は 🔵・🟡・🔴`)
    if (!Array.isArray(item.locations)) errors.push(`${at}: locations は配列`)
    for (const loc of item.locations ?? []) {
      if (!LOCATION.test(loc)) errors.push(`${at}: 場所の書き方が不正: ${loc}`)
    }
    if (item.calls !== undefined && !Array.isArray(item.calls)) errors.push(`${at}: calls は配列`)
    const calls = Array.isArray(item.calls) ? item.calls : []
    for (const call of calls) {
      if (!parseCall(call)) errors.push(`${at}: calls の書き方が不正（"path:line 関数名"）: ${call}`)
    }
    if (item.scope !== "platform" && (item.locations ?? []).length === 0 && calls.length === 0) {
      errors.push(`${at}: platform 以外は locations（コードの場所）か calls（ライブラリの呼び出し）が要る`)
    }
    if (item.scope === "platform" && (item.evidence ?? []).length === 0) {
      errors.push(`${at}: platform は evidence（根拠）が要る`)
    }
    const detail = {
      algorithm: item.algorithm,
      certificate: item.certificate,
      "related-crypto-material": item.material,
      protocol: item.protocol,
    }[item.assetType]
    if (!detail) errors.push(`${at}: assetType に合う詳細（algorithm・certificate・material・protocol）が無い`)
    if (item.algorithm) {
      if (!PRIMITIVES.includes(item.algorithm.primitive)) errors.push(`${at}: primitive が不正`)
      for (const f of item.algorithm.cryptoFunctions ?? []) {
        if (!CRYPTO_FUNCTIONS.includes(f)) errors.push(`${at}: cryptoFunctions が不正: ${f}`)
      }
      const q = item.algorithm.nistQuantumSecurityLevel
      if (q !== undefined && !(Number.isInteger(q) && q >= 0 && q <= 6)) {
        errors.push(`${at}: nistQuantumSecurityLevel は 0〜6`)
      }
    }
    if (item.material && !MATERIAL_TYPES.includes(item.material.type)) errors.push(`${at}: material.type が不正`)
    if (item.protocol && !PROTOCOL_TYPES.includes(item.protocol.type)) errors.push(`${at}: protocol.type が不正`)
  }
  return errors
}

/** 弱いとされる暗号の名前（見直しの目安。使ってよい理由があれば notes に書く） */
const WEAK = /\b(MD5|MD4|SHA-?1|DES|3DES|TripleDES|RC4|RC2|Blowfish|ECB|RSA-?(512|768|1024)|PKCS1v15 encryption)\b/i

/**
 * 弱いとされる暗号を名乗る項目（警告ではなく、見直しの目安）。
 * 改ざん検知の識別子（Git のコミットの SHA-1 など）のように、安全性に頼らない使い方なら notes に理由を書く。
 */
export function weakItems(inv) {
  return (inv?.items ?? [])
    .filter((i) => WEAK.test(`${i.name} ${i.algorithm?.parameterSetIdentifier ?? ""}`))
    .map((i) => ({ id: i.id, name: i.name, scope: i.scope, explained: Boolean(i.notes) }))
}
