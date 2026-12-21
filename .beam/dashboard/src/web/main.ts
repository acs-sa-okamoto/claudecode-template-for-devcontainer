// task-bridge フロントエンド エントリ。
//
// レイアウトを構築し、初期一覧をロード/描画する。SSE・通知・設定 UI をここで結線する。
// 一覧は読み取り専用（タスクを書き換える操作は持たない）。

import "./styles.css"
import { loadAndRenderTasks, renderLayout } from "./app.js"
import type { ApiError } from "./api/client.js"
import { showErrorScreen } from "./error/dbError.js"
import { createBrowserNotifier } from "./notify/notify.js"
import { createNotificationToggle } from "./settings/notification.js"
import { createThemeToggleButton, initTheme } from "./settings/theme.js"
import { startSseClient } from "./sse/client.js"

// テーマは DOM 構築前に適用してちらつきを抑える（NFR-203 / AC-17）。
initTheme()

const root = document.getElementById("app")
if (root) {
  const { controls, taskList } = renderLayout(root)

  // 通知トグル・テーマ切替を操作領域へ配置（TASK-0023）。
  const notifToggle = createNotificationToggle()
  controls.appendChild(notifToggle.element)
  controls.appendChild(createThemeToggleButton())
  void notifToggle.init()

  // 方式B: ブラウザ通知器。通知 ON（トグル現在値）かつ許可済みのとき、SSE の更新を
  // 集約してブラウザ通知を出す（ホスト常駐・powershell に非依存）。
  const browserNotifier = createBrowserNotifier({
    isEnabled: () => notifToggle.input.checked,
  })

  // DB エラー時はエラー画面を表示しアプリは継続（TASK-0024 / NFR-303）。
  const onError = (error: ApiError): void => {
    showErrorScreen(taskList, error)
  }

  const reload = async (): Promise<void> => {
    await loadAndRenderTasks(taskList, { onError })
  }

  // 初期一覧ロード。
  void reload()

  // SSE ライブ更新: tasks_changed 受信で再取得し変更行をハイライト（REQ-010 / AC-12）。
  // 併せて方式B のブラウザ通知へ生イベントを供給する。
  startSseClient({
    container: taskList,
    reload,
    onEvent: (changed) => browserNotifier.onChange(changed),
  })
}
