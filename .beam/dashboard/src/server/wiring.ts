// 本番起動の最終結線（TASK-0026 / Phase 6）。
//
// 実 TaskReader / SettingsStore / Notifier を生成し、createApp(deps) へ注入する形に
// 組み立てる。notifier / sseHub はアプリ寿命で 1 インスタンス（in-memory 状態を保持）。
//
// E2E はこの結線を実サービスで使いつつ、通知の発火（fireToast）だけを記録用に差し替える。
// これにより「本番と同じ結線・本物のロジック」で E2E を回せる。
//
// セキュリティ（P0）:
//   - サーバは 127.0.0.1 バインドのみ（NFR-102）。startServer がホスト名を固定。
//   - シークレットは扱わない（必要な設定はパスとポートだけ）。
//   - フロント→DB 直結なし（すべて API 経由）。

import type { Database } from "better-sqlite3"
import type { AppConfig } from "./config/env.js"
import { initAppDb } from "./db/appDb.js"
import type { AppLogger } from "./logger/index.js"
import { logger as sharedLogger } from "./logger/index.js"
import { Notifier } from "./services/notifier/notifier.js"
import { SettingsStore } from "./services/settings-store.js"
import { listProjectGroups } from "./services/task-list.js"
import { TaskReader } from "./services/task-reader.js"
import { createApp, type AppBundle, type CreateAppDeps } from "./index.js"

/** buildAppBundle の依存。テストは外部依存（toast 発火）を差し替える。 */
export interface WiringDeps {
  /** 検証済みアプリ構成（PORT/各種パス）。 */
  config: AppConfig
  /** 既存の app.db 接続を渡す場合（テストで一時 DB を使う）。未指定なら initAppDb。 */
  db?: Database
  /** 通知の発火（既定は no-op。テストで記録のみのスタブ）。 */
  fireToast?: (count: number) => void
  /** ロガー（既定 共有 logger）。 */
  logger?: AppLogger
}

/** buildAppBundle の戻り値（後始末用に生成物の参照を返す）。 */
export interface WiredBundle extends AppBundle {
  /** メタ DB 接続（呼び出し側が close する）。 */
  db: Database
  /** ソース DB リーダ（呼び出し側が close する）。 */
  reader: TaskReader
  /** 通知集約器（アプリ寿命で 1 インスタンス）。 */
  notifier: Notifier
}

/**
 * 実サービスを生成し createApp に注入した AppBundle を組み立てる。
 *
 *   tasks:         { listTasks: () => listProjectGroups(reader) }
 *   hook:          { store, notifier }（sseHub は共有）
 *   notifications: { store }
 */
export function buildAppBundle(deps: WiringDeps): WiredBundle {
  const log = deps.logger ?? sharedLogger
  const { config } = deps

  // データアクセス層。
  const db = deps.db ?? initAppDb(config)
  const store = new SettingsStore(db)
  const reader = new TaskReader(config.SOURCE_DB_PATH)

  // 通知集約。ホスト側トースト（方式A: powershell.exe + BurntToast）は廃止したため、
  // 既定の fireToast は no-op。実通知はブラウザ（方式B: Web Notifications）が担う。
  // テストは deps.fireToast を注入して発火を検証できる（互換維持）。
  const notifier = new Notifier({
    isEnabled: () => store.getNotificationsEnabled(),
    fireToast: deps.fireToast ?? (() => {}),
    logger: log,
  })

  const appDeps: CreateAppDeps = {
    tasks: { listTasks: () => listProjectGroups(reader) },
    // sseHub は createApp 共有インスタンスを使う（hook 側は省略時に共有を受け取る）。
    hook: { store, notifier },
    notifications: { store },
  }

  const bundle = createApp(appDeps)
  return { ...bundle, db, reader, notifier }
}
