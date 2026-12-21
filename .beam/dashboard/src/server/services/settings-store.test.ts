import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { openAppDb } from "../db/appDb.js"
import { SettingsStore } from "./settings-store.js"

// 実 app.db（一時ファイル）に対して読み書きを検証する（モックしない）。

let dir: string
let dbPath: string
let db: Database.Database

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tb-settings-"))
  dbPath = join(dir, "app.db")
  db = openAppDb(dbPath)
})

afterEach(() => {
  if (db.open) db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe("SettingsStore", () => {
  it("TC-01: 通知は既定で ON", () => {
    // 【テスト目的】初期データにより既定 ON（REQ-101）
    expect(new SettingsStore(db).getNotificationsEnabled()).toBe(true)
  })

  it("TC-02: OFF / ON の切替を永続化する", () => {
    // 【テスト目的】settings 永続化（REQ-101/102）
    // 【テスト内容】OFF を保存して接続を開き直し、次に ON を保存
    // 【期待される動作】開き直しても保存値が読める
    new SettingsStore(db).setNotificationsEnabled(false)
    db.close()
    db = openAppDb(dbPath)
    const store = new SettingsStore(db)
    expect(store.getNotificationsEnabled()).toBe(false)
    store.setNotificationsEnabled(true)
    expect(store.getNotificationsEnabled()).toBe(true)
  })

  it("TC-B01: 行が無い場合も既定の ON を返す", () => {
    // 【テスト目的】settings 行が欠けていても安全に既定値で動くこと
    db.prepare("DELETE FROM settings").run()
    expect(new SettingsStore(db).getNotificationsEnabled()).toBe(true)
  })
})
