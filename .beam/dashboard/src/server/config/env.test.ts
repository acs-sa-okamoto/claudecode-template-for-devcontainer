import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  DEFAULT_APP_DB_PATH,
  DEFAULT_PORT,
  DEFAULT_SOURCE_DB_PATH,
  loadConfig,
} from "./env.js"

// 環境変数を直接渡せる loadConfig(env) を対象にする（process.env を汚さない）。
// 検証ロジックを純粋関数として切り出すことでテストを安定させる。

describe("loadConfig", () => {
  // ---- 正常系 ----

  it("TC-01: 全変数を指定すると指定値を返す", () => {
    // 【テスト目的】指定した値で構成オブジェクトを返すこと
    // 【テスト内容】SOURCE_DB_PATH/PORT/APP_DB_PATH を明示指定して loadConfig を呼ぶ
    // 【期待される動作】指定どおりの値（PORT は number）が返る
    const config = loadConfig({
      SOURCE_DB_PATH: "/tmp/source.db",
      PORT: "4000",
      APP_DB_PATH: "data/custom.db",
    })
    expect(config).toEqual({
      SOURCE_DB_PATH: "/tmp/source.db",
      PORT: 4000,
      APP_DB_PATH: "data/custom.db",
    })
  })

  it("TC-02: 何も指定しなくても既定値で起動できる（ゼロ設定）", () => {
    // 【テスト目的】必須の環境変数が無いこと
    // 【テスト内容】空の env で loadConfig を呼ぶ
    // 【期待される動作】例外を投げず、すべて既定値になる
    const config = loadConfig({})
    expect(config.PORT).toBe(DEFAULT_PORT)
    expect(config.SOURCE_DB_PATH).toBe(DEFAULT_SOURCE_DB_PATH)
    expect(config.APP_DB_PATH).toBe(DEFAULT_APP_DB_PATH)
    expect(DEFAULT_PORT).toBe(3939)
    expect(DEFAULT_SOURCE_DB_PATH).toBe("data/tasks.db")
    expect(DEFAULT_APP_DB_PATH).toBe("data/app.db")
  })

  it("TC-03: 空文字は未指定として既定値を使う", () => {
    // 【テスト目的】空文字を未設定扱いにする
    const config = loadConfig({
      SOURCE_DB_PATH: " ",
      APP_DB_PATH: "",
      PORT: "",
    })
    expect(config.SOURCE_DB_PATH).toBe(DEFAULT_SOURCE_DB_PATH)
    expect(config.APP_DB_PATH).toBe(DEFAULT_APP_DB_PATH)
    expect(config.PORT).toBe(DEFAULT_PORT)
  })

  it("TC-04: PORT を文字列で指定すると number に変換する", () => {
    // 【テスト目的】PORT の型変換
    const config = loadConfig({ PORT: "5050" })
    expect(config.PORT).toBe(5050)
    expect(typeof config.PORT).toBe("number")
  })

  it("TC-05: 以前の版の変数（使わない変数）が残っていても無視して起動できる", () => {
    // 【テスト目的】古い .env を持つ利用者でも起動が壊れないこと
    // 【テスト内容】使わない変数を含む env で loadConfig を呼ぶ
    // 【期待される動作】例外を投げず、構成には使う 3 項目だけが入る
    const config = loadConfig({
      LEGACY_API_TOKEN: "dummy",
      LEGACY_PAGE_ID: "dummy",
      LEGACY_MODE: "full",
      SOURCE_DB_PATH: "/custom/tasks.db",
    })
    expect(Object.keys(config).sort()).toEqual([
      "APP_DB_PATH",
      "PORT",
      "SOURCE_DB_PATH",
    ])
    expect(config.SOURCE_DB_PATH).toBe("/custom/tasks.db")
  })

  // ---- 異常系 ----

  it("TC-08: PORT が非数値ならエラー", () => {
    // 【テスト目的】不正な PORT の早期検出
    expect(() => loadConfig({ PORT: "abc" })).toThrow(/PORT/)
  })

  it("TC-09: PORT が範囲外ならエラー（境界）", () => {
    // 【テスト目的】PORT の範囲検証（1-65535）
    // 【テスト内容】0 と 70000 は無効、1 と 65535 は有効
    expect(() => loadConfig({ PORT: "0" })).toThrow(/PORT/)
    expect(() => loadConfig({ PORT: "70000" })).toThrow(/PORT/)
    expect(loadConfig({ PORT: "1" }).PORT).toBe(1)
    expect(loadConfig({ PORT: "65535" }).PORT).toBe(65535)
  })

  it("TC-10: PORT 不正時のエラーに入力値が含まれない", () => {
    // 【テスト目的】入力値をメッセージへ反映しない（NFR-104）
    const raw = "not-a-port-value"
    try {
      loadConfig({ PORT: raw })
      throw new Error("loadConfig should have thrown")
    } catch (e) {
      expect((e as Error).message).not.toContain(raw)
    }
  })
})

// process.env 経由の薄いラッパも検証する（実際の利用経路）。
describe("loadConfigFromProcess", () => {
  const original = { ...process.env }
  beforeEach(() => {
    process.env = { ...original }
  })
  afterEach(() => {
    process.env = original
  })

  it("TC-11: process.env から読み込み PORT が number 型になる", async () => {
    // 【テスト目的】実利用経路（process.env）の動作
    const { loadConfigFromProcess } = await import("./env.js")
    process.env.SOURCE_DB_PATH = "/tmp/source.db"
    delete process.env.PORT
    const config = loadConfigFromProcess()
    expect(typeof config.PORT).toBe("number")
    expect(config.PORT).toBe(3939)
    expect(config.SOURCE_DB_PATH).toBe("/tmp/source.db")
  })
})
