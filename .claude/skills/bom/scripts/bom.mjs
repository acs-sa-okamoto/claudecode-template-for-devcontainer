#!/usr/bin/env node
// bom スキルの台本（.claude/skills/bom/scripts/ の写し。ここを直さず、スキルを直して写し直す）
//
// SBOM（依存の部品表）と CBOM（暗号の部品表）を作る／古くないかを確かめる。説明は docs/bom/README.md。
// Node.js 20 以上で動き、追加の依存は要らない。SBOM は cdxgen を版を固定して npx で取って作る。
//
//   node scripts/bom/bom.mjs generate              SBOM を作り直し、CBOM を棚卸しから作り直して docs/bom/ に書く（コミットする）
//   node scripts/bom/bom.mjs check                 作り直したものとコミットされたものを比べ、違いを知らせる（CI の PR で動く）
//   node scripts/bom/bom.mjs check --full <dir>    あわせて、日時の入った完全版を <dir> に書く（CI の main で動き、成果物に残す）
//   node scripts/bom/bom.mjs check --strict        違いがあれば終了コード 1（警告で運用する間は付けない）
//   node scripts/bom/bom.mjs scan [--json]         コードの中の暗号の使用の手がかりを一覧にする（棚卸しを書くとき）
//   node scripts/bom/bom.mjs diff <git の版>        その版の docs/bom/ と今のものを比べて要約する（PR の説明・レビュー）
//   node <スキル>/scripts/bom.mjs diff <前> <後>     2 つの版の docs/bom/ を比べる。作業中のファイルは読まず、今いるリポジトリの
//                                                  git の中だけを見る（他人の PR を、チェックアウトせず、PR の台本も動かさずに見る）
//
// 終了コード: 0 = 確かめられた（違いは警告で知らせる）／1 = 確かめられなかった（設定の誤り・cdxgen の失敗など）、
// または --strict で違いがあった／2 = 使い方の誤り。
// 「古い」は警告だけにするが、「確かめられない」は失敗にする（緑のまま何も確かめていない状態を作らないため）。

import { execFile } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { buildCbom, unknownLibraries } from "./lib/cbom.mjs"
import {
  ALWAYS_SCAN_EXCLUDES,
  CBOM_PATH,
  INVENTORY_PATH,
  SBOM_PATH,
  SCRIPT_DIR,
  loadConfig,
  matchesAny,
} from "./lib/config.mjs"
import { isCodeFile, scanText, staleLocations, uncovered } from "./lib/detect.mjs"
import { componentsOf, diffInventory, diffSbom, isEmptyDiff, licenseOf } from "./lib/diff.mjs"
import { validateInventory, weakItems } from "./lib/inventory.mjs"
import { normalizeBom, sameBom, stringifyBom, withStamp } from "./lib/normalize.mjs"

const run = promisify(execFile)
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const at = (p) => join(root, p)
const inActions = process.env.GITHUB_ACTIONS === "true"
const CMD = `node ${SCRIPT_DIR}/bom.mjs`

/** 確かめられなかったことを表す（終了コード 1） */
class CannotCheck extends Error {}

const readOrUndefined = (p) => (existsSync(at(p)) ? readFileSync(at(p), "utf8") : undefined)

function readJson(p, what) {
  const text = readOrUndefined(p)
  if (text === undefined) return undefined
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new CannotCheck(`${what}（${p}）が JSON として読めません: ${error.message}`)
  }
}

function config() {
  const { config, errors } = loadConfig(root)
  if (errors.length > 0) throw new CannotCheck(`設定の誤り:\n${errors.map((e) => `- ${e}`).join("\n")}`)
  return config
}

/** 失敗したコマンドの標準エラーの最後の数行（スタックトレースは除く） */
function tail(error) {
  const text = `${error.stderr ?? ""}\n${error.stdout ?? ""}`
  return text
    .split("\n")
    .filter((l) => l.trim() && !/^\s+at\s/.test(l))
    .slice(-8)
    .join("\n")
}

