// diff <前> <後> のテスト（使い捨てのリポジトリで動かす）。
// 他人の PR を見るときに、PR の側の台本と作業中のファイルを使わないことを確かめる。
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { after, before, describe, it } from "node:test"
import { fileURLToPath } from "node:url"

const SKILL_BOM = join(dirname(fileURLToPath(import.meta.url)), "../scripts/bom.mjs")
let dir
let base
let pr

const git = (...a) => execFileSync("git", ["-c", "core.autocrlf=false", ...a], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
const write = (p, text) => {
  mkdirSync(dirname(join(dir, p)), { recursive: true })
  writeFileSync(join(dir, p), text)
}
const sbom = (...names) =>
  JSON.stringify({
    components: names.map((n) => ({ type: "library", "bom-ref": `pkg:npm/${n}@1.0.0`, name: n, version: "1.0.0", purl: `pkg:npm/${n}@1.0.0` })),
  })
const commit = (m) => {
  git("add", "-A")
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", m)
  return git("rev-parse", "HEAD")
}
const diff = (...refs) => spawnSync("node", [SKILL_BOM, "diff", ...refs], { cwd: dir, encoding: "utf8" })

before(() => {
  dir = mkdtempSync(join(tmpdir(), "bom-diff-"))
  git("init", "-q", "-b", "main")
  write("docs/bom/sbom.cdx.json", sbom("aaa"))
  write("scripts/bom/bom.mjs", 'console.log("BASE")')
  base = commit("base")
  git("checkout", "-q", "-b", "pr")
  write("docs/bom/sbom.cdx.json", sbom("aaa", "added-by-pr"))
  write("scripts/bom/bom.mjs", 'console.log("PR-SCRIPT-RAN")')
  pr = commit("pr")
  git("checkout", "-q", "main")
  write("docs/bom/sbom.cdx.json", sbom("aaa", "working-tree-only"))
})
after(() => rmSync(dir, { recursive: true, force: true }))

describe("diff <前> <後>", () => {
  it("2 つの版だけを比べ、作業中のファイルも PR の台本も使わない", () => {
    const r = diff(base, pr)
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /added-by-pr/)
    assert.doesNotMatch(r.stdout, /working-tree-only|PR-SCRIPT-RAN/)
  })
  it("変化が無ければ「変化なし」", () => {
    assert.match(diff(base, base).stdout, /変化なし/)
  })
  it("無い版は、docs/bom/ が無いことと取り違えずに失敗する", () => {
    const r = diff(base, "no-such-ref")
    assert.equal(r.status, 1)
    assert.match(r.stderr, /no-such-ref/)
  })
  it("- で始まる版を git の引数として読ませない", () => {
    assert.equal(diff(base, "--output=x").status, 1)
  })
  it("JSON が壊れていれば失敗する", () => {
    git("checkout", "-q", "-f", "pr")
    write("docs/bom/sbom.cdx.json", "{ broken")
    const broken = commit("broken")
    git("checkout", "-q", "main")
    assert.equal(diff(base, broken).status, 1)
  })
})
