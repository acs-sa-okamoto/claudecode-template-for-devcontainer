// bom スキルの台本（.claude/skills/bom/scripts/ の写し。ここを直さず、スキルを直して写し直す）
//
// コードの中の暗号の使用を拾い、棚卸し（crypto-inventory.json）と食い違っていないかを見張る。
// 拾うのは「暗号の名前・暗号の API・暗号のライブラリの呼び出し」の文字列だけ（構文は解析しない）。
// 漏れなく拾うことより、棚卸しに無い新しい使用に気づくことを目的にする。
// import・using などの取り込みの行は数えない（ライブラリを入れただけでは使用とみなさない）。
//
// 確かめた言語: JavaScript・TypeScript（2026-12 に実在のリポジトリで試した）。
// ほかの言語の規則は未検証（🟡）。初めて使うリポジトリで、拾いすぎ・拾い漏れを確かめて直す。

import { parseCall } from "./inventory.mjs"

/** どの言語でも拾う、暗号の名前の文字列（引用符で囲まれたもの） */
const NAME_LITERAL =
  /["'`]((RS|PS|ES|HS)(256|384|512)|EdDSA|Ed25519|Ed448|X25519|X448|SHA-?(1|224|256|384|512)|SHA3-(256|384|512)|sha(1|224|256|384|512)|md5|AES(-\d+)?-(GCM|CBC|CTR|ECB|KW)|aes-\d+-(gcm|cbc|ctr|ecb)|ChaCha20(-Poly1305)?|RSA-OAEP|RSA-PSS|RSASSA-PKCS1-v1_5|ECDSA|ECDH|HMAC(-?SHA-?\d+)?|PBKDF2(WithHmacSHA\d+)?|HKDF|bcrypt|argon2(id|i|d)?|scrypt|ML-KEM(-\d+)?|ML-DSA(-\d+)?|SLH-DSA[\w-]*)["'`]/i

/**
 * 言語ごとの規則。
 * - ext: 対象の拡張子
 * - patterns: 暗号の API の手がかり
 * - importStart(line) / importEnd(line, first, startLine): 取り込みの文の始まりと終わり
 *   （複数行にまたがるものを飛ばす。first は始まりの行か、startLine は始まりの行の中身）
 */
export const LANGUAGES = [
  {
    name: "JavaScript・TypeScript",
    ext: /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|astro|vue|svelte)$/,
    patterns: [
      // node:crypto
      /\b(createHash|createHmac|createCipheriv|createDecipheriv|createSign|createVerify|publicEncrypt|privateDecrypt|privateEncrypt|publicDecrypt|generateKeyPair(?:Sync)?|generateKey(?:Sync)?|pbkdf2(?:Sync)?|scrypt(?:Sync)?|hkdf(?:Sync)?|randomBytes|randomUUID|getRandomValues|createECDH|createDiffieHellman|timingSafeEqual)\s*\(/,
      // Web Crypto
      /\bsubtle\.(digest|sign|verify|encrypt|decrypt|importKey|exportKey|generateKey|deriveKey|deriveBits|wrapKey|unwrapKey)\b/,
      // jose
      /\b(jwtVerify|jwtDecrypt|compactVerify|flattenedVerify|generalVerify|compactDecrypt|createRemoteJWKSet|createLocalJWKSet|importSPKI|importPKCS8|importX509|importJWK|exportJWK|exportSPKI|exportPKCS8|SignJWT|EncryptJWT|CompactSign|CompactEncrypt|FlattenedSign|GeneralSign|generateSecret)\b/,
      // そのほかの暗号のライブラリの呼び出し（bcrypt・argon2・jsonwebtoken・tweetnacl・libsodium・node-forge・crypto-js）
      /\b(bcrypt|bcryptjs|argon2|jwt|jsonwebtoken|nacl|sodium|forge|CryptoJS)\.(hash|compare|verify|sign|decode|encrypt|decrypt|box|secretbox|AES|SHA\d+|MD5|HmacSHA\d+|PBKDF2|pki|md|cipher)\w*\b/,
    ],
    importStart: (line) => /^\s*import\b(?!\s*\()/.test(line),
    importEnd: (line) => /\bfrom\s+["'`]/.test(line) || /^\s*import\s+["'`]/.test(line) || /;\s*$/.test(line),
  },
  {
    name: "Python",
    ext: /\.(py|pyi)$/,
    patterns: [
      /\bhashlib\.\w+\s*\(/,
      /\bhmac\.(new|digest|compare_digest)\s*\(/,
      /\bsecrets\.(token_bytes|token_hex|token_urlsafe|randbits|choice)\s*\(/,
      /\bos\.urandom\s*\(/,
      // cryptography
      /\b(algorithms\.(AES|AES128|AES256|ChaCha20|TripleDES|Camellia|SM4)|modes\.(GCM|CBC|CTR|ECB|OFB|CFB|XTS)|hashes\.(SHA\d+|SHA3_\d+|MD5|SHA512_\d+|BLAKE2[bs])|padding\.(OAEP|PSS|PKCS1v15|MGF1)|(rsa|ec|dsa|dh|x25519|x448|ed25519|ed448)\.\w*generate\w*|Ed25519PrivateKey|Ed448PrivateKey|X25519PrivateKey|Fernet|MultiFernet|PBKDF2HMAC|Scrypt|HKDF|ConcatKDFHash|AESGCM|ChaCha20Poly1305|load_pem_private_key|load_pem_public_key|load_der_private_key|load_pem_x509_certificate)\b/,
      // PyCryptodome・PyJWT・passlib・bcrypt・argon2
      /\b(AES|DES3?|ARC4|Blowfish|ChaCha20|RSA|ECC|DSA|PKCS1_OAEP|PKCS1_v1_5|pss|pkcs1_15|SHA\d+|MD5|HMAC)\.(new|generate|import_key)\s*\(/,
      /\bjwt\.(encode|decode|PyJWKClient)\b/,
      /\bbcrypt\.(hashpw|checkpw|gensalt|kdf)\s*\(/,
      /\b(PasswordHasher|CryptContext|pbkdf2_sha256|argon2\.\w+)\b/,
      /\bssl\.(create_default_context|SSLContext|wrap_socket)\b/,
    ],
    importStart: (line) => /^\s*(import\s+[\w.]|from\s+[\w.]+\s+import\b)/.test(line),
    // "from x import (" は ")" まで、行末の "\" は続く限り
    importEnd: (line, first, startLine) =>
      /\(\s*$/.test(startLine) ? !first && /\)/.test(line) : !/\\\s*$/.test(line),
  },
  {
    name: "Java・Kotlin・Scala",
    ext: /\.(java|kt|kts|scala)$/,
    patterns: [
      /\b(MessageDigest|Cipher|Mac|Signature|KeyPairGenerator|KeyGenerator|SecretKeyFactory|KeyAgreement|KeyFactory|KeyStore|SSLContext|TrustManagerFactory|KeyManagerFactory|CertificateFactory)\.getInstance\s*\(/,
      /\bnew\s+(SecureRandom|SecretKeySpec|IvParameterSpec|GCMParameterSpec|PBEKeySpec|BCryptPasswordEncoder|Argon2PasswordEncoder|Pbkdf2PasswordEncoder|SCryptPasswordEncoder)\b/,
      /\b(Jwts\.(builder|parser|parserBuilder)|JWT\.(require|create|decode)|Algorithm\.(HMAC|RSA|ECDSA)\d+|SignatureAlgorithm\.\w+|MacAlgorithm\.\w+|Keys\.(hmacShaKeyFor|secretKeyFor|keyPairFor))\b/,
      /\b(DigestUtils\.(md5|sha1|sha256|sha512)\w*|Hashing\.(md5|sha1|sha256|sha512|hmac\w+))\s*\(/,
    ],
    importStart: (line) => /^\s*import\s+(static\s+)?[\w.*]+/.test(line),
    importEnd: () => true,
  },
  {
    name: "Go",
    ext: /\.go$/,
    patterns: [
      /\b(md5|sha1|sha256|sha512|sha3|hmac|aes|des|rc4|cipher|rsa|ecdsa|ed25519|ecdh|elliptic|x509|tls|bcrypt|argon2|scrypt|pbkdf2|hkdf|chacha20poly1305|nacl|subtle)\.[A-Z]\w*\s*\(/,
      /\brand\.(Read|Int|Prime|Reader)\b/,
      /\bjwt\.(Parse\w*|NewWithClaims|SigningMethod\w+)\b/,
      /\btls\.(Config|VersionTLS\d+|TLS_\w+)\b/,
    ],
    importStart: (line) => /^\s*import\s*(\(|(\w+\s+)?")/.test(line),
    importEnd: (line, first, startLine) => (/\(\s*$/.test(startLine) ? !first && /^\s*\)/.test(line) : true),
  },
  {
    name: "C#",
    ext: /\.cs$/,
    patterns: [
      /\b(SHA1|SHA256|SHA384|SHA512|SHA3_256|SHA3_384|SHA3_512|MD5|HMACSHA\d+|HMACMD5|Aes|AesGcm|AesCcm|ChaCha20Poly1305|RSA|DSA|ECDsa|ECDiffieHellman|TripleDES|DES|RC2|Rfc2898DeriveBytes|RandomNumberGenerator|HKDF|CryptographicOperations)\.(Create|HashData|Fill|GetBytes|Pbkdf2|DeriveKey|Extract|Expand|FixedTimeEquals|ImportFromPem)\b/,
      /\bnew\s+(HMACSHA\d+|HMACMD5|Rfc2898DeriveBytes|X509Certificate2|AesGcm|AesCcm|ChaCha20Poly1305|JwtSecurityTokenHandler|JsonWebTokenHandler|SigningCredentials|RsaSecurityKey|SymmetricSecurityKey|EncryptingCredentials)\b/,
      /\bSecurityAlgorithms\.\w+/,
      /\bBCrypt(\.Net\.BCrypt)?\.(HashPassword|Verify|EnhancedHashPassword|EnhancedVerify)\s*\(/,
      /\b(SslProtocols|SslStream)\b/,
    ],
    importStart: (line) => /^\s*(global\s+)?using\s+(static\s+)?(\w+\s*=\s*)?[\w.]+\s*;/.test(line),
    importEnd: () => true,
  },
  {
    name: "PHP",
    ext: /\.php$/,
    patterns: [
      /\b(hash|hash_hmac|hash_equals|hash_pbkdf2|hash_hkdf|password_hash|password_verify|password_needs_rehash|openssl_\w+|sodium_\w+|random_bytes|random_int|crypt|md5|sha1|mcrypt_\w+)\s*\(/,
      /\b(JWT::(encode|decode)|JWK::\w+|Hash::(make|check)|Crypt::(encrypt|decrypt)\w*)\b/,
      /\bPASSWORD_(BCRYPT|ARGON2I|ARGON2ID|DEFAULT)\b/,
    ],
    importStart: (line) => /^\s*use\s+[\w\\]+/.test(line),
    importEnd: (line) => /;\s*$/.test(line),
  },
  {
    name: "Ruby",
    ext: /\.(rb|rake)$/,
    patterns: [
      /\bOpenSSL::(Cipher|Digest|HMAC|PKey|X509|SSL|KDF|PKCS5|Random)\b/,
      /\bDigest::(MD5|SHA1|SHA256|SHA384|SHA512|SHA2)\b/,
      /\b(BCrypt::(Password|Engine)|SecureRandom\.\w+|JWT\.(encode|decode)|RbNaCl::\w+|ActiveSupport::(MessageEncryptor|MessageVerifier|KeyGenerator)|has_secure_password)\b/,
    ],
    importStart: () => false,
    importEnd: () => true,
  },
]

/** ファイルの言語の規則（対象外なら undefined） */
export function languageOf(file) {
  return LANGUAGES.find((l) => l.ext.test(file))
}

export const isCodeFile = (file) => languageOf(file) !== undefined

/**
 * 1 つのファイルの中の手がかりを拾う（1 行に 1 つまで）。
 * @returns {{ file: string, line: number, token: string }[]}
 */
export function scanText(file, text) {
  const lang = languageOf(file)
  if (!lang) return []
  const found = []
  let inImport = false
  let startLine = ""
  text.split("\n").forEach((content, index) => {
    let first = false
    if (!inImport && lang.importStart(content)) {
      inImport = true
      first = true
      startLine = content
    }
    if (inImport) {
      if (lang.importEnd(content, first, startLine)) inImport = false
      return
    }
    for (const pattern of [...lang.patterns, NAME_LITERAL]) {
      const m = pattern.exec(content)
      if (m) {
        found.push({ file, line: index + 1, token: m[0].trim() })
        break
      }
    }
  })
  return found
}

/** 棚卸しの場所が、手がかりを覆っているか（"path" はファイル全体、"path:line" はその行） */
function covers(location, c) {
  const [file, line] = location.split(":")
  return file === c.file && (line === undefined || Number(line) === c.line)
}

/** 棚卸しのどの項目にも覆われていない手がかり（棚卸しに足すか、場所を直す） */
export function uncovered(candidates, inventory) {
  const locations = inventory.items.flatMap((i) => i.locations ?? [])
  return candidates.filter((c) => !locations.some((loc) => covers(loc, c)))
}

/** その行に関数名が在るか（getUser で getUserById に当たらないよう、名前の切れ目まで見る） */
function hasName(code, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`).test(code)
}

/**
 * 棚卸しの場所のうち、今のコードと合わないもの。
 * - ファイルが無い
 * - "path:line" の行が無い、またはその行に暗号の手がかりが無い（コードが動いて行がずれた）
 * - "path" のファイルに暗号の手がかりが 1 つも無い
 * 手がかりを探していないファイル（コードでないもの〔lockfile・ワークフロー・設定〕と、設定で探す対象から外した場所）は、
 * 在ることだけを見る。
 * calls（暗号がライブラリの中で動く呼び出し）は、その行に手がかりが無いのが普通なので、書いた関数名がその行に在るかを見る。
 * @param {(path: string) => string | undefined} readFile
 * @param {(path: string) => boolean} isScanned 手がかりを探したファイルか
 */
export function staleLocations(inventory, readFile, candidates, isScanned = isCodeFile) {
  const stale = []
  for (const item of inventory.items) {
    for (const location of item.locations ?? []) {
      const [file, line] = location.split(":")
      const text = readFile(file)
      if (text === undefined) {
        stale.push({ item: item.id, location, reason: "ファイルが無い" })
        continue
      }
      if (!isScanned(file)) continue
      if (line === undefined) {
        if (!candidates.some((c) => c.file === file)) {
          stale.push({ item: item.id, location, reason: "暗号の手がかりが 1 つも無い" })
        }
        continue
      }
      const n = Number(line)
      if (n > text.split("\n").length) {
        stale.push({ item: item.id, location, reason: "その行が無い" })
      } else if (!candidates.some((c) => c.file === file && c.line === n)) {
        stale.push({ item: item.id, location, reason: "その行に暗号の手がかりが無い（行がずれた？）" })
      }
    }
    for (const call of item.calls ?? []) {
      const { file, line, name } = parseCall(call)
      const text = readFile(file)
      const code = text?.split("\n")[line - 1]
      if (text === undefined) {
        stale.push({ item: item.id, location: call, reason: "ファイルが無い" })
      } else if (code === undefined) {
        stale.push({ item: item.id, location: call, reason: "その行が無い" })
      } else if (!hasName(code, name)) {
        stale.push({ item: item.id, location: call, reason: "その行に書いた関数名が無い（行がずれた？）" })
      }
    }
  }
  return stale
}