/** cdxgen で SBOM を作る（日時の入ったそのままの形）。cdxgen はネットワークから取る */
async function generateSbom(cfg) {
  const dir = mkdtempSync(join(tmpdir(), "bom-"))
  const out = join(dir, "sbom.json")
  const args = [
    "--yes",
    `@cdxgen/cdxgen@${cfg.cdxgen.version}`,
    ...cfg.cdxgen.types.flatMap((t) => ["-t", t]),
    "--spec-version",
    cfg.specVersion,
    "--no-install-deps",
    "--no-include-formulation",
    ...cfg.cdxgen.exclude.flatMap((e) => ["--exclude", e]),
    ...cfg.cdxgen.args,
    "-o",
    out,
    ".",
  ]
  const win = process.platform === "win32"
  try {
    await run(win ? "npx.cmd" : "npx", args, { cwd: root, maxBuffer: 256 * 1024 * 1024, shell: win })
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw new CannotCheck(`cdxgen ${cfg.cdxgen.version} で SBOM を作れませんでした:\n${tail(error)}`)
  }
  if (!existsSync(out)) throw new CannotCheck("cdxgen が SBOM を書きませんでした")
  const bom = JSON.parse(readFileSync(out, "utf8"))
  rmSync(dir, { recursive: true, force: true })
  // 作成者は生成ツールの既定（OWASP Foundation）ではなく、この SBOM に責任を持つ側にする（CISA の最小要素）
  bom.metadata = { ...bom.metadata, authors: [{ name: cfg.author }] }
  return bom
}

/** 手がかりを探す対象か（コードのファイルで、scan.include の中にあり、外す場所に当たらない） */
function scannedBy(cfg) {
  const excludes = [...ALWAYS_SCAN_EXCLUDES, ...cfg.scan.exclude]
  const included = (f) => cfg.scan.include.length === 0 || matchesAny(f, cfg.scan.include)
  return (f) => isCodeFile(f) && included(f) && !matchesAny(f, excludes)
}

/** 暗号の手がかりを探すファイル（Git が追跡するもの＋未追跡で無視されていないもの） */
async function codeFiles(cfg) {
  const { stdout } = await run(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "--", ...cfg.scan.include],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 },
  )
  const scanned = scannedBy(cfg)
  return [...new Set(stdout.split("\n"))].filter((f) => f && scanned(f) && existsSync(at(f)))
}

async function scanCode(cfg) {
  const files = await codeFiles(cfg)
  return files.flatMap((f) => scanText(f, readFileSync(at(f), "utf8")))
}

const staleOf = (cfg, inventory, candidates) => staleLocations(inventory, readOrUndefined, candidates, scannedBy(cfg))

function readInventory() {
  const inventory = readJson(INVENTORY_PATH, "暗号の棚卸し")
  if (!inventory) throw new CannotCheck(`暗号の棚卸し（${INVENTORY_PATH}）がありません。bom スキルの init で作ってください`)
  return inventory
}

const status = (missing, stale, unknown) => (unknown ? "⚠️ 確かめられない" : missing ? "⚠️ 無い" : stale ? "⚠️ 古い" : "✅ 最新")

function listSection(lines, title, items, fmt, limit = 50) {
  if (items.length === 0) return
  lines.push(`**${title}（${items.length}）**`, "", ...items.slice(0, limit).map((x) => `- ${fmt(x)}`))
  if (items.length > limit) lines.push(`- ほか ${items.length - limit} 件`)
  lines.push("")
}

function sbomDiffLines(lines, d) {
  listSection(lines, "増えた", d.added, (c) => `${c.name} ${c.to}${c.scope ? `（${c.scope}）` : ""} — ${c.license}`)
  listSection(lines, "消えた", d.removed, (c) => `${c.name} ${c.from}`)
  listSection(lines, "版が変わった", d.versionChanged, (c) => `${c.name} ${c.from} → ${c.to}`)
  listSection(lines, "ライセンスが変わった", d.licenseChanged, (c) => `${c.name}: ${c.from} → ${c.to}`)
}

