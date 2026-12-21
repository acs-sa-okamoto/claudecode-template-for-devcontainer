// task-list: ソース DB のタスクをプロジェクト単位にまとめて ProjectGroup[] を返す。
//
// 設計契約: requirements.md（REQ-002/003/005）/ interfaces.ts（TaskView / ProjectGroup）。
// ソース DB の内容をそのまま表示する（アプリ側に状態を持たない）。
// ソースから消えたタスクは、次の読取で一覧からも消える。
//
// セキュリティ: 本モジュールは SQL を直接書かず、TaskReader（パラメータ化・識別子検証済み）
// を経由するため新たなインジェクション面はない（P0）。

import type { ProjectGroup, SourceTask, TaskView } from "../../shared/index.js"

/** 一覧に必要な TaskReader の最小インターフェース（テスト容易性のため）。 */
export interface SourceTaskProvider {
  readAllTasks(): SourceTask[]
}

/** 昇順比較（task_id は "TASK-0001" 等のゼロ埋め文字列。辞書順で昇順になる REQ-003）。 */
function compareAsc<T extends string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * ソースタスクを読み、プロジェクト昇順・各グループ内 task_id 昇順の ProjectGroup[] を返す。
 * ソース DB の読取エラー（SourceDbConnectionError 等）はそのまま呼び出し側へ投げる。
 */
export function listProjectGroups(reader: SourceTaskProvider): ProjectGroup[] {
  const tasksByProject = new Map<string, TaskView[]>()
  for (const task of reader.readAllTasks()) {
    const list = tasksByProject.get(task.project)
    if (list) {
      list.push(task)
    } else {
      tasksByProject.set(task.project, [task])
    }
  }

  return [...tasksByProject.keys()].sort(compareAsc).map((project) => ({
    project,
    tasks: (tasksByProject.get(project) ?? []).sort((a, b) =>
      compareAsc(a.taskId, b.taskId),
    ),
  }))
}
