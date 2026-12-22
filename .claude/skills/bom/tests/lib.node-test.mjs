// bom スキルの台本の単体テスト（node --test .claude/skills/bom/tests/*.node-test.mjs）。
// 台本は各リポジトリに写すので、テストはスキルの側にだけ置く。
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { buildCbom, unknownLibraries } from "../scripts/lib/cbom.mjs"
import { globToRegExp, matchesAny, validateConfig, withDefaults } from "../scripts/lib/config.mjs"
import { diffInventory, diffSbom, isEmptyDiff, licenseOf } from "../scripts/lib/diff.mjs"
import { validateInventory, weakItems } from "../scripts/lib/inventory.mjs"
import { normalizeBom, sameBom, stringifyBom, withStamp } from "../scripts/lib/normalize.mjs"

const rs256 = {
  id: "jwt-rs256",
  name: "RS256",
  assetType: "algorithm",
  scope: "production",
  purpose: "JWT の署名を確かめる",
  provider: "ライブラリ jose",
  library: "jose",
  locations: ["functions/_lib/access-jwt.ts:20"],
  confidence: "🔵",
  oid: "1.2.840.113549.1.1.11",
  algorithm: { primitive: "signature", cryptoFunctions: ["verify"], nistQuantumSecurityLevel: 0 },
}
const tls = {
  id: "tls",
  name: "TLS",
  assetType: "protocol",
  scope: "platform",
  purpose: "HTTPS",
  provider: "Cloudflare",
  locations: [],
  evidence: ["docs/spec/current/access.md:46"],
  confidence: "🔵",
  protocol: { type: "tls", version: "1.2 以上" },
}
const inventory = { reviewed: "2026-12-21", scopeNote: "すべて", items: [rs256, tls] }
const sbom = {
  metadata: { component: { name: "app", version: "1.0.0" } },
  components: [
    { type: "library", "bom-ref": "pkg:npm/jose@6.2.17", name: "jose", version: "6.2.17", purl: "pkg:npm/jose@6.2.17" },
  ],
}
const options = { author: "開発チーム", specVersion: "1.6" }

describe("設定", () => {
  const ok = withDefaults({ author: "開発チーム", cdxgen: { version: "13.9.0", types: ["js"] } })

  it("省略した項目に既定が入り、正しい設定は誤り 0", () => {
    assert.equal(ok.specVersion, "1.6")
    assert.deepEqual(ok.scan, { include: [], exclude: [] })
    assert.deepEqual(validateConfig(ok), [])
  })

  it("作成者・版の固定・cdxgen の種類が無ければ知らせる", () => {
    const errors = validateConfig(withDefaults({ cdxgen: { version: "latest" } })).join("\n")
    assert.match(errors, /author/)
    assert.match(errors, /cdxgen\.version/)
    assert.match(errors, /cdxgen\.types/)
  })

  it("glob: ** はどの深さにも、* は 1 階層だけ、記号の無いものはその下すべてに当たる", () => {
    assert.ok(globToRegExp("docs/**").test("docs/a/b.md"))
    assert.ok(globToRegExp("**/*.test.ts").test("src/a/b.test.ts"))
    assert.ok(globToRegExp("**/*.test.ts").test("b.test.ts"))
    assert.ok(!globToRegExp("src/*.ts").test("src/a/b.ts"))
    assert.ok(globToRegExp("src").test("src/a/b.ts"))
    assert.ok(globToRegExp("src/").test("src"))
    assert.ok(!globToRegExp("src").test("srcx/a.ts"))
    assert.ok(matchesAny("scripts/bom/bom.mjs", ["scripts/bom/**"]))
  })
})