function report(f) {
  const warnings = []
  const lines = ["## SBOM・CBOM の確認", ""]
  const regenerate = `${CMD} generate で作り直してコミットしてください`
  if (f.inventoryErrors.length > 0) {
    warnings.push(`暗号の棚卸し（${INVENTORY_PATH}）の形に誤りがあります（${f.inventoryErrors.length} 件）`)
  }
  if (f.sbomMissing) warnings.push(`SBOM（${SBOM_PATH}）がありません。${regenerate}`)
  else if (f.sbomStale) warnings.push(`SBOM（${SBOM_PATH}）が依存と食い違っています。${regenerate}`)
  if (f.inventoryErrors.length === 0) {
    if (f.cbomMissing) warnings.push(`CBOM（${CBOM_PATH}）がありません。${regenerate}`)
    else if (f.cbomStale) warnings.push(`CBOM（${CBOM_PATH}）が棚卸しと食い違っています。${regenerate}`)
  }
  if (f.uncovered.length > 0) {
    warnings.push(`棚卸しに無い暗号の使用が ${f.uncovered.length} か所あります（${INVENTORY_PATH} に足してください）`)
  }
  if (f.staleLocations.length > 0) warnings.push(`棚卸しの場所が今のコードと合いません（${f.staleLocations.length} か所）`)
  if (f.unknownLibraries.length > 0) {
    warnings.push(`棚卸しが SBOM に無いライブラリを名指ししています: ${f.unknownLibraries.join("・")}`)
  }

  const count = (n, none = "✅ 無し") => (n === 0 ? none : `⚠️ ${n} か所`)
  lines.push(
    "| 確かめたこと | 結果 |",
    "|---|---|",
    `| SBOM（${SBOM_PATH}） | ${status(f.sbomMissing, f.sbomStale)} |`,
    `| CBOM（${CBOM_PATH}） | ${status(f.cbomMissing, f.cbomStale, f.inventoryErrors.length > 0)} |`,
    `| 暗号の棚卸しの形 | ${f.inventoryErrors.length === 0 ? "✅ 正しい" : `⚠️ ${f.inventoryErrors.length} 件の誤り`} |`,
    `| 棚卸しに無い暗号の使用 | ${count(f.uncovered.length)} |`,
    `| 棚卸しの場所のずれ | ${count(f.staleLocations.length)} |`,
    "",
  )
  if (f.inventoryErrors.length > 0) {
    lines.push("### ⚠️ 暗号の棚卸しの形の誤り", "", ...f.inventoryErrors.map((e) => `- ${e}`), "")
  }
  if (f.sbomDiff && !isEmptyDiff(f.sbomDiff)) {
    lines.push("### 依存の変化（コミットされた SBOM → 今の依存）", "")
    sbomDiffLines(lines, f.sbomDiff)
  }
  if (f.uncovered.length > 0) {
    lines.push("### 棚卸しに無い暗号の使用", "", ...f.uncovered.map((c) => `- \`${c.file}:${c.line}\` ${c.token}`), "")
  }
  if (f.staleLocations.length > 0) {
    lines.push("### 棚卸しの場所のずれ", "", ...f.staleLocations.map((s) => `- ${s.item}: \`${s.location}\` ${s.reason}`), "")
  }
  const weak = f.weak.filter((w) => !w.explained)
  if (weak.length > 0) {
    lines.push(
      "### 見直しの目安：弱いとされる暗号（理由が notes に無いもの）",
      "",
      ...weak.map((w) => `- ${w.id}（${w.scope}）: ${w.name}`),
      "",
    )
  }
  if (warnings.length === 0) lines.push("すべて最新です。")
  return { markdown: lines.join("\n"), warnings }
}

function publish(markdown, warnings) {
  console.log(markdown)
  if (!inActions) return
  for (const w of warnings) console.log(`::warning title=SBOM・CBOM::${w}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`)
}

async function check(fullDir, strict) {
  const cfg = config()
  const inventory = readInventory()
  const inventoryErrors = validateInventory(inventory)
  const freshSbom = await generateSbom(cfg)
  const committedSbom = readJson(SBOM_PATH, "SBOM")
  const committedCbom = readJson(CBOM_PATH, "CBOM")
  const freshCbom =
    inventoryErrors.length === 0 ? buildCbom(inventory, freshSbom, cfg) : undefined
  const candidates = await scanCode(cfg)

  const { markdown, warnings } = report({
    inventoryErrors,
    sbomMissing: !committedSbom,
    sbomStale: !!committedSbom && !sameBom(committedSbom, freshSbom),
    sbomDiff: committedSbom ? diffSbom(componentsOf(committedSbom), componentsOf(freshSbom)) : undefined,
    cbomMissing: !committedCbom,
    cbomStale: !!committedCbom && !!freshCbom && !sameBom(committedCbom, freshCbom),
    uncovered: inventoryErrors.length === 0 ? uncovered(candidates, inventory) : [],
    staleLocations: inventoryErrors.length === 0 ? staleOf(cfg, inventory, candidates) : [],
    unknownLibraries: inventoryErrors.length === 0 ? unknownLibraries(inventory, freshSbom) : [],
    weak: inventoryErrors.length === 0 ? weakItems(inventory) : [],
  })
  publish(markdown, warnings)
  if (fullDir) {
    mkdirSync(fullDir, { recursive: true })
    writeFileSync(join(fullDir, "sbom.cdx.json"), stringifyBom(freshSbom))
    if (freshCbom) writeFileSync(join(fullDir, "cbom.cdx.json"), stringifyBom(withStamp(freshCbom)))
    writeFileSync(join(fullDir, "check.md"), `${markdown}\n`)
    console.log(`\n完全版を ${fullDir} に書きました`)
  }
  return strict && warnings.length > 0 ? 1 : 0
}

