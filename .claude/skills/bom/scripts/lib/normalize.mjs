// bom スキルの台本（.claude/skills/bom/scripts/ の写し。ここを直さず、スキルを直して写し直す）
//
// リポジトリにコミットする SBOM・CBOM を「同じコードなら同じ中身」にそろえる。
// cdxgen は実行のたびに通し番号（serialNumber）・作成日時（metadata.timestamp）・日時を含む説明（annotations）を
// 変えるので、これらを外して比べる。日時の入った完全版は CI の成果物にだけ残す。

/** 実行のたびに変わる項目を外した写しを返す（元は変えない） */
export function normalizeBom(bom) {
  const copy = structuredClone(bom)
  delete copy.serialNumber
  delete copy.annotations
  if (copy.metadata && typeof copy.metadata === "object") delete copy.metadata.timestamp
  return copy
}

/** コミットするときの書き方（2 文字の字下げ・最後に改行。差分を行で読めるように） */
export function stringifyBom(bom) {
  return `${JSON.stringify(bom, null, 2)}\n`
}

/** 2 つの BOM が、実行のたびに変わる項目を除いて同じか */
export function sameBom(a, b) {
  return stringifyBom(normalizeBom(a)) === stringifyBom(normalizeBom(b))
}

/** 完全版にする（日時と通し番号を入れる） */
export function withStamp(bom, now = new Date(), uuid = crypto.randomUUID()) {
  return {
    ...bom,
    serialNumber: `urn:uuid:${uuid}`,
    metadata: { ...bom.metadata, timestamp: now.toISOString() },
  }
}
