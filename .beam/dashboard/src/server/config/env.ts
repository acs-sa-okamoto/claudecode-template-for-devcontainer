// 環境変数の読み込みとバリデーション（TASK-0002）
//
// 設計契約: docs/spec/task-bridge/design/interfaces.ts の EnvConfig。
// EnvConfig.PORT は .env 上の生表現として string だが、アプリ内で使う検証済み
// 構成は PORT を number として公開する（serve の port が number のため）。
// そのため公開型を AppConfig（PORT: number）として定義する。
//
// 必須の環境変数は無い（ゼロ設定で起動できる）。未指定の値は既定値を使う。
// .env に今は使わない変数（以前の版の設定など）が残っていても読まずに無視する。
//
// セキュリティ（P0 / NFR-101・NFR-104）:
// - 検証失敗時のメッセージには入力値を含めない（キー名と許容範囲のみ）。

/** PORT の既定値（127.0.0.1:3939、architecture.md で確定）。 */
export const DEFAULT_PORT = 3939

/** アプリメタ DB パスの既定値（architecture.md / interfaces.ts）。 */
export const DEFAULT_APP_DB_PATH = "data/app.db"

/** ソース DB パスの既定値（beam の tasks.db。未指定時に使用）。 */
export const DEFAULT_SOURCE_DB_PATH = "data/tasks.db"

/** 検証済みのアプリ構成。PORT は number で公開する。 */
export interface AppConfig {
  SOURCE_DB_PATH: string
  PORT: number
  APP_DB_PATH: string
}

const PORT_MIN = 1
const PORT_MAX = 65535

/**
 * 与えられた環境変数マップから AppConfig を構築・検証する。
 * 純粋関数（process.env に依存しない）でテスト容易性を高める。
 *
 * @throws Error PORT 不正時。メッセージに入力値は含めない。
 */
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  // PORT の解釈（未指定は既定、指定時は数値・範囲を検証）。
  const port = parsePort(env.PORT)

  return {
    SOURCE_DB_PATH: valueOrDefault(env.SOURCE_DB_PATH, DEFAULT_SOURCE_DB_PATH),
    PORT: port,
    APP_DB_PATH: valueOrDefault(env.APP_DB_PATH, DEFAULT_APP_DB_PATH),
  }
}

/** 未設定・空文字なら既定値を返す。 */
function valueOrDefault(raw: string | undefined, fallback: string): string {
  return raw && raw.trim() !== "" ? raw : fallback
}

/**
 * PORT 文字列を解釈する。未指定なら既定値、不正なら例外（メッセージは
 * キー名と入力範囲のみとする）。
 */
function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_PORT
  }
  const port = Number(raw)
  if (!Number.isInteger(port)) {
    throw new Error("環境変数 PORT は整数で指定してください")
  }
  if (port < PORT_MIN || port > PORT_MAX) {
    throw new Error(
      `環境変数 PORT は ${PORT_MIN}〜${PORT_MAX} の範囲で指定してください`,
    )
  }
  return port
}

/**
 * 実際の利用経路: process.env から読み込む薄いラッパ。
 * アプリ起動時（src/server/index.ts）に一度呼び出す。
 */
export function loadConfigFromProcess(): AppConfig {
  return loadConfig(process.env)
}
