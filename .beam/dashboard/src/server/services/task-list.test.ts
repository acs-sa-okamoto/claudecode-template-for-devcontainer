import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import Database from "better-sqlite3"
import { describe, expect, it } from "vitest"
import type { SourceTask } from "../../shared/index.js"
import { listProjectGroups, type SourceTaskProvider } from "./task-list.js"
import { TaskReader } from "./task-reader.js"

function task(
  project: string,
  taskId: string,
  title = `t${taskId}`,
): SourceTask {
  return {
    taskId,
    project,
    title,
    content: "",
    status: "ready",
    createdAt: "2026-06-01T00:00:00Z",
    updatedAt: "2026-06-01T00:00:00Z",
  }
}

/** 呼ぶたびに中身を差し替えられるフェイク Reader。 */
function fakeReader(initial: SourceTask[]) {
  let current = initial
  const reader: SourceTaskProvider = { readAllTasks: () => current }
  return { reader, set: (next: SourceTask[]) => (current = next) }
}

describe("listProjectGroups", () => {
  it("TC-01: ソースのタスクをそのまま一覧にする", () => {
    // 【テスト目的】ソース DB の値がそのまま表示用に返ること（REQ-002）
    const { reader } = fakeReader([task("projA", "1", "タイトル")])
    const groups = listProjectGroups(reader)
    expect(groups).toEqual([
      { project: "projA", tasks: [task("projA", "1", "タイトル")] },
    ])
  })

  it("TC-02: プロジェクト昇順・各グループ内 task_id 昇順に並べる", () => {
    // 【テスト目的】並び順（REQ-003/005）
    const { reader } = fakeReader([
      task("projB", "TASK-0002"),
      task("projA", "TASK-0003"),
      task("projB", "TASK-0001"),
      task("projA", "TASK-0001"),
    ])
    const groups = listProjectGroups(reader)
    expect(groups.map((g) => g.project)).toEqual(["projA", "projB"])
    expect(groups[0]?.tasks.map((t) => t.taskId)).toEqual([
      "TASK-0001",
      "TASK-0003",
    ])
    expect(groups[1]?.tasks.map((t) => t.taskId)).toEqual([
      "TASK-0001",
      "TASK-0002",
    ])
  })

  it("TC-03: ソースから消えたタスクは次の読取で一覧から消える", () => {
    // 【テスト目的】削除されたタスクを保持しないこと
    const { reader, set } = fakeReader([task("projA", "1"), task("projA", "2")])
    expect(listProjectGroups(reader)[0]?.tasks).toHaveLength(2)
    set([task("projA", "1")])
    expect(listProjectGroups(reader)[0]?.tasks.map((t) => t.taskId)).toEqual([
      "1",
    ])
    set([])
    expect(listProjectGroups(reader)).toEqual([])
  })

  it("TC-B01: ソース 0 件で空配列", () => {
    expect(listProjectGroups(fakeReader([]).reader)).toEqual([])
  })

  it("TC-E01: 読取エラーは呼び出し側へそのまま投げる", () => {
    // 【テスト目的】API 層が DB_CONNECTION_FAILED に丸められるよう例外を握りつぶさない
    const reader: SourceTaskProvider = {
      readAllTasks: () => {
        throw new Error("boom")
      },
    }
    expect(() => listProjectGroups(reader)).toThrow("boom")
  })

  it("TC-INT-01: 実ソース DB（TaskReader）から一覧を作る（統合）", () => {
    // 【テスト目的】実 TaskReader と結線して動くこと
    const dir = mkdtempSync(join(tmpdir(), "tb-tasklist-"))
    const path = join(dir, "source.db")
    try {
      const src = new Database(path)
      for (const table of ["beta", "alpha"]) {
        src.exec(
          `CREATE TABLE "${table}" (task_id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT,
           status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
        )
      }
      const insert = (table: string, id: string) =>
        src
          .prepare(
            `INSERT INTO "${table}" VALUES (?, ?, NULL, 'ready', '2026-06-01', '2026-06-01')`,
          )
          .run(id, `title-${id}`)
      insert("beta", "TASK-0002")
      insert("alpha", "TASK-0002")
      insert("alpha", "TASK-0001")
      src.close()

      const reader = new TaskReader(path)
      const groups = listProjectGroups(reader)
      reader.close()

      expect(groups.map((g) => g.project)).toEqual(["alpha", "beta"])
      expect(groups[0]?.tasks.map((t) => t.taskId)).toEqual([
        "TASK-0001",
        "TASK-0002",
      ])
      expect(groups[0]?.tasks[0]?.content).toBe("")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
