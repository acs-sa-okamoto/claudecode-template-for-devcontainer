import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import Database from "better-sqlite3"
import type DatabaseType from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initAppDb, openAppDb } from "./appDb.js"

// 実 better-sqlite3 + 一時ファイル DB で検証する（WAL はメモリ DB で使えないためファイル）。

let dir: string
let dbPath: string
let db: DatabaseType.Database

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tb-appdb-"))
  dbPath = join(dir, "app.db")
})

afterEach(() => {
  if (db && db.open) db.close()
  rmSync(dir, { recursive: true, force: true })
})

const tableNames = (d: DatabaseType.Database): string[] =>
  (
    d
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>
  ).map((r) => r.name)

const getSetting = (
  d: DatabaseType.Database,
  key: string,
): string | undefined =>
  (
    d.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
      { value: string } | undefined
  )?.value

describe("openAppDb", () => {
  it("TC-01: 初回初期化で settings テーブルだけを作成する", () => {
    // 【テスト目的】app.db が持つのは設定だけであること
    // 【テスト内容】新規 DB を初期化
    // 【期待される動作】テーブルは settings のみ
    db = openAppDb(dbPath)
    expect(tableNames(db)).toEqual(["settings"])
  })

  it("TC-02: 再初期化しても冪等（重複エラーなし）", () => {
    // 【テスト目的】冪等性（REQ-404）
    db = openAppDb(dbPath)
    db.close()
    expect(() => {
      db = openAppDb(dbPath)
    }).not.toThrow()
  })

  it("TC-03: settings.notifications_enabled の初期値が true", () => {
    // 【テスト目的】通知 ON 既定（REQ-101）
    db = openAppDb(dbPath)
    expect(getSetting(db, "notifications_enabled")).toBe("true")
  })

  it("TC-04: journal_mode が WAL", () => {
    // 【テスト目的】WAL 設定（NFR-402）
    db = openAppDb(dbPath)
    const mode = db.pragma("journal_mode", { simple: true })
    expect(String(mode).toLowerCase()).toBe("wal")
  })

  it("TC-06: 再初期化で既存データが保持される", () => {
    // 【テスト目的】冪等かつ既存データ保持
    // 【テスト内容】settings に別キーを入れて再初期化
    // 【期待される動作】挿入したキーが残る
    db = openAppDb(dbPath)
    db.prepare("INSERT INTO settings(key, value) VALUES(?, ?)").run(
      "theme",
      "dark",
    )
    db.close()
    db = openAppDb(dbPath)
    expect(getSetting(db, "theme")).toBe("dark")
  })

  it("TC-07: initAppDb は AppConfig.APP_DB_PATH を使って初期化する", () => {
    // 【テスト目的】起動フロー統合
    db = initAppDb({
      SOURCE_DB_PATH: "/tmp/source.db",
      PORT: 3939,
      APP_DB_PATH: dbPath,
    })
    expect(tableNames(db)).toContain("settings")
  })

  it("TC-08: 以前の版が作った app.db をそのまま開け、保存済みの通知設定を保つ", () => {
    // 【テスト目的】既存利用者の app.db（使わなくなった表・列を含む）で壊れないこと
    // 【テスト内容】以前の版と同じ形の表を作り、通知を OFF にした DB を openAppDb で開く
    // 【期待される動作】例外を投げず、OFF が保たれ、残っている表は消さずに残す
    const old = new Database(dbPath)
    old.exec(`
      CREATE TABLE task_meta (
        project TEXT NOT NULL, task_id INTEGER NOT NULL,
        sync_status TEXT NOT NULL DEFAULT 'not_synced',
        update_badge INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (project, task_id)
      );
      CREATE TABLE sync_job (job_id TEXT PRIMARY KEY, project TEXT NOT NULL, total INTEGER NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO settings(key, value) VALUES ('notifications_enabled', 'false');
      INSERT INTO task_meta(project, task_id, update_badge) VALUES ('p', 1, 1);
    `)
    old.close()

    expect(() => {
      db = openAppDb(dbPath)
    }).not.toThrow()
    expect(getSetting(db, "notifications_enabled")).toBe("false")
    expect(tableNames(db)).toEqual(
      expect.arrayContaining(["settings", "task_meta", "sync_job"]),
    )
  })
})
