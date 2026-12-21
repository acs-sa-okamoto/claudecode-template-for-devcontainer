// SettingsStore: アプリメタ DB（data/app.db）の settings（アプリ設定）を読み書きする。
//
// 設計契約: docs/spec/task-bridge/design/interfaces.ts（AppSettings）。
// 今の保存項目は通知 ON/OFF（notifications_enabled）だけ（REQ-101/102）。
//
// セキュリティ（P0）:
// - すべてのクエリを Prepared Statement（パラメータ化クエリ）で実装し、値はプレースホルダ
//   バインドする。テーブル名・列名は固定。
// - 本サービスはトークン等のシークレットを扱わない（ログ漏えいの余地なし）。
//
// 設計判断: DB 接続の生成は src/server/db/appDb.ts に一元化し、本クラスは開かれた接続
// （better-sqlite3 Database）を注入で受け取る（責務分離・テスト容易性）。

import type Database from "better-sqlite3"

/** settings テーブルの通知 ON/OFF キー。 */
const SETTING_NOTIFICATIONS_ENABLED = "notifications_enabled"

/** アプリ設定の読み書きを提供する。接続は appDb.openAppDb / initAppDb で生成して注入する。 */
export class SettingsStore {
  constructor(private readonly db: Database.Database) {}

  /** 通知 ON/OFF を取得する（既定 true）。 */
  getNotificationsEnabled(): boolean {
    const row = this.db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get(SETTING_NOTIFICATIONS_ENABLED) as { value: string } | undefined
    // 未設定時は既定仕様（ON）に従う。スキーマの初期データで 'true' が入る。
    return row?.value !== "false"
  }

  /** 通知 ON/OFF を保存する。 */
  setNotificationsEnabled(enabled: boolean): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(SETTING_NOTIFICATIONS_ENABLED, enabled ? "true" : "false")
  }
}
