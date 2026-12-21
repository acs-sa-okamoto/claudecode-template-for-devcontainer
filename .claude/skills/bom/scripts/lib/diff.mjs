// bom スキルの台本（.claude/skills/bom/scripts/ の写し。ここを直さず、スキルを直して写し直す）
//
// コミットされた SBOM と、作り直した SBOM の違いを部品の単位で要約する（PR の要約欄に出す）。

const keyOf = (c) => (c.group ? `${c.group}/${c.name}` : c.name)

/** 部品のライセンス。無ければ「（不明）」 */
export function licenseOf(c) {
  const names = (c.licenses ?? [])
    .map((l) => l.expression ?? l.license?.id ?? l.license?.name)
    .filter(Boolean)
  return names.length > 0 ? [...new Set(names)].sort().join(" OR ") : "（不明）"
}

/** SBOM の部品のうち、暗号の部品（CBOM 側のもの）を除いたもの */
export function componentsOf(bom) {
  return (bom?.components ?? []).filter((c) => c.type !== "cryptographic-asset")
}

/**
 * 名前（group/name）で突き合わせ、増えた・消えた・版が変わった・ライセンスが変わったに分ける。
 * 同じ名前の版が複数ある部品は、版の集合で比べる。
 */
export function diffSbom(before, after) {
  const group = (list) => {
    const map = new Map()
    for (const c of list) map.set(keyOf(c), [...(map.get(keyOf(c)) ?? []), c])
    return map
  }
  const versions = (list) => [...new Set(list.map((c) => c.version ?? ""))].sort().join(", ")
  const licenses = (list) => [...new Set(list.map(licenseOf))].sort().join(" / ")

  const a = group(before)
  const b = group(after)
  const result = { added: [], removed: [], versionChanged: [], licenseChanged: [] }
  for (const [name, list] of b) {
    const old = a.get(name)
    if (!old) {
      result.added.push({ name, to: versions(list), scope: list[0]?.scope, license: licenses(list) })
      continue
    }
    if (versions(old) !== versions(list)) {
      result.versionChanged.push({ name, from: versions(old), to: versions(list), scope: list[0]?.scope })
    }
    if (licenses(old) !== licenses(list)) {
      result.licenseChanged.push({ name, from: licenses(old), to: licenses(list) })
    }
  }
  for (const [name, list] of a) {
    if (!b.has(name)) result.removed.push({ name, from: versions(list), scope: list[0]?.scope })
  }
  const byName = (x, y) => x.name.localeCompare(y.name)
  for (const list of Object.values(result)) list.sort(byName)
  return result
}

export function isEmptyDiff(d) {
  return d.added.length + d.removed.length + d.versionChanged.length + d.licenseChanged.length === 0
}

/** 棚卸しの項目の違い（id で突き合わせる。増えた・消えた・中身が変わった） */
export function diffInventory(before, after) {
  const a = new Map((before?.items ?? []).map((i) => [i.id, i]))
  const b = new Map((after?.items ?? []).map((i) => [i.id, i]))
  const added = [...b.values()].filter((i) => !a.has(i.id))
  const removed = [...a.values()].filter((i) => !b.has(i.id))
  const changed = [...b.values()].filter(
    (i) => a.has(i.id) && JSON.stringify(a.get(i.id)) !== JSON.stringify(i),
  )
  return { added, removed, changed }
}
