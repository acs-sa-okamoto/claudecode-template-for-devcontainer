# スタックごとの設定と CI

bom スキルの init で読む。`docs/bom/bom.config.json` の `cdxgen.types`・`cdxgen.exclude`・`scan.include` と、`.github/workflows/bom.yml` の「依存の用意」と `paths` を、スタックに合わせて決める。

**確かめた範囲**: JavaScript・TypeScript（pnpm）だけ（2026-12。616 部品・2 回作って同じ中身・CI で動くことまで）。ほかのスタックは cdxgen の説明書に沿った 🟡 で、**初めて使うリポジトリで次の 3 つを確かめてから完了にする**。

1. `generate` を 2 回続けて実行し、2 回目の後に `git status docs/bom` で差分が無い（同じ入力から同じ中身）。
2. SBOM の部品の数が、lockfile の依存の数とおおむね合う（0 件や極端に少ないなら、依存の解決に失敗している）。
3. SBOM の中に絶対パス（`/home/…`・`/workspaces/…`）が無い（`grep -c '"/[a-z]' docs/bom/sbom.cdx.json`）。あると、手元と CI で中身が変わる。

## 1. cdxgen の種類（`cdxgen.types`）と、要るもの

| スタック | `types` | 依存の解決に要るもの | 確からしさ |
|---|---|---|---|
| Node.js（npm・pnpm・yarn） | `js` | lockfile。ライセンスを拾うため、依存を入れてから作る（`--no-install-deps` は付けたまま） | 🔵 |
| Python（pip・Poetry・uv） | `python` | lockfile（`requirements.txt` の固定・`poetry.lock`・`uv.lock`）。固定の無い `requirements.txt` だけだと版が決まらない | 🟡 |
| Java（Maven） | `java` | `mvn`（依存の木を mvn に解決させる）。CI に JDK と Maven を用意する | 🟡 |
| Java・Kotlin（Gradle） | `java` | `gradle` か Gradle Wrapper。CI に JDK を用意する | 🟡 |
| Go | `go` | `go.sum`。CI に Go を用意すると正確になる | 🟡 |
| .NET | `dotnet` | `packages.lock.json`（無ければ `dotnet restore` が要る） | 🟡 |
| PHP（Composer） | `php` | `composer.lock` | 🟡 |
| Ruby（Bundler） | `ruby` | `Gemfile.lock` | 🟡 |

- 複数のスタックがあるリポジトリ（フロントが Node・API が Python など）は、`types` に並べる（`["js", "python"]`）。
- `--no-install-deps` は台本が常に付ける（cdxgen に依存を入れさせない。入れるのは CI の「依存の用意」の役目）。
- 種類ごとの細かい引数（`--required-only` など）は `cdxgen.args` に書く。

## 2. SBOM から外す場所（`cdxgen.exclude`）

製品ではないものを外す。既定（ひな形）は `.beam/**`・`.claude/**`・`.devcontainer/**`・`dist/**`・`docs/**`。

- **`.claude/**` と `.devcontainer/**` は必ず外す**: スキルと DevContainer の道具（ui-shots など）は独自の lockfile を持っていて、外さないと部品が数百件混ざる（試行で 616 件が 871 件になった）。
- ビルドの出力（`build/**`・`out/**`・`target/**`・`.next/**`）、サンプル・ベンチマークのフォルダも外す。
- テストだけで使う依存は**外さない**（SBOM に `scope: optional` などで載るので、それで区別する）。

## 3. 暗号の手がかりを探す場所（`scan`）

- `include`: 自分たちのコードのフォルダ（`src`・`app`・`lib`・`functions`・`scripts`・`tests` など）。空なら Git が追跡するファイルすべて。小さなリポジトリなら空でよい。
- `exclude`: 生成されたコード（`**/generated/**`・`**/*.pb.go` など）、ベンダーのコピー（`vendor/**`）。
- `scripts/bom/**` と `docs/bom/**` は台本が常に外す（手がかりの文字列そのものを持つため）。
- 拾う規則は `scripts/lib/detect.mjs` の `LANGUAGES`。確かめたのは JavaScript・TypeScript だけ。ほかの言語で拾いすぎ・拾い漏れがあれば、**スキルの側の detect.mjs を直してテストを足し**、`upgrade` で写す（リポジトリの写しを直接直さない）。

## 4. CI の「依存の用意」（`bom.yml`）

**リポジトリに既存の CI があれば、その「依存の用意」の手順をそのまま写す**（Action の版の固定〔コミットのハッシュ〕もそろえる。同じ手順なら、同じ依存で SBOM が作られる）。無ければ下の例を使う。

どのスタックでも、cdxgen のために Node.js を用意する（Node のプロジェクトでなければ `node-version: "24"` のように版を書く）。

### Node.js（pnpm）— ひな形のまま

ひな形の `pnpm/action-setup` → `actions/setup-node`（`node-version-file: package.json`・`cache: pnpm`）→ `pnpm install --frozen-lockfile`。

### Node.js（npm）

```yaml
      - name: Node.js の用意
        uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version-file: package.json   # engines.node が無ければ .nvmrc か node-version: "24"
          cache: npm
      - name: 依存のインストール（lockfile 固定）
        run: npm ci
```

### そのほかのスタック

`actions/setup-python`・`actions/setup-java`・`actions/setup-go`・`actions/setup-dotnet` などを使う。**Action のコミットのハッシュは推測で書かない**。既存の CI から写すか、次で調べる（タグが注釈付きなら、もう一段たどってコミットを得る）。

```bash
gh api repos/actions/setup-python/releases/latest --jq .tag_name          # 最新の版
gh api repos/actions/setup-python/git/ref/tags/<版> --jq '.object.type + " " + .object.sha'
# object.type が tag なら: gh api repos/actions/setup-python/git/tags/<sha> --jq .object.sha
```

公開から 1 週間以上たった版を使う。

### `paths`（いつ動くか）

依存のファイル（`package.json`・lockfile・`pyproject.toml`・`pom.xml` など）、`scan.include` のフォルダ、`docs/bom/**`、`scripts/bom/**`、`.github/workflows/**` を並べる。`pull_request` と `push` に同じ一覧を書く。

## 5. 既知の落とし穴

| 落とし穴 | 対処 |
|---|---|
| `pnpm dlx @cdxgen/cdxgen` が CI でだけ失敗する | cdxgen 13.9.0 は `engines.pnpm >=12` を持ち、pnpm 10 では、キャッシュの無い CI で断られる（手元はキャッシュがあると通ってしまう）。台本は `npx --yes` で動かす |
| 警告だけの運用で、緑なのに何も確かめていなかった | 台本は「確かめられなかった」ときは終了コード 1 にする（古いだけなら 0）。CI のログに「確かめられませんでした」が出たら、まず再実行する |
| cdxgen を devDependencies に入れたくなる | 入れない。依存が大きく増え（試行で約 380MB）、cdxgen 自身の依存の脆弱性で監査が落ち、SBOM に cdxgen が混ざる |
| リポジトリの整形・Lint が台本を書き換える | `scripts/bom/` を Prettier・ESLint の対象から外す（写しなので、スキルの側と同じ中身を保つ。テストはスキルの側にある） |