describe("normalize（実行のたびに変わる項目を外す）", () => {
  const bom = (serial, time) => ({
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    serialNumber: serial,
    metadata: { timestamp: time, component: { name: "app" } },
    annotations: [{ timestamp: time, text: `created on ${time}` }],
    components: [{ name: "jose", version: "6.2.17" }],
  })

  it("通し番号・作成日時・日時を含む説明を外し、ほかは残す。元は変えない", () => {
    const original = bom("urn:uuid:1", "2026-12-21T00:00:00Z")
    const out = normalizeBom(original)
    assert.ok(!("serialNumber" in out))
    assert.ok(!("annotations" in out))
    assert.deepEqual(out.metadata, { component: { name: "app" } })
    assert.equal(original.serialNumber, "urn:uuid:1")
  })

  it("通し番号と日時だけが違う 2 つは同じ、部品が違えば違う", () => {
    const a = bom("urn:uuid:1", "2026-12-21T00:00:00Z")
    const b = bom("urn:uuid:2", "2026-12-22T09:00:00Z")
    assert.ok(sameBom(a, b))
    assert.ok(!sameBom(a, { ...b, components: [{ name: "jose", version: "6.3.0" }] }))
  })

  it("コミットする形は 2 文字の字下げで最後に改行、完全版には日時と通し番号が入る", () => {
    assert.equal(stringifyBom({ a: 1 }), '{\n  "a": 1\n}\n')
    const stamped = withStamp({ metadata: { x: 1 } }, new Date("2026-12-21T00:00:00Z"), "u")
    assert.equal(stamped.serialNumber, "urn:uuid:u")
    assert.deepEqual(stamped.metadata, { x: 1, timestamp: "2026-12-21T00:00:00.000Z" })
  })
})

describe("diff（依存と棚卸しの変化）", () => {
  const mit = [{ license: { id: "MIT" } }]

  it("増えた・消えた・版・ライセンスの変化を分ける。増えた部品にはライセンスを添える", () => {
    const d = diffSbom(
      [
        { name: "jose", version: "6.2.17", licenses: mit },
        { name: "old-lib", version: "1.0.0", licenses: mit },
        { name: "sharp", version: "0.35.4", licenses: [{ license: { id: "Apache-2.0" } }] },
      ],
      [
        { name: "jose", version: "6.3.0", licenses: mit },
        { name: "new-lib", version: "2.0.0", scope: "required" },
        { name: "sharp", version: "0.35.4", licenses: mit },
      ],
    )
    assert.deepEqual(d.added, [{ name: "new-lib", to: "2.0.0", scope: "required", license: "（不明）" }])
    assert.deepEqual(d.removed.map((c) => c.name), ["old-lib"])
    assert.deepEqual(d.versionChanged, [{ name: "jose", from: "6.2.17", to: "6.3.0", scope: undefined }])
    assert.deepEqual(d.licenseChanged, [{ name: "sharp", from: "Apache-2.0", to: "MIT" }])
  })

  it("group が違えば別の部品、同じ名前の版が複数でも集合が同じなら変化なし", () => {
    const d = diffSbom([{ group: "@a", name: "x", version: "1" }], [{ group: "@b", name: "x", version: "1" }])
    assert.deepEqual(d.added.map((c) => c.name), ["@b/x"])
    const list = [
      { name: "x", version: "1.0.0" },
      { name: "x", version: "2.0.0" },
    ]
    assert.ok(isEmptyDiff(diffSbom(list, [...list].reverse())))
    assert.equal(licenseOf({ name: "x", licenses: [{ expression: "MIT OR Apache-2.0" }] }), "MIT OR Apache-2.0")
  })

  it("棚卸しは id で突き合わせる", () => {
    const d = diffInventory({ items: [rs256] }, { items: [{ ...rs256, purpose: "変えた" }, tls] })
    assert.deepEqual(d.added.map((i) => i.id), ["tls"])
    assert.deepEqual(d.changed.map((i) => i.id), ["jwt-rs256"])
    assert.deepEqual(diffInventory(undefined, { items: [tls] }).added.map((i) => i.id), ["tls"])
  })
})

