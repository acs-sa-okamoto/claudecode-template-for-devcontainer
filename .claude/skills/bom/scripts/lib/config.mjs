// bom スキルの台本（.claude/skills/bom/scripts/ の写し。ここを直さず、スキルを直して写し直す）
//
// 置き場所と設定（docs/bom/bom.config.json）。設定はリポジトリごとに書き、台本は全リポジトリで同じにする。

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

/** 置き場所（リポジトリの根から）。台本はこの場所を前提にする */
export const SCRIPT_DIR = "scripts/bom"
export const BOM_DIR = "docs/bom"
export const CONFIG_PATH = `${BOM_DIR}/bom.config.json`
export const SBOM_PATH = `${BOM_DIR}/sbom.cdx.json`
export const CBOM_PATH = `${BOM_DIR}/cbom.cdx.json`
/** CBOM の正本（人と AI が書く暗号の棚卸し）。cbom.cdx.json はここから作る */
export const INVENTORY_PATH = `${BOM_DIR}/crypto-inventory.json`

/** 暗号の手がかりを探さない場所（この仕組みの部品そのもの。手がかりの文字列を持つため） */
export const ALWAYS_SCAN_EXCLUDES = [`${SCRIPT_DIR}/**`, `${BOM_DIR}/**`]

export const SPEC_VERSIONS = ["1.6", "1.7"]

/**
 * @typedef {object} BomConfig
 * @property {string} author 部品表に責任を持つ側（チーム名。個人の名前は書かない）
 * @property {string} specVersion CycloneDX の版（既定 1.6）
 * @property {{ version: string, types: string[], exclude: string[], args: string[] }} cdxgen
 *   version: 版の固定（公開から 1 週間以上たった版）／types: cdxgen の -t（js・python・java など）／
 *   exclude: SBOM の対象から外す場所（glob）／args: そのほかの引数
 * @property {{ include: string[], exclude: string[] }} scan
 *   暗号の手がかりを探す場所（空なら Git が追跡するファイルすべて）と、外す場所（glob）
 */

/** 設定を読む。無い・壊れているときは errors に書く */
export function loadConfig(root) {
  const path = join(root, CONFIG_PATH)
  if (!existsSync(path)) {
    return { config: undefined, errors: [`設定（${CONFIG_PATH}）がありません`] }
  }
  let raw
  try {
    raw = JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    return {
      config: undefined,
      errors: [`設定（${CONFIG_PATH}）が JSON として読めません: ${error.message}`],
    }
  }
  const config = withDefaults(raw)
  return { config, errors: validateConfig(config) }
}

/** 省略できる項目に既定を入れる（元は変えない） */
export function withDefaults(raw) {
  const cdxgen = raw.cdxgen ?? {}
  const scan = raw.scan ?? {}
  return {
    author: raw.author,
    specVersion: raw.specVersion ?? "1.6",
    cdxgen: {
      version: cdxgen.version,
      types: cdxgen.types ?? [],
      exclude: cdxgen.exclude ?? [],
      args: cdxgen.args ?? [],
    },
    scan: { include: scan.include ?? [], exclude: scan.exclude ?? [] },
  }
}

const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === "string")

/** 形の誤りを文で返す（空なら正しい） */
export function validateConfig(c) {
  const errors = []
  if (!c.author || typeof c.author !== "string") errors.push("author（部品表に責任を持つチームの名前）が無い")
  if (!SPEC_VERSIONS.includes(c.specVersion)) errors.push(`specVersion は ${SPEC_VERSIONS.join("・")} のどれか`)
  if (!/^\d+\.\d+\.\d+$/.test(c.cdxgen.version ?? "")) errors.push("cdxgen.version は版を固定して書く（例: 13.9.0）")
  if (!isStringArray(c.cdxgen.types) || c.cdxgen.types.length === 0) errors.push("cdxgen.types が空（js・python・java など）")
  if (!isStringArray(c.cdxgen.exclude)) errors.push("cdxgen.exclude は文字列の配列")
  if (!isStringArray(c.cdxgen.args)) errors.push("cdxgen.args は文字列の配列")
  if (!isStringArray(c.scan.include)) errors.push("scan.include は文字列の配列")
  if (!isStringArray(c.scan.exclude)) errors.push("scan.exclude は文字列の配列")
  return errors
}

/** glob（** と * と ?）を正規表現にする。"src" のように glob の記号が無いものは、そのファイルかその下すべて */
export function globToRegExp(glob) {
  const g = glob.replace(/\/+$/, "")
  if (!/[*?]/.test(g)) {
    const escaped = g.replace(/[.+^${}()|[\]\\]/g, "\\$&")
    return new RegExp(`^${escaped}(?:/.*)?$`)
  }
  let out = ""
  for (let i = 0; i < g.length; i++) {
    const ch = g[i]
    if (ch === "*" && g[i + 1] === "*") {
      if (g[i + 2] === "/") {
        out += "(?:.*/)?"
        i += 2
      } else {
        out += ".*"
        i += 1
      }
    } else if (ch === "*") out += "[^/]*"
    else if (ch === "?") out += "[^/]"
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&")
  }
  return new RegExp(`^${out}$`)
}

/** path がどれかの glob に当たるか */
export function matchesAny(path, globs) {
  return globs.some((g) => globToRegExp(g).test(path))
}
