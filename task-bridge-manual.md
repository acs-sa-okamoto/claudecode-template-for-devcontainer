# task-bridge マニュアル

Claude Code が DevContainer 内の開発作業で登録するタスク（ローカル SQLite に蓄積）を、
**Web UI で一覧表示する**ための個人用アプリ。beam ワークフローの**実装中にタスク進捗をリアルタイムに眺めるダッシュボード**として使う。
読み取り専用で、タスクを書き換えたり外部のサービスへ送ったりはしない。

- 対象環境: Windows 11 + VS Code DevContainer（Linux コンテナ）
- アクセス: コンテナ内で Web サーバーを起動し、ホスト側ブラウザから `http://localhost:3939`
- 言語: 日本語 / 個人利用・`localhost` バインド・認証なし

> 以前の版にあった Notion 連携（タスクの登録・一括登録・削除の反映・連携あり／閲覧専用の 2 つのモード）は外した。
> `.env` に `NOTION_API_TOKEN` などが残っていても無視される。不要になったトークンは `.env` から消し、Notion の側でもインテグレーションを削除する。

---

## 目次

1. [主な機能](#1-主な機能)
2. [技術スタック・構成](#2-技術スタック構成)
3. [セットアップ](#3-セットアップ)
4. [起動方法](#4-起動方法)
5. [ダッシュボード（.beam/dashboard）](#5-ダッシュボードbeamdashboard)
6. [画面と使い方](#6-画面と使い方)
7. [ソース DB のスキーマ（beam 連携）](#7-ソース-db-のスキーマbeam-連携)
8. [API エンドポイント](#8-api-エンドポイント)
9. [hook 連携（ライブ更新・通知）](#9-hook-連携ライブ更新通知)
10. [テンプレートに配置するファイルの構成](#10-テンプレートに配置するファイルの構成)
11. [コマンド一覧](#11-コマンド一覧)
12. [トラブルシューティング](#12-トラブルシューティング)
13. [セキュリティ・制約](#13-セキュリティ制約)

---

## 1. 主な機能

- **タスク一覧表示**: ソース SQLite（`data/tasks.db`）の全プロジェクト（テーブル）のタスクを、プロジェクトごとの**表**で `task_id` 昇順に表示。列は `task_id / title / content / created_at / updated_at / status`（詳細は[§6](#6-画面と使い方)）。
- **ライブ更新**: Claude Code の hook（HTTP）を受信すると SSE で UI に知らせ、一覧を取り直す。hook で更新された行は次の再読込までハイライトする。
- **通知**: hook を 5 秒集約 → ブラウザ通知（Web Notifications）。UI のトグルで ON/OFF（ON 時にブラウザの通知許可を要求）。DevContainer 内でも動作する。
- **テーマ**: ライト/ダーク切替（ブラウザに保持）。
- **ログ**: 通知発火・DB エラー・起動/停止を `logs/app.log` に記録。100MB 超で自動ローテーション（5 世代）。
- **設定は要らない**: 既定値（ポート 3939・`../../data/tasks.db`）のまま動く。

---

## 2. 技術スタック・構成

| 区分 | 採用 |
|---|---|
| 言語 / ランタイム | TypeScript（strict）/ Node.js 24（`.beam/dashboard/package.json` の engines で `24.x` に固定。DevContainer と同じ版） |
| パッケージマネージャ | pnpm |
| サーバー | Hono + `@hono/node-server` |
| DB | better-sqlite3（SQLite） |
| ログ | pino（`logs/app.log`） |
| フロントエンド | Vite + 素の TypeScript（フレームワークなし） |
| テスト | Vitest（単体）/ Playwright（E2E） |

### コンポーネント

```
ブラウザ(UI) ──HTTP/SSE──> Hono サーバー(127.0.0.1:3939)
                              ├─ TaskReader    … ソース DB(data/tasks.db) を readonly で読む
                              ├─ SettingsStore … 設定 DB(data/app.db): 通知の ON/OFF だけを保持
                              ├─ Notifier      … 5 秒集約（通知はブラウザの Web Notifications で表示）
                              └─ 静的配信      … Vite 成果物(dist/web)
```

- ソース DB は **読み取り専用**で開くため、Claude Code が書き込み中でも安全に読める。
- 設定 DB（`data/app.db`）は通知の ON/OFF だけを保存する。以前の版が作った表（連携状態など）が残っていても読まない。

---

## 3. セットアップ

### 3.1 DevContainer

VS Code で「Reopen in Container」。`.devcontainer/post-create.sh` が以下を自動実行する：
1. 依存インストール（`pnpm install`）
2. Playwright（Chromium）導入
3. データ用のディレクトリの作成
4. **ダッシュボード（`.beam/dashboard`＝task-bridge 本体）の依存導入＆ in-place ビルド**

### 3.2 環境変数（`.beam/dashboard/.env`。すべて任意）

既定値のままでよければ `.env` は要らない。変えたいときだけ `.beam/dashboard/.env.example` をコピーして `.beam/dashboard/.env` を作り、変えたい値だけ書く。

> **配置: ダッシュボードと同じディレクトリに置く（プロジェクトルートには置かない）。**
> ルートに置くと、同じリポジトリで動くアプリのフレームワーク（例: Next.js はルートの `.env` を
> 自動で読み込む）に混入し、`PORT` のような一般的な名前の変数が衝突する。

| 変数 | 既定 | 説明 |
|---|---|---|
| `SOURCE_DB_PATH` | `../../data/tasks.db` | 読み取るソース DB のパス |
| `PORT` | `3939` | Web サーバーのポート（127.0.0.1 バインド）。`BEAM_DASHBOARD_PORT` があればそちらが優先 |
| `APP_DB_PATH` | `data/app.db` | 設定 DB のパス |

- 優先順は「環境変数 > `.env` > 既定値」。`run.sh` は `.env` をシェルとして実行せず、`KEY=VALUE` の行だけを読む。
- `.env` は Git 管理外（`.gitignore` の `.env` パターンはスラッシュを含まないため、どの階層でも除外される）。リポジトリには `.beam/dashboard/.env.example` のみ。

---

## 4. 起動方法

| 方法 | コマンド / 操作 | 用途 |
|---|---|---|
| 開発サーバー | `pnpm dev`（`tsx watch`） | 開発（ホットリロード） |
| 本番起動 | `pnpm start`（`node dist/server/index.js`） | ビルド済みを起動 |
| ビルド | `pnpm build` | server(tsc) + web(vite) |
| ダッシュボード | `bash .beam/dashboard/run.sh` または VS Code タスク「🔭 beam ダッシュボードを開く」 | 実装中の閲覧（[§5](#5-ダッシュボードbeamdashboard)） |

ブラウザで `http://localhost:3939/` を開く（DevContainer ではポート転送される）。

---

## 5. ダッシュボード（.beam/dashboard）

実装フェーズ中に、コードの隣でタスク進捗を眺めるためのツール。**task-bridge 本体一式を自己完結で `.beam/dashboard/` に配置**している（製品コードの場所であるプロジェクト直下の `src/` を占有しないため）。依存導入・ビルド・起動はこのディレクトリで行う。

### 起動・表示

- **自動起動**: `.vscode/tasks.json` の `runOn: folderOpen` タスクが、コンテナ/フォルダを開くと自動でサーバーを起動。
- **自動表示**: `forwardPorts:[3939]` + `onAutoForward: openPreview` により、**VS Code 内の Simple Browser タブ**で自動表示される。
- **再表示**: タブを閉じたら コマンドパレット → 「Tasks: Run Task」→ **「🔭 beam ダッシュボードを開く」**。`run.sh` がサーバーを起動し直し、ポート再検出でタブが再表示される。
- 許可プロンプト「自動タスクを許可しますか？」は `.vscode/settings.json` の `task.allowAutomaticTasks: "on"` で抑止済み。

### 起動スクリプト `run.sh` の挙動

- CWD を `.beam/dashboard` にして起動（静的 UI は `./dist/web`、設定 DB は `./data/app.db`）。
- `dist/server/index.js` が無ければ、依存導入とビルドをしてから起動する（自己復旧）。
- `SOURCE_DB_PATH` と `PORT` を「環境変数 > `.env` > 既定値」の順で決め、残りの設定は `node --env-file-if-exists=.env` で読む。
- PID ファイル（`dashboard.pid`）で再起動安全（再実行＝旧インスタンス停止→再起動→タブ再表示）。

> **ダッシュボードを更新したとき**: `run.sh` はビルド成果物が無いときしかビルドしない。新しい版のファイルに入れ替えたら、ダッシュボードを止めて `.beam/dashboard/node_modules` と `.beam/dashboard/dist` を消してから起動し直す（次の起動で入れ直しとビルドが走る）。

---

## 6. 画面と使い方

| 操作 | 説明 |
| --- | --- |
| 一覧 | プロジェクトごとに**表**でグループ化、各グループ内は `task_id` 昇順（列は下記「表示カラム」） |
| 通知 ON/OFF | ヘッダのトグル（ON 時にブラウザの通知許可を要求。OFF でも一覧更新は継続） |
| テーマ | ライト/ダーク切替（リロードしても保持） |

### 表示カラム

一覧は次の列を**この順**で表示する（プロジェクト名は表の見出し `<h2>`）。読み取り専用で、操作ボタンは無い。

| 列 | 表示 |
|---|---|
| タスクID（`task_id`） | 例 `TASK-0001` |
| タイトル（`title`） | タスク名 |
| 内容（`content`） | タスク概要。**小さいウィンドウでも半角40文字分（`min-width: 40ch`）の幅を確保**し、収まらなければ折り返し／横スクロール |
| 作成日時（`created_at`） | JST |
| 更新日時（`updated_at`） | JST |
| ステータス（`status`） | バッジ（未着手／進行中／レビュー中／完了） |

- hook で更新された行は、次の再読込まで行全体がハイライトされる。
- ソース DB から消えたタスクは、次の読込で一覧からも消える。

### ステータス値

- `status`: `ready` / `in_progress` / `in_review` / `done`

---

## 7. ソース DB のスキーマ（beam 連携）

ソース DB（`data/tasks.db`）は beam4 が生成する。task-bridge はこれを読む。

- **テーブル名 = 要件名（ケバブケース、例 `task-bridge`）**。ハイフンを含むため、識別子はダブルクォートで扱う。
- **`task_id` は TEXT**（例 `"TASK-0001"`）。数値ではなく文字列。
- 主な列: `task_id, title, content, status, is_deleted, created_at, updated_at`（ほか `phase`, `story_point` 等）。
- task-bridge が読む列（「タスクテーブル」とみなす必須列）: `task_id, title, content, status, created_at, updated_at`。それ以外の列は読まない（以前の版で作ったテーブルに残る `notion_sync_status`・`update_badge` も読まない）。

> 既存 DB を読むアプリでは「実スキーマ（テーブル名の命名規則・ID の型）」を前提に実装すること。テーブル名のハイフンや `TASK-XXXX` 文字列 ID を取りこぼすと一覧が空になる。

---

## 8. API エンドポイント

| メソッド・パス | 用途 |
|---|---|
| `GET /health` | 死活確認 |
| `GET /api/tasks` | タスク一覧（プロジェクトごとにグループ化） |
| `GET /api/events` | SSE ストリーム（`tasks_changed` を push） |
| `POST /api/hook` | Claude Code からの更新イベント受信（`{type, project, taskId}`） |
| `GET /POST /api/notifications` | 通知 ON/OFF の取得・更新 |
| `GET /`, `GET /*` | 静的 UI（Vite 成果物 `dist/web`） |

---

## 9. hook 連携（ライブ更新・通知）

Claude Code（または beam5 / tdd-implement / direct-implement）が**タスクの status を更新するたび**に hook を叩くと、一覧が SSE で即時更新され、ブラウザ通知が出る（hook は best-effort・ダッシュボード未起動なら無視）。

```bash
curl -s -m 2 -X POST http://127.0.0.1:${BEAM_DASHBOARD_PORT:-3939}/api/hook \
  -H 'content-type: application/json' \
  -d '{"type":"status_changed","project":"<要件名>","taskId":"TASK-0001"}' >/dev/null 2>&1 || true
```

- `project` = 要件名（テーブル名）、`taskId` = `TASK-XXXX`。
- 通知は最初のイベントから 5 秒集約して 1 件にまとめる。

> 通知はダッシュボードを開いているブラウザが **Web Notifications** で表示します（`powershell.exe` やホスト常駐に非依存。**DevContainer 内でもそのまま動作します**）。表示にはヘッダの通知トグル ON とブラウザの通知許可が必要です（トグル ON 時に許可を要求）。SSE のライブ更新は通知設定に関わらず機能します。

---

## 10. テンプレートに配置するファイルの構成

ダッシュボードを**全 beam プロジェクトで使える**ようにするには、テンプレートリポジトリ
（`.claude/skills/template.conf` の `TEMPLATE_REPO`）に以下を配置する。

```
<テンプレートリポジトリ>/
├── .beam/
│   └── dashboard/                 # task-bridge 本体一式（自己完結。製品の src/ を占有しない）
│       ├── src/ test/             # アプリ本体（server/web/shared）とテスト
│       ├── package.json           # 依存＋ビルド/テスト/起動スクリプト
│       ├── tsconfig*.json / vite.config.ts / vitest.config.ts / playwright.config.ts / eslint.config.js
│       ├── run.sh                 # 起動スクリプト（設定の読み込み・PID 管理・自己復旧）
│       ├── README.md              # ダッシュボード本体の説明
│       ├── .env.example           # SOURCE_DB_PATH / PORT / APP_DB_PATH（すべて任意。ルートには置かない）
│       ├── .gitignore             # dist/ node_modules/ data/ logs/ dashboard.pid を無視
│       └── dist/                  # ★ ビルド成果物。postCreate で in-place ビルド（コミットしない）
│
├── .devcontainer/
│   ├── devcontainer.json          # forwardPorts:[3939] + portsAttributes(openPreview) + postCreate
│   └── post-create.sh             # .beam/dashboard の依存導入＆ in-place ビルド + gh 認証セットアップ
│
├── .vscode/
│   ├── tasks.json                 # 「🔭 beam ダッシュボードを開く」(runOn: folderOpen)
│   └── settings.json              # task.allowAutomaticTasks: "on"（自動タスク許可プロンプト抑止）
│
├── docs/
│   └── rule/
│       └── ai-security-guardrails.md   # セキュリティ・ガードレール（AI 常時参照）
│
└── CLAUDE.md                      # プロジェクト指示書（@docs/rule/... をインポート、beam 構成を記載）
```

### 配置上のポイント

| 項目 | 方針 |
|---|---|
| `dist/`（ビルド成果物） | **コミットしない**。`post-create.sh` が `.beam/dashboard` 内で `pnpm install && pnpm build`（in-place）して生成する。 |
| `node_modules/`（ダッシュボード） | `post-create.sh` が `pnpm --dir .beam/dashboard install` で導入（better-sqlite3 をネイティブビルド） |
| `data/` `logs/` `dashboard.pid` | 生成物（`.gitignore` 済み） |
| `SOURCE_DB_PATH` | `.beam/dashboard/run.sh` は既定で `../../data/tasks.db` を参照するため、各プロジェクトの `data/tasks.db` を自動的に見る |
| 権限 | ビルドは **node ユーザー**で実行する（root で実行すると `dist/` が root 所有になり、次回 build が `EACCES` になる） |

### post-create.sh に含める処理（要点）

```bash
pnpm --dir .beam/dashboard install          # 依存導入（better-sqlite3 ネイティブビルド）
pnpm --dir .beam/dashboard build            # server + web を .beam/dashboard/dist へ（in-place）
mkdir -p data .beam/dashboard/data          # ソース tasks.db はルート data/、設定 DB は .beam/dashboard/data/
```

---

## 11. コマンド一覧

| 目的 | コマンド |
|---|---|
| 依存インストール | `pnpm install` |
| 開発サーバー | `pnpm dev` |
| 本番起動 | `pnpm start` |
| ビルド | `pnpm build` / `pnpm build:server` / `pnpm build:web` |
| 型チェック | `pnpm typecheck` |
| 単体テスト | `pnpm test` |
| E2E テスト | `pnpm test:e2e` |
| Lint / Format | `pnpm lint` / `pnpm format` |
| ダッシュボード起動 | `bash .beam/dashboard/run.sh` |

---

## 12. トラブルシューティング

| 症状 | 原因・対処 |
|---|---|
| 一覧が空（`projects:[]`） | ソース DB のテーブル名が読み取り対象外。テーブル名にハイフン（ケバブケース）が含まれていないか、必須列があるか確認。`SOURCE_DB_PATH` が正しいか確認 |
| `EADDRINUSE: ... 3939` | 既に同ポートで起動中。`run.sh` は PID ファイルで再起動するが、別経路で起動した残プロセスは手動停止（`fuser -k 3939/tcp` 等） |
| ビルドが `EACCES: ... dist/web/assets` で失敗 | `dist/` が root 所有。`sudo chown -R node:node dist .beam` で node 所有に戻す（root でビルドしないこと） |
| ダッシュボードのタブが自動で開かない | DevContainer を再オープン（`tasks.json` / `devcontainer.json` は再オープンで反映）。それでも出なければ コマンドパレット →「Simple Browser: Show」で URL を開く |
| 更新したのに以前の画面のまま（Notion のボタンが残る等） | 古いビルドが動いている。ダッシュボードを止め、`.beam/dashboard/node_modules` と `.beam/dashboard/dist` を消してから起動し直す（[§5](#5-ダッシュボードbeamdashboard)） |

---

## 13. セキュリティ・制約

- **localhost バインド + HTTP のみ**・**認証なし**（個人利用前提・外部到達不能）。
- 外部のサービスへは通信しない。シークレットは要らない。
- ソース DB は **readonly** で開く。
- 想定: PC ブラウザのみ（モバイル非対応）・日本語表示・完全無料（追加有料サービス非依存）。
- 表示上限の目安: タスク 1,000 件まで（5 秒以内描画）。

---

*本マニュアルは task-bridge のソース・設計（docs/spec, docs/design）と実装に基づく。詳細仕様は各プロジェクトの `docs/` を参照。*
