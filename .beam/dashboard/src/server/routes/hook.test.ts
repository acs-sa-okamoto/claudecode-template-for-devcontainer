// TASK-0017: hook 受信ルート（hook.ts）の単体・統合テスト。
//
// POST /api/hook を検証する。store / sseHub / notifier は注入で受けるため、
// 実時間に依存しない。統合（TC-E2E-01）は実 app.db の SettingsStore +
// 実 SseHub（フェイク SseClient）+ 実 Notifier（フェイクタイマー）で、
// SSE 配信と通知の集約投入を確認する。

import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import type { HookEventType, TasksChangedEvent } from "../../shared/index.js"
import { openAppDb } from "../db/appDb.js"
import { Notifier } from "../services/notifier/notifier.js"
import { SettingsStore } from "../services/settings-store.js"
import { SseHub, type SseClient } from "../sse.js"
import { createHookRouter, type HookRouterDeps } from "./hook.js"

/** hook ルータをマウントした最小アプリ。 */
function makeApp(deps: HookRouterDeps): Hono {
  const app = new Hono()
  app.route("/api/hook", createHookRouter(deps))
  return app
}

/** store / sseHub / notifier のフェイクをまとめて作る。 */
function fakes(opts: { enabled?: boolean } = {}) {
  const onEvent = vi.fn()
  const broadcast = vi.fn(async () => {})
  const deps: HookRouterDeps = {
    store: {
      getNotificationsEnabled: () => opts.enabled ?? true,
    },
    sseHub: { broadcast },
    notifier: { onEvent },
  }
  return { deps, onEvent, broadcast }
}

