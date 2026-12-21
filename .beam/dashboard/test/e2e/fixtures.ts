// E2E ハーネス + 通知スタブ（TASK-0026）。
//
// 実 Hono サーバ（127.0.0.1）+ 実 app.db（一時 SQLite）+ 実 TaskReader（一時ソース DB）
// + 実フロント（dist/web）を「テストプロセス内」で起動する。通知の発火（fireToast）だけを
// 記録付きスタブに差し替える（実プロセス非起動）。
//
// スタブ状態（呼び出し回数）をテストとサーバで共有するため、サーバは別プロセスにしない。
//
// セキュリティ: ダミー値のみ使用（機密なし）。サーバは 127.0.0.1 バインド（NFR-102）。

import { serve } from "@hono/node-server"
import type { ServerType } from "@hono/node-server"
import Database from "better-sqlite3"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AppConfig } from "../../src/server/config/env.js"
import { buildAppBundle, type WiredBundle } from "../../src/server/wiring.js"

/** ソース DB に投入する 1 タスク。 */
export interface SeedTask {
  taskId: number
  title: string
  content?: string
  status: "ready" | "in_progress" | "in_review" | "done"
  createdAt?: string
  updatedAt?: string
}

/** プロジェクト（=ソース DB のテーブル）ごとの初期タスク。 */
export type SeedData = Record<string, SeedTask[]>

/** 通知スタブの呼び出し記録。 */
export interface StubCalls {
  /** fireToast（通知の発火）の件数の履歴。 */
  toastCounts: number[]
  /** 実 powershell.exe spawn が呼ばれた回数（常に 0 であるべき）。 */
  realSpawn: number
}

/** 起動済みテストサーバのハンドル。 */
export interface TestServer {
  /** ベース URL（例: http://127.0.0.1:PORT）。 */
  baseUrl: string
  /** スタブ呼び出し記録（参照を共有。アサートに使う）。 */
  calls: StubCalls
  /** hook を 1 件投入する（POST /api/hook）。 */
  postHook(event: {
    type: "added" | "updated" | "deleted" | "status_changed"
    project: string
    taskId: number
  }): Promise<Response>
  /** ソース DB から 1 タスクを消す（削除されたタスクが一覧から消えることの確認用）。 */
  deleteSourceTask(project: string, taskId: number): void
  /** 後始末（サーバ停止・一時 DB 削除）。 */
  close(): Promise<void>
}

/** ソース DB（読取専用想定だがフィクスチャ作成時のみ書込）を生成しシードする。 */
function createSourceDb(path: string, seed: SeedData): void {
  const db = new Database(path)
  try {
    for (const [project, tasks] of Object.entries(seed)) {
      // テーブル名はテストフィクスチャ固定値（外部入力ではない）。識別子をクォートする。
      const table = `"${project.replace(/"/g, '""')}"`
      db.exec(
        `CREATE TABLE IF NOT EXISTS ${table} (
          task_id INTEGER PRIMARY KEY,
          title TEXT NOT NULL,
          content TEXT,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      )
      const insert = db.prepare(
        `INSERT INTO ${table} (task_id, title, content, status, created_at, updated_at)
         VALUES (@taskId, @title, @content, @status, @createdAt, @updatedAt)`,
      )
      for (const t of tasks) {
        insert.run({
          taskId: t.taskId,
          title: t.title,
          content: t.content ?? "",
          status: t.status,
          createdAt: t.createdAt ?? "2026-06-01T00:00:00Z",
          updatedAt: t.updatedAt ?? "2026-06-01T00:00:00Z",
        })
      }
    }
  } finally {
    db.close()
  }
}

/**
 * E2E 用テストサーバを起動する。
 * - 一時ディレクトリに source.db / app.db を作る（テスト終了で破棄）。
 * - 通知の発火（fireToast）をスタブ化（外部呼び出しゼロ）。
 */
export async function startTestServer(seed: SeedData): Promise<TestServer> {
  const dir = mkdtempSync(join(tmpdir(), "task-bridge-e2e-"))
  const sourceDbPath = join(dir, "source.db")
  const appDbPath = join(dir, "app.db")

  createSourceDb(sourceDbPath, seed)

  const calls: StubCalls = {
    toastCounts: [],
    realSpawn: 0,
  }

  const config: AppConfig = {
    SOURCE_DB_PATH: sourceDbPath,
    PORT: 0, // serve が空きポートを割り当てる。
    APP_DB_PATH: appDbPath,
  }

  const bundle: WiredBundle = buildAppBundle({
    config,
    // 実プロセス起動の代わりに件数を記録するだけ。
    fireToast: (count: number) => {
      calls.toastCounts.push(count)
    },
  })

  // 127.0.0.1 にバインドして起動し、割り当てポートを取得する（NFR-102）。
  const server: ServerType = await new Promise((resolve) => {
    const s = serve(
      { fetch: bundle.app.fetch, hostname: "127.0.0.1", port: 0 },
      () => resolve(s),
    )
  })
  const address = server.address()
  const port =
    typeof address === "object" && address ? address.port : config.PORT
  const baseUrl = `http://127.0.0.1:${port}`

  return {
    baseUrl,
    calls,
    async postHook(event) {
      return fetch(`${baseUrl}/api/hook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(event),
      })
    },
    deleteSourceTask(project, taskId) {
      // フィクスチャ作成時と同じく、テスト側だけがソース DB へ書き込む（アプリは読取専用）。
      const src = new Database(sourceDbPath)
      try {
        const table = `"${project.replace(/"/g, '""')}"`
        src.prepare(`DELETE FROM ${table} WHERE task_id = ?`).run(taskId)
      } finally {
        src.close()
      }
    },
    async close() {
      // SSE 接続が開いたままだと server.close() はドレインを待って解決しない。
      // 先に既存接続を強制切断してから close する（Node 18.2+ の closeAllConnections）。
      const httpServer = server as unknown as {
        closeAllConnections?: () => void
      }
      httpServer.closeAllConnections?.()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      bundle.reader.close()
      bundle.db.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
