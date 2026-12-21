// タスク 1 行分の描画。
//
// status バッジ（TASK-0020）と、SSE で更新された行のハイライトを組み立てる。
//
// XSS 防止（P0）: title/content など外部・ソース DB 由来文字列は dom.el の text
// （textContent）で挿入する。innerHTML への生連結はしない。バッジラベルは固定マップ。

import type { TaskView } from "../../shared/index.js"
import { el } from "../dom.js"
import { renderStatusBadge } from "./badge.js"

/** ハイライトクラス（SSE で更新を受けた行）。 */
export const ROW_UPDATED_CLASS = "row--updated"

/**
 * タスク 1 件を表の行（<tr>）として生成する。
 * 列順（REQ-002）: task_id / title / content / created_at / updated_at / status。
 * - data-project / data-task-id を持ち、SSE のハイライトから特定できる。
 * - status はバッジで表示する。
 */
export function renderRow(task: TaskView): HTMLTableRowElement {
  return el("tr", {
    className: "task-row",
    dataset: { project: task.project, taskId: String(task.taskId) },
    attrs: { "data-testid": "task-row" },
    children: [
      el("td", {
        className: "col-task-id",
        text: String(task.taskId),
        attrs: { "data-testid": "row-task-id" },
      }),
      el("td", {
        className: "col-title",
        text: task.title,
        attrs: { "data-testid": "row-title" },
      }),
      el("td", {
        className: "col-content",
        text: task.content,
        attrs: { "data-testid": "row-content" },
      }),
      el("td", { className: "col-created", text: task.createdAt }),
      el("td", { className: "col-updated", text: task.updatedAt }),
      el("td", {
        className: "col-status",
        children: [renderStatusBadge(task.status)],
      }),
    ],
  })
}

/** コンテナ内から project/taskId に一致する行を探す（SSE ハイライト等で利用）。 */
export function findRow(
  container: ParentNode,
  project: string,
  taskId: string,
): HTMLElement | null {
  return container.querySelector<HTMLElement>(
    `.task-row[data-project="${cssEscape(project)}"][data-task-id="${cssEscape(taskId)}"]`,
  )
}

/** 指定行へハイライトクラスを付与する（存在すれば）。 */
export function markRowUpdated(
  container: ParentNode,
  project: string,
  taskId: string,
): void {
  findRow(container, project, taskId)?.classList.add(ROW_UPDATED_CLASS)
}

/**
 * CSS 属性セレクタに安全に埋め込むためのエスケープ。
 * project / taskId は SSE で届くサーバ生成の値だが、念のため引用符・バックスラッシュを
 * エスケープしてセレクタインジェクションを防ぐ。
 */
function cssEscape(value: string): string {
  return value.replace(/["\\]/g, "\\$&")
}