function post(app: Hono, body: unknown) {
  return app.request("/api/hook", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("hook 受信ルート（hook.ts）", () => {
  it("TC-01: 正常イベントで SSE push", async () => {
    // 【テスト目的】tasks_changed を push すること（REQ-010）。
    // 【テスト内容】通知 ON で正常イベントを POST。
    // 【期待される動作】200・broadcast が該当 1 件で呼ばれる。
    const { deps, broadcast } = fakes()
    const app = makeApp(deps)
    const res = await post(app, { type: "updated", project: "projA", taskId: "12" })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(broadcast).toHaveBeenCalledTimes(1)
    const event = broadcast.mock.calls[0][0] as TasksChangedEvent
    expect(event.type).toBe("tasks_changed")
    expect(event.changedTaskIds).toEqual([{ project: "projA", taskId: "12" }])
  })

  it("TC-02: 通知 ON で集約投入（notifier.onEvent 呼出）", async () => {
    // 【テスト目的】通知 ON のとき onEvent を呼ぶこと（REQ-101）。
    const { deps, onEvent } = fakes({ enabled: true })
    const app = makeApp(deps)
    await post(app, { type: "updated", project: "projA", taskId: "1" })
    expect(onEvent).toHaveBeenCalledTimes(1)
  })

  it("TC-03: 数値の taskId は文字列に正規化して配信する", async () => {
    // 【テスト目的】整数 ID も受理し、内部表現を文字列にそろえること。
    const { deps, broadcast } = fakes()
    const app = makeApp(deps)
    const res = await post(app, { type: "added", project: "projA", taskId: 7 })
    expect(res.status).toBe(200)
    const event = broadcast.mock.calls[0][0] as TasksChangedEvent
    expect(event.changedTaskIds).toEqual([{ project: "projA", taskId: "7" }])
  })

  it("TC-05: 全 type（added/deleted/status_changed）を受理", async () => {
    // 【テスト目的】列挙の全 type を受理すること。
    const types: HookEventType[] = ["added", "deleted", "status_changed"]
    for (const type of types) {
      const { deps, broadcast } = fakes()
      const app = makeApp(deps)
      const res = await post(app, { type, project: "projA", taskId: "1" })
      expect(res.status).toBe(200)
      expect((await res.json()).success).toBe(true)
      expect(broadcast).toHaveBeenCalledTimes(1)
    }
  })

  it("TC-E01: taskId 空文字で VALIDATION_ERROR(400)・副作用なし", async () => {
    // 【テスト目的】空文字 taskId を拒否し副作用を起こさないこと（REQ-007）。
    // taskId は非空文字列（または数値）のみ受理する仕様（hook.ts validate）。
    const { deps, broadcast, onEvent } = fakes()
    const app = makeApp(deps)
    const res = await post(app, { type: "updated", project: "projA", taskId: "" })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR")
    expect(broadcast).not.toHaveBeenCalled()
    expect(onEvent).not.toHaveBeenCalled()
  })

  it("TC-E02: type 不正で VALIDATION_ERROR(400)・副作用なし", async () => {
    // 【テスト目的】列挙外 type を拒否すること。
    const { deps, broadcast, onEvent } = fakes()
    const app = makeApp(deps)
    const res = await post(app, { type: "bogus", project: "projA", taskId: "1" })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR")
    expect(broadcast).not.toHaveBeenCalled()
    expect(onEvent).not.toHaveBeenCalled()
  })

  it("TC-E03: project 欠落で VALIDATION_ERROR(400)", async () => {
    // 【テスト目的】project 非文字列/欠落を拒否すること。
    const { deps } = fakes()
    const app = makeApp(deps)
    const res = await post(app, { type: "updated", taskId: "1" })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR")
  })

  it("TC-E04: taskId が文字列・数値以外で VALIDATION_ERROR(400)", async () => {
    // 【テスト目的】文字列でも数値でもない taskId を拒否すること（hook.ts validate）。
    const { deps } = fakes()
    const app = makeApp(deps)
    const res = await post(app, { type: "updated", project: "projA", taskId: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR")
  })

  it("TC-E05: JSON パース失敗で VALIDATION_ERROR(400)・副作用なし", async () => {
    // 【テスト目的】不正ボディを拒否すること。
    const { deps, broadcast } = fakes()
    const app = makeApp(deps)
    const res = await app.request("/api/hook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    })
    expect(res.status).toBe(400)
    expect(broadcast).not.toHaveBeenCalled()
  })

  it("TC-B01: taskId=\"0\" は有効", async () => {
    // 【テスト目的】境界値 "0" を有効な taskId 文字列として扱うこと。
    const { deps, broadcast } = fakes()
    const app = makeApp(deps)
    const res = await post(app, { type: "updated", project: "projA", taskId: "0" })
    expect(res.status).toBe(200)
    const event = broadcast.mock.calls[0][0] as TasksChangedEvent
    expect(event.changedTaskIds).toEqual([{ project: "projA", taskId: "0" }])
  })

  it("TC-C01: 通知 OFF でも SSE push は継続・onEvent は呼ばれない", async () => {
    // 【テスト目的】OFF で通知集約はしないが一覧更新は継続すること（REQ-102）。
    const { deps, broadcast, onEvent } = fakes({ enabled: false })
    const app = makeApp(deps)
    const res = await post(app, { type: "updated", project: "projA", taskId: "1" })
    expect(res.status).toBe(200)
    expect(broadcast).toHaveBeenCalledTimes(1)
    expect(onEvent).not.toHaveBeenCalled()
  })
})

describe("統合: hook 受信 → SSE 配信と通知集約", () => {
  it("TC-E2E-01: 実 SettingsStore + 実 SseHub + 実 Notifier で配信と通知が起きる", async () => {
    // 【テスト目的】実部品の結線で、SSE 配信と 5 秒集約後の通知発火が起きること。
    // 【テスト内容】一時 app.db・フェイク SseClient・フェイクタイマーの Notifier で hook を 2 件 POST。
    // 【期待される動作】SseClient が tasks_changed を 2 回受信し、集約後に件数 2 で 1 回発火。
    const dir = mkdtempSync(join(tmpdir(), "tb-hook-"))
    const db = openAppDb(join(dir, "app.db"))
    try {
      const store = new SettingsStore(db)

      const hub = new SseHub()
      const received: { event?: string; data: string }[] = []
      const client: SseClient = {
        writeSSE: async (m) => {
          received.push(m)
        },
      }
      hub.add(client)

      // フェイクタイマー（集約ウィンドウ満了を手動で起こす）。
      const timers: Array<() => void> = []
      const fired: number[] = []
      const notifier = new Notifier({
        isEnabled: () => store.getNotificationsEnabled(),
        fireToast: (count) => fired.push(count),
        timer: {
          now: () => 0,
          setTimer: (cb) => timers.push(cb),
          clearTimer: () => {},
        },
        logger: { logNotification: () => {} } as never,
      })

      const app = makeApp({ store, sseHub: hub, notifier })

      expect((await post(app, { type: "updated", project: "projA", taskId: "5" })).status).toBe(200)
      expect((await post(app, { type: "added", project: "projA", taskId: "6" })).status).toBe(200)

      // SSE クライアントが tasks_changed を受信している。
      expect(received).toHaveLength(2)
      expect(received[0].event).toBe("tasks_changed")
      const payload = JSON.parse(received[0].data) as TasksChangedEvent
      expect(payload.changedTaskIds).toEqual([{ project: "projA", taskId: "5" }])

      // 集約ウィンドウ満了 → 件数 2 で 1 回だけ発火する。
      expect(fired).toEqual([])
      expect(timers).toHaveLength(1)
      timers[0]?.()
      expect(fired).toEqual([2])
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
