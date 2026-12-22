// bom スキルの台本（.claude/skills/bom/scripts/ の写し。ここを直さず、スキルを直して写し直す）
//
// 暗号の棚卸し（crypto-inventory.json）から、CycloneDX の CBOM を作る。
// 暗号は type: "cryptographic-asset" の部品にし、ライブラリが提供するものは
// SBOM の部品と dependencies[].provides でつなぐ。日時・通し番号は入れない（完全版は呼び出し側で足す）。

import { parseCall } from "./inventory.mjs"

const prop = (name, value) => (value ? [{ name: `cbom:${name}`, value }] : [])

function occurrences(item) {
  const locations = item.locations.map((loc) => {
    const [location, line] = loc.split(":")
    return line ? { location, line: Number(line) } : { location }
  })
  // ライブラリの中で動く暗号は、呼び出しの行と関数名（symbol）を載せる
  const calls = (item.calls ?? []).map((call) => {
    const { file, line, name } = parseCall(call)
    return { location: file, line, symbol: name }
  })
  return [...locations, ...calls]
}

function cryptoProperties(item) {
  const p = { assetType: item.assetType }
  if (item.algorithm) {
    const a = item.algorithm
    p.algorithmProperties = {
      primitive: a.primitive,
      cryptoFunctions: a.cryptoFunctions,
      ...(a.parameterSetIdentifier ? { parameterSetIdentifier: a.parameterSetIdentifier } : {}),
      ...(a.nistQuantumSecurityLevel !== undefined ? { nistQuantumSecurityLevel: a.nistQuantumSecurityLevel } : {}),
    }
  }
  if (item.certificate) p.certificateProperties = { ...item.certificate }
  if (item.material) p.relatedCryptoMaterialProperties = { ...item.material }
  if (item.protocol) p.protocolProperties = { ...item.protocol }
  if (item.oid) p.oid = item.oid
  return p
}

export const cryptoRef = (item) => `crypto:${item.id}`

const nameOf = (c) => (c.group ? `${c.group}/${c.name}` : c.name)

/**
 * 棚卸しと SBOM から CBOM を作る。
 * @param {object} inventory 棚卸し
 * @param {object} sbom SBOM（metadata.component と components を使う）
 * @param {{ author: string, specVersion: string }} options
 */
export function buildCbom(inventory, sbom, { author, specVersion }) {
  const subject = sbom.metadata?.component
  const evidenceOf = (item) => {
    const list = occurrences(item)
    return list.length > 0 ? { evidence: { occurrences: list } } : {}
  }
  const assets = inventory.items.map((item) => ({
    type: "cryptographic-asset",
    "bom-ref": cryptoRef(item),
    name: item.name,
    cryptoProperties: cryptoProperties(item),
    ...evidenceOf(item),
    properties: [
      ...prop("scope", item.scope),
      ...prop("purpose", item.purpose),
      ...prop("provider", item.provider),
      ...prop("confidence", item.confidence),
      ...prop("pqc", item.pqc),
      ...prop("notes", item.notes),
      ...(item.evidence ?? []).map((e) => ({ name: "cbom:evidence", value: e })),
    ],
  }))

  // ライブラリが提供する暗号: SBOM の部品を CBOM にも載せ、provides でつなぐ
  const provides = new Map()
  const libraries = []
  for (const item of inventory.items) {
    if (!item.library) continue
    const lib = (sbom.components ?? []).find((c) => nameOf(c) === item.library)
    const ref = lib?.["bom-ref"] ?? lib?.purl
    if (!lib || !ref) continue
    if (!provides.has(ref)) {
      provides.set(ref, [])
      libraries.push({
        type: lib.type ?? "library",
        "bom-ref": ref,
        name: lib.name,
        ...(lib.group ? { group: lib.group } : {}),
        ...(lib.version ? { version: lib.version } : {}),
        ...(lib.purl ? { purl: lib.purl } : {}),
      })
    }
    provides.get(ref).push(cryptoRef(item))
  }

  return {
    bomFormat: "CycloneDX",
    specVersion,
    version: 1,
    metadata: {
      authors: [{ name: author }],
      ...(subject ? { component: subject } : {}),
      properties: [
        { name: "cbom:reviewed", value: inventory.reviewed },
        { name: "cbom:scopeNote", value: inventory.scopeNote },
      ],
    },
    components: [...libraries, ...assets],
    dependencies: [...provides].map(([ref, list]) => ({ ref, dependsOn: [], provides: list })),
  }
}

/** 棚卸しで、SBOM に無いライブラリを名指ししている項目（名前の誤り・依存を外した） */
export function unknownLibraries(inventory, sbom) {
  const names = new Set((sbom.components ?? []).map(nameOf))
  return inventory.items.filter((i) => i.library && !names.has(i.library)).map((i) => `${i.id}（${i.library}）`)
}
