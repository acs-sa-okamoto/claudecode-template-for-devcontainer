// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import type { TaskView } from "../../shared/index.js"
import { findRow, markRowUpdated, renderRow, ROW_UPDATED_CLASS } from "./row.js"

function makeTask(over: Partial<TaskView> = {}): TaskView {
  return {
    taskId: "1",
    project: "task-bridge",
    title: "タイトル",
    content: "本文",
    status: "ready",
    createdAt: "2026-06-01T00:00:00Z",
    updatedAt: "2026-06-01T00:00:00Z",
    ...over,
  }
}

describe("renderRow", () => {
  it("status のバッジを 1 つだけ表示する", () => {
    const row = renderRow(makeTask({ status: "in_progress" }))
    expect(row.querySelectorAll(".badge").length).toBe(1)
    expect(row.querySelector('[data-testid="status-badge"]')?.textContent).toBe(
      "進行中",
    )
  })

  it("6 列を指定順で表示する（task_id..status）", () => {
    // 【テスト目的】REQ-002 の項目を指定順で列表示する（列挙を項目単位で検証）
    const task = makeTask({
      taskId: "TASK-0007",
      title: "タイトル",
      content: "本文",
      status: "in_progress",
      createdAt: "2026-06-01 10:00:00",
      updatedAt: "2026-06-02 11:00:00",
    })
    const cells = renderRow(task).querySelectorAll("td")
    expect(cells.length).toBe(6)
    expect(cells[0]?.textContent).toBe("TASK-0007") // task_id
    expect(cells[1]?.textContent).toBe("タイトル") // title
    expect(cells[2]?.textContent).toBe("本文") // content
    expect(cells[3]?.textContent).toBe("2026-06-01 10:00:00") // created_at
    expect(cells[4]?.textContent).toBe("2026-06-02 11:00:00") // updated_at
    expect(
      cells[5]?.querySelector('[data-testid="status-badge"]')?.textContent,
    ).toBe("進行中") // status
  })

  it("描画直後はハイライトしない（ハイライトは SSE の更新時だけ）", () => {
    const row = renderRow(makeTask())
    expect(row.classList.contains(ROW_UPDATED_CLASS)).toBe(false)
    expect(row.dataset.project).toBe("task-bridge")
    expect(row.dataset.taskId).toBe("1")
  })

  it("TC-S01: title/content を textContent で描画し HTML として解釈しない（XSS 防止）", () => {
    const row = renderRow(
      makeTask({
        title: "<img src=x onerror=alert(1)>",
        content: "<script>alert(1)</script>",
      }),
    )
    expect(row.querySelector("img")).toBeNull()
    expect(row.querySelector("script")).toBeNull()
    expect(row.querySelector('[data-testid="row-title"]')?.textContent).toBe(
      "<img src=x onerror=alert(1)>",
    )
  })
})

describe("findRow / markRowUpdated", () => {
  it("project/taskId で行を特定しハイライトを付与する", () => {
    const container = document.createElement("div")
    container.appendChild(renderRow(makeTask({ taskId: "5", project: "p1" })))
    container.appendChild(renderRow(makeTask({ taskId: "6", project: "p1" })))
    expect(findRow(container, "p1", "5")).not.toBeNull()
    markRowUpdated(container, "p1", "6")
    expect(
      findRow(container, "p1", "6")?.classList.contains(ROW_UPDATED_CLASS),
    ).toBe(true)
    expect(
      findRow(container, "p1", "5")?.classList.contains(ROW_UPDATED_CLASS),
    ).toBe(false)
  })

  it("TC-S02: 引用符を含む taskId でも例外にならず、該当なしで終わる", () => {
    const container = document.createElement("div")
    container.appendChild(renderRow(makeTask({ taskId: "5", project: "p1" })))
    expect(() => markRowUpdated(container, "p1", '5"] , .x[a="')).not.toThrow()
    expect(findRow(container, "p1", '5"]')).toBeNull()
  })
})