describe("棚卸しの形", () => {
  it("正しい棚卸しは誤り 0。暗号を使わないリポジトリ（items が空）も認める", () => {
    assert.deepEqual(validateInventory(inventory), [])
    assert.deepEqual(validateInventory({ ...inventory, items: [] }), [])
  })

  it("id の重複・詳細の欠落・platform の根拠の欠落・コードの場所の欠落・量子の区分の範囲を知らせる", () => {
    const errors = validateInventory({
      reviewed: "12/21",
      scopeNote: "",
      items: [
        rs256,
        { ...rs256, algorithm: undefined },
        { ...tls, id: "tls2", evidence: [] },
        { ...rs256, id: "no-loc", locations: [] },
        { ...rs256, id: "q", algorithm: { ...rs256.algorithm, nistQuantumSecurityLevel: 7 } },
      ],
    }).join("\n")
    for (const word of [/reviewed/, /scopeNote/, /重複/, /詳細/, /evidence/, /locations/, /0〜6/]) assert.match(errors, word)
  })

  it("platform 以外は locations か calls のどちらかがあればよい。calls の書き方の誤りを知らせる", () => {
    const only = (calls) => validateInventory({ ...inventory, items: [{ ...rs256, locations: [], calls }] })
    assert.deepEqual(only(["src/auth.ts:28 signInWithOAuth"]), [])
    assert.match(only([]).join("\n"), /locations.*calls/)
    assert.match(only("src/auth.ts:28 signInWithOAuth").join("\n"), /calls は配列/)
    for (const bad of ["src/auth.ts:28", "src/auth.ts signInWithOAuth", "src/auth.ts:28 a b"]) {
      assert.match(only([bad]).join("\n"), /calls の書き方が不正/)
    }
  })

  it("弱いとされる暗号を見直しの目安として挙げ、notes に理由があるかを添える", () => {
    const md5 = { ...rs256, id: "md5", name: "MD5（キャッシュのキー）", notes: "安全性に頼らない" }
    const sha1 = { ...rs256, id: "sha1", name: "SHA-1" }
    assert.deepEqual(weakItems({ items: [rs256, md5, sha1] }), [
      { id: "md5", name: "MD5（キャッシュのキー）", scope: "production", explained: true },
      { id: "sha1", name: "SHA-1", scope: "production", explained: false },
    ])
  })
})

describe("buildCbom（棚卸し → CycloneDX の CBOM）", () => {
  const cbom = buildCbom(inventory, sbom, options)
  const assets = cbom.components.filter((c) => c.type === "cryptographic-asset")

  it("暗号は cryptographic-asset の部品で、bom-ref は crypto: + id", () => {
    assert.deepEqual(assets.map((c) => c["bom-ref"]), ["crypto:jwt-rs256", "crypto:tls"])
    assert.deepEqual(assets[0].cryptoProperties, {
      assetType: "algorithm",
      algorithmProperties: { primitive: "signature", cryptoFunctions: ["verify"], nistQuantumSecurityLevel: 0 },
      oid: "1.2.840.113549.1.1.11",
    })
    assert.deepEqual(assets[1].cryptoProperties, { assetType: "protocol", protocolProperties: { type: "tls", version: "1.2 以上" } })
  })

  it("場所は evidence.occurrences に行番号つきで入り、場所の無いものには付けない", () => {
    assert.deepEqual(assets[0].evidence, { occurrences: [{ location: "functions/_lib/access-jwt.ts", line: 20 }] })
    assert.ok(!("evidence" in assets[1]))
  })

  it("calls は evidence.occurrences に、行番号と関数名（symbol）つきで入る", () => {
    const item = { ...tls, calls: ["src/auth.ts:28 signInWithOAuth"] }
    const [asset] = buildCbom({ ...inventory, items: [item] }, sbom, options).components
    assert.deepEqual(asset.evidence, { occurrences: [{ location: "src/auth.ts", line: 28, symbol: "signInWithOAuth" }] })
  })

  it("ライブラリの暗号は SBOM の部品を載せて provides でつなぐ。作成者と版は設定から", () => {
    assert.equal(cbom.components[0]["bom-ref"], "pkg:npm/jose@6.2.17")
    assert.deepEqual(cbom.dependencies, [{ ref: "pkg:npm/jose@6.2.17", dependsOn: [], provides: ["crypto:jwt-rs256"] }])
    assert.deepEqual(cbom.metadata.authors, [{ name: "開発チーム" }])
    assert.equal(cbom.specVersion, "1.6")
  })

  it("日時と通し番号は入れない（同じ棚卸しなら毎回同じ）", () => {
    assert.ok(!("serialNumber" in cbom))
    assert.ok(!("timestamp" in cbom.metadata))
    assert.equal(JSON.stringify(buildCbom(inventory, sbom, options)), JSON.stringify(cbom))
  })

  it("SBOM に無いライブラリを名指しした項目を知らせる", () => {
    assert.deepEqual(unknownLibraries(inventory, { components: [] }), ["jwt-rs256（jose）"])
    assert.deepEqual(unknownLibraries(inventory, sbom), [])
  })
})