async function generate() {
  const cfg = config()
  const inventory = readInventory()
  const errors = validateInventory(inventory)
  if (errors.length > 0) {
    throw new CannotCheck(`暗号の棚卸し（${INVENTORY_PATH}）の形に誤りがあります:\n${errors.map((e) => `- ${e}`).join("\n")}`)
  }
  const sbom = await generateSbom(cfg)
  mkdirSync(dirname(at(SBOM_PATH)), { recursive: true })
  writeFileSync(at(SBOM_PATH), stringifyBom(normalizeBom(sbom)))
  writeFileSync(at(CBOM_PATH), stringifyBom(buildCbom(inventory, sbom, cfg)))
  const comps = componentsOf(sbom)
  const unknownLicense = comps.filter((c) => licenseOf(c) === "（不明）").length
  console.log(`SBOM: ${SBOM_PATH}（部品 ${comps.length} 件・ライセンス不明 ${unknownLicense} 件）`)
  console.log(`CBOM: ${CBOM_PATH}（暗号 ${inventory.items.length} 件）`)
  const candidates = await scanCode(cfg)
  const left = uncovered(candidates, inventory)
  const stale = staleOf(cfg, inventory, candidates)
  const libs = unknownLibraries(inventory, sbom)
  if (left.length + stale.length + libs.length > 0) {
    console.log(`\n棚卸しを見直してください（${CMD} check で詳しく出ます）:`)
    for (const c of left) console.log(`- 棚卸しに無い暗号の使用: ${c.file}:${c.line} ${c.token}`)
    for (const s of stale) console.log(`- 場所のずれ: ${s.item} ${s.location}（${s.reason}）`)
    for (const l of libs) console.log(`- SBOM に無いライブラリ: ${l}`)
  }
  return 0
}

async function scan(json) {
  const cfg = config()
  const candidates = await scanCode(cfg)
  const inventory = readJson(INVENTORY_PATH, "暗号の棚卸し")
  const left = inventory && validateInventory(inventory).length === 0 ? uncovered(candidates, inventory) : candidates
  const isLeft = new Set(left.map((c) => `${c.file}:${c.line}`))
  const rows = candidates.map((c) => ({ ...c, covered: !isLeft.has(`${c.file}:${c.line}`) }))
  if (json) {
    console.log(JSON.stringify(rows, null, 2))
    return 0
  }
  const byFile = new Map()
  for (const r of rows) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r])
  for (const [file, list] of byFile) {
    console.log(file)
    for (const r of list) console.log(`  ${r.covered ? "✅" : "⚠️"} ${r.line}: ${r.token}`)
  }
  console.log(`\n手がかり ${rows.length} か所（棚卸しに無いもの ${left.length} か所）`)
  return 0
}

/** git の版の中のファイル（無ければ undefined） */
async function readAtRef(ref, path, cwd = root) {
  try {
    const { stdout } = await run("git", ["show", `${ref}:${path}`], { cwd, maxBuffer: 256 * 1024 * 1024 })
    return JSON.parse(stdout)
  } catch {
    return undefined
  }
}

