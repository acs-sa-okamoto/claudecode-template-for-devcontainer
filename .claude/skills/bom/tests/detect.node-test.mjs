// 暗号の使用の手がかり（detect.mjs）のテスト。言語ごとに「拾う行」と「飛ばす取り込みの行」を確かめる。
// JavaScript・TypeScript 以外は、実在のリポジトリではまだ試していない（規則は 🟡）。
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { isCodeFile, scanText, staleLocations, uncovered } from "../scripts/lib/detect.mjs"

const lines = (file, src) => scanText(file, src.join("\n")).map((c) => c.line)
const tokens = (file, src) => scanText(file, src.join("\n")).map((c) => c.token)

const ts = [
  'import { createHash } from "node:crypto"',
  "import {",
  "  createRemoteJWKSet,",
  "  jwtVerify,",
  '} from "jose"',
  'export const ALGS = ["RS256"] as const',
  'const id = createHash("sha256").update(x).digest("hex")',
  "const { payload } = await jwtVerify(token, keys)",
  "const n = 1 + 2",
  'await crypto.subtle.digest("SHA-256", data)',
  "const ok = await bcrypt.compare(password, hash)",
]

describe("JavaScript・TypeScript", () => {
  it("import の文は飛ばし（複数行も）、使っている行だけを拾う", () => {
    assert.deepEqual(lines("src/x.ts", ts), [6, 7, 8, 10, 11])
    assert.deepEqual(tokens("src/x.ts", ts), ['"RS256"', "createHash(", "jwtVerify", "subtle.digest", "bcrypt.compare"])
  })

  it("動的 import の行は飛ばさない", () => {
    assert.deepEqual(lines("a.mjs", ['const m = await import("x"); createHash("md5")']), [1])
  })
})

describe("Python", () => {
  const py = [
    "import hashlib",
    "from cryptography.hazmat.primitives import (",
    "    hashes,",
    "    serialization,",
    ")",
    "from jwt import \\",
    "    decode",
    "digest = hashlib.sha256(data).hexdigest()",
    "key = rsa.generate_private_key(public_exponent=65537, key_size=2048)",
    "token = jwt.encode(payload, key, algorithm='RS256')",
    "ok = bcrypt.checkpw(pw, hashed)",
    "x = 1",
  ]
  it("import と from … import（括弧と行末の \\ の続き）を飛ばし、使用を拾う", () => {
    assert.deepEqual(lines("app/x.py", py), [8, 9, 10, 11])
  })
})

describe("Java・Kotlin", () => {
  const java = [
    "import java.security.MessageDigest;",
    "import static io.jsonwebtoken.Jwts.parser;",
    'MessageDigest md = MessageDigest.getInstance("SHA-256");',
    'Cipher c = Cipher.getInstance("AES/GCM/NoPadding");',
    "PasswordEncoder e = new BCryptPasswordEncoder();",
    "int x = 1;",
  ]
  it("import の行を飛ばし、getInstance・暗号の部品の生成を拾う", () => {
    assert.deepEqual(lines("src/main/java/A.java", java), [3, 4, 5])
    assert.deepEqual(lines("A.kt", ["import javax.crypto.Mac", 'val mac = Mac.getInstance("HmacSHA256")']), [2])
  })
})

describe("Go", () => {
  const go = [
    "import (",
    '\t"crypto/sha256"',
    '\t"golang.org/x/crypto/bcrypt"',
    ")",
    "sum := sha256.Sum256(data)",
    "hash, err := bcrypt.GenerateFromPassword(pw, 12)",
    "cfg := &tls.Config{MinVersion: tls.VersionTLS12}",
    "n := 1",
  ]
  it("import のかたまりを飛ばし、暗号のパッケージの呼び出しを拾う", () => {
    assert.deepEqual(lines("main.go", go), [5, 6, 7])
    assert.deepEqual(lines("main.go", ['import "crypto/md5"', "h := md5.New()"]), [2])
  })
})

describe("C#", () => {
  const cs = [
    "using System.Security.Cryptography;",
    "using var sha = SHA256.Create();",
    "var hash = SHA256.HashData(bytes);",
    "var handler = new JwtSecurityTokenHandler();",
    "var alg = SecurityAlgorithms.RsaSha256;",
    "var x = 1;",
  ]
  it("using の取り込みは飛ばし、using の宣言（変数）は拾う", () => {
    assert.deepEqual(lines("A.cs", cs), [2, 3, 4, 5])
  })
})

