// アプリメタ DB（data/app.db）の接続・初期化（TASK-0004）
//
// better-sqlite3（同期 API）で data/app.db を開き、スキーマを冪等に適用する。
// app.db が持つのはアプリ設定（settings: 通知 ON/OFF）だけ。
//
// 既存の app.db について: 以前の版が作った他のテーブルが残っていても、読まずに無視する
// （削除のマイグレーションは行わない）。settings は以前の版と同じ定義のため、
// CREATE TABLE IF NOT EXISTS は既存の表をそのまま使い、保存済みの設定も保たれる。
//
// 注意: ソース DB は読取専用（別系統）。本モジュールは読み書き対象の app.db のみを扱う。
// セキュリティ: DDL と固定の初期データだけで動的な値の連結はない（インジェクション余地なし、P0）。

import { mkdirSync } from "node:fs"
import { dirname } from "node:path"
import Database from "better-sqlite3"
import type { AppConfig } from "../config/env.js"

/**
 * app.db のスキーマ（冪等）。
 * settings: アプリ設定（キーバリュー）（REQ-101/102）。通知は既定 ON（REQ-101）。
 */
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
);
INSERT OR IGNORE INTO settings(key, value) VALUES ('notifications_enabled', 'true');
`

/**
 * 指定パスのアプリメタ DB を開き、PRAGMA 設定とスキーマ適用を行って返す。
 * 冪等（CREATE TABLE IF NOT EXISTS / INSERT OR IGNORE）。再実行しても安全。
 *
 * @param dbPath data/app.db 等のファイルパス
 */
export function openAppDb(dbPath: string): Database.Database {
  // 親ディレクトリを用意する（data/ 等）。
  mkdirSync(dirname(dbPath), { recursive: true })

  const db = new Database(dbPath)
  // 読み書き並行性（NFR-402）。接続単位の設定なので毎回行う。
  db.pragma("journal_mode = WAL")

  // スキーマ（DDL + 初期データ）を冪等適用。
  db.exec(SCHEMA_SQL)

  return db
}

/**
 * 起動フロー用ラッパ: 検証済み AppConfig（TASK-0002）の APP_DB_PATH で初期化する。
 */
export function initAppDb(config: AppConfig): Database.Database {
  return openAppDb(config.APP_DB_PATH)
}
