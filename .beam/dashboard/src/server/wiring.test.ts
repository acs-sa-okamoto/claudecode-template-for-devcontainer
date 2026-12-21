// 本番の結線（buildAppBundle）の統合テスト。
//
// 実 TaskReader（一時ソース DB）+ 実 app.db + 実 SseHub で、残す機能
// （一覧・hook → SSE・通知設定）がつながっていること、外した API が無いことを確かめる。

import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SseClient } from "./sse.js"
import { buildAppBundle, type WiredBundle } from "./wiring.js"

let dir: string
let sourcePath: string
let bundle: WiredBundle

/** ソース DB にプロジェクト（テーブル）とタスクを作る。 */
function seedSource(
  rows: Array<[project: string, taskId: string, title: string]>,
) {
  const db = new Database(sourcePath)
  for (const [project, taskId, title] of rows) {
    db.exec(
      `CREATE TABLE IF NOT EXISTS "${project}" (task_id TEXT PRIMARY KEY, title TEXT NOT NULL,
       content TEXT, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    )
    db.prepare(
      `INSERT OR REPLACE INTO "${project}" VALUES (?, ?, '', 'ready', '2026-06-01', '2026-06-01')`,
    ).run(taskId, title)
  }
  db.close()
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tb-wiring-"))
  sourcePath = join(dir, "tasks.db")
  bundle = buildAppBundle({
    config: {
      SOURCE_DB_PATH: sourcePath,
      PORT: 0,
      APP_DB_PATH: join(dir, "app.db"),
    },
    fireToast: () => {},
  })
})

afterEach(() => {
  bundle.reader.close()
  bundle.db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe("buildAppBundle", () => {
  it("TC-01: ソース DB 未作成なら空一覧、作成後は一覧に出る", async () => {
    // 【テスト目的】一覧がソース DB をそのまま表示すること（REQ-002/005）
    let body = await (await bundle.app.request("/api/tasks")).json()
    expect(body).toEqual({ success: true, data: { projects: [] } })

    seedSource([
      ["beta", "TASK-0001", "B1"],
      ["alpha", "TASK-0002", "A2"],
      ["alpha", "TASK-0001", "A1"],
    ])
    body = await (await bundle.app.request("/api/tasks")).json()
    expect(
      body.data.projects.map((p: { project: string }) => p.project),
    ).toEqual(["alpha", "beta"])
    expect(
      body.data.projects[0].tasks.map((t: { title: string }) => t.title),
    ).toEqual(["A1", "A2"])
    expect(Object.keys(body.data.projects[0]).sort()).toEqual([
      "project",
      "tasks",
    ])
  })

  it("TC-02: hook 受信で SSE を配信し、通知 ON なら集約へ投入する", async () => {
    // 【テスト目的】hook → SSE 再取得の合図・通知の流れが残っていること（REQ-010/101）
    const received: Array<{ event?: string; data: string }> = []
    const client: SseClient = {
      writeSSE: async (m) => {
        received.push(m)
      },
    }
    bundle.sseHub.add(client)
    const onEvent = vi
      .spyOn(bundle.notifier, "onEvent")
      .mockImplementation(() => {})

    const res = await bundle.app.request("/api/hook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "updated",
        project: "alpha",
        taskId: "TASK-0001",
      }),
    })
    expect(res.status).toBe(200)
    expect(received).toHaveLength(1)
    expect(received[0]?.event).toBe("tasks_changed")
    expect(onEvent).toHaveBeenCalledTimes(1)
  })

  it("TC-03: 通知を OFF にすると hook で集約へ投入しない（SSE は続く）", async () => {
    // 【テスト目的】通知設定が app.db に保存され hook に効くこと（REQ-102）
    const onEvent = vi
      .spyOn(bundle.notifier, "onEvent")
      .mockImplementation(() => {})
    const off = await bundle.app.request("/api/notifications", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    })
    expect((await off.json()).data.notificationsEnabled).toBe(false)

    const res = await bundle.app.request("/api/hook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "added", project: "alpha", taskId: "1" }),
    })
    expect(res.status).toBe(200)
    expect(onEvent).not.toHaveBeenCalled()
  })

  it("TC-04: 外した API（設定・登録・一括登録・ジョブ）は存在しない", async () => {
    // 【テスト目的】書き込み系・モード取得の API が残っていないこと
    const cases: Array<[method: string, path: string]> = [
      ["GET", "/api/config"],
      ["POST", "/api/tasks/alpha/TASK-0001/sync"],
      ["POST", "/api/tasks/alpha/TASK-0001/delete-sync"],
      ["POST", "/api/projects/alpha/sync"],
      ["GET", "/api/jobs/some-job"],
    ]
    for (const [method, path] of cases) {
      const res = await bundle.app.request(path, { method })
      expect(res.status, `${method} ${path}`).toBe(404)
    }
  })
})