describe("PHP・Ruby", () => {
  it("PHP: use の行を飛ばし、hash・password_hash・openssl_* を拾う", () => {
    const php = ["use Firebase\\JWT\\JWT;", "$h = password_hash($pw, PASSWORD_ARGON2ID);", "$x = openssl_encrypt($d, 'aes-256-gcm', $k);", "$y = 1;"]
    assert.deepEqual(lines("a.php", php), [2, 3])
  })

  it("Ruby: OpenSSL・Digest・BCrypt を拾う（require は拾わない）", () => {
    const rb = ["require 'openssl'", "d = Digest::SHA256.hexdigest(s)", "c = OpenSSL::Cipher.new('aes-256-gcm')", "BCrypt::Password.create(pw)", "x = 1"]
    assert.deepEqual(lines("a.rb", rb), [2, 3, 4])
  })
})

describe("対象のファイルと、棚卸しとの突き合わせ", () => {
  const found = scanText("src/x.ts", ts.join("\n"))
  const inventory = (locations) => ({
    reviewed: "2026-12-21",
    scopeNote: "x",
    items: [{ id: "a", locations }],
  })
  const read = (p) => (p === "src/x.ts" ? ts.join("\n") : p === "pnpm-lock.yaml" ? "lock" : undefined)

  it("コードでないファイルは拾わない", () => {
    assert.ok(!isCodeFile("README.md"))
    assert.ok(isCodeFile("src/a.astro"))
    assert.deepEqual(scanText("README.md", 'createHash("md5")'), [])
  })

  it("path の項目はファイル全体を、path:line はその行だけを覆う", () => {
    assert.deepEqual(uncovered(found, inventory(["src/x.ts"])), [])
    assert.deepEqual(uncovered(found, inventory(["src/x.ts:6", "src/x.ts:7"])).map((c) => c.line), [8, 10, 11])
  })

  it("ファイルが無い・行が無い・その行に手がかりが無いを知らせ、コードでないファイルは在ることだけを見る", () => {
    const stale = staleLocations(
      inventory(["src/gone.ts", "src/x.ts:99", "src/x.ts:9", "src/x.ts:7", "pnpm-lock.yaml"]),
      read,
      found,
    )
    assert.deepEqual(
      stale.map((s) => [s.location, s.reason]),
      [
        ["src/gone.ts", "ファイルが無い"],
        ["src/x.ts:99", "その行が無い"],
        ["src/x.ts:9", "その行に暗号の手がかりが無い（行がずれた？）"],
      ],
    )
  })

  it("calls は、その行に書いた関数名が在るかを見る（暗号の手がかりは要らない・似た名前には当たらない）", () => {
    const code = ["const a = 1", "await supabase.auth.getUser()", "await admin.getUserById(id)"].join("\n")
    const readCode = (p) => (p === "src/auth.ts" ? code : undefined)
    const withCalls = (calls) => ({ items: [{ id: "a", locations: [], calls }] })
    const good = ["src/auth.ts:2 getUser", "src/auth.ts:2 auth.getUser"]
    assert.deepEqual(staleLocations(withCalls(good), readCode, []), [])
    const bad = ["src/gone.ts:1 getUser", "src/auth.ts:9 getUser", "src/auth.ts:1 getUser", "src/auth.ts:3 getUser"]
    assert.deepEqual(
      staleLocations(withCalls(bad), readCode, []).map((s) => [s.location, s.reason]),
      [
        ["src/gone.ts:1 getUser", "ファイルが無い"],
        ["src/auth.ts:9 getUser", "その行が無い"],
        ["src/auth.ts:1 getUser", "その行に書いた関数名が無い（行がずれた？）"],
        ["src/auth.ts:3 getUser", "その行に書いた関数名が無い（行がずれた？）"],
      ],
    )
  })

  it("calls は手がかりの行を覆わない（手がかりのある行は locations に書く）", () => {
    const inv = { items: [{ id: "a", locations: [], calls: ["src/x.ts:6 createHash"] }] }
    assert.equal(uncovered(found, inv).length, found.length)
  })

  it("手がかりを探す対象から外したファイルは、在ることだけを見る", () => {
    assert.deepEqual(staleLocations(inventory(["src/x.ts:9"]), read, [], (f) => f !== "src/x.ts"), [])
  })
})