/** 版をコミットの ID にする。無い版を「docs/bom/ が無い」と取り違えないように、ここで止める */
async function commitOf(ref, cwd) {
  try {
    const { stdout } = await run("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`], { cwd })
    return stdout.trim()
  } catch {
    throw new CannotCheck(`git の版 ${ref} が見つかりません（${cwd}）`)
  }
}

/** 版の中の JSON。ファイルが無ければ undefined、あるのに読めなければ止める */
async function readJsonAt(commit, path, cwd) {
  const { stdout } = await run("git", ["ls-tree", "--full-tree", commit, "--", path], { cwd })
  if (!stdout.trim()) return undefined
  const json = await readAtRef(commit, path, cwd)
  if (json === undefined) throw new CannotCheck(`${commit} の ${path} が JSON として読めません`)
  return json
}

async function diff(ref, after) {
  let beforeSbom, beforeInv, afterSbom, afterInv
  if (after === undefined) {
    ;[beforeSbom, beforeInv] = await Promise.all([readAtRef(ref, SBOM_PATH), readAtRef(ref, INVENTORY_PATH)])
    afterSbom = readJson(SBOM_PATH, "SBOM")
    afterInv = readJson(INVENTORY_PATH, "暗号の棚卸し")
  } else {
    // 台本の置き場所ではなく、今いるリポジトリを見る（スキルの置き場所から直接動かすため）
    const cwd = process.cwd()
    const [from, to] = await Promise.all([commitOf(ref, cwd), commitOf(after, cwd)])
    ;[beforeSbom, beforeInv, afterSbom, afterInv] = await Promise.all([
      readJsonAt(from, SBOM_PATH, cwd),
      readJsonAt(from, INVENTORY_PATH, cwd),
      readJsonAt(to, SBOM_PATH, cwd),
      readJsonAt(to, INVENTORY_PATH, cwd),
    ])
  }
  const lines = [`## SBOM・CBOM の変化（${ref} → ${after ?? "今"}）`, ""]
  if (!afterSbom && !afterInv) {
    lines.push(`docs/bom/ がありません。`)
  } else {
    const d = diffSbom(componentsOf(beforeSbom), componentsOf(afterSbom))
    lines.push("### 依存（SBOM）", "")
    if (!beforeSbom) lines.push(`${ref} には SBOM がありません（今回はじめて作った。部品 ${componentsOf(afterSbom).length} 件）`, "")
    else if (isEmptyDiff(d)) lines.push("変化なし", "")
    else sbomDiffLines(lines, d)
    const i = diffInventory(beforeInv, afterInv)
    lines.push("### 暗号（棚卸し）", "")
    if (i.added.length + i.removed.length + i.changed.length === 0) lines.push("変化なし", "")
    const fmt = (x) => `${x.id}（${x.scope}）: ${x.name}`
    listSection(lines, "増えた", i.added, fmt)
    listSection(lines, "消えた", i.removed, fmt)
    listSection(lines, "書き換えた", i.changed, fmt)
    const weak = weakItems({ items: i.added.concat(i.changed) })
    if (weak.length > 0) {
      lines.push(
        "**見直しの目安：増えた・書き換えた項目のうち、弱いとされる暗号**",
        "",
        ...weak.map((w) => `- ${w.id}: ${w.name}${w.explained ? "（notes に理由あり）" : "（理由が notes に無い）"}`),
        "",
      )
    }
  }
  console.log(lines.join("\n"))
  return 0
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (command === "generate") return generate()
  if (command === "check") {
    const i = rest.indexOf("--full")
    const fullDir = i >= 0 ? rest[i + 1] : undefined
    if (i >= 0 && !fullDir) {
      console.error("--full には書き出すフォルダを付けてください")
      return 2
    }
    return check(fullDir ? resolve(fullDir) : undefined, rest.includes("--strict"))
  }
  if (command === "scan") return scan(rest.includes("--json"))
  if (command === "diff" && rest[0] && rest.length <= 2) return diff(rest[0], rest[1])
  console.error(`使い方: ${CMD} generate | check [--full <dir>] [--strict] | scan [--json] | diff <git の版> [<後の版>]`)
  return 2
}

main().then(
  (code) => process.exit(code),
  (error) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`SBOM・CBOM を確かめられませんでした: ${message}`)
    if (inActions) {
      const first = message.split("\n")[0]
      console.log(`::error title=SBOM・CBOM::確かめられませんでした: ${first}`)
      if (process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## SBOM・CBOM の確認\n\n❌ 確かめられませんでした\n\n\`\`\`\n${message}\n\`\`\`\n`)
      }
    }
    process.exit(1)
  },
)
