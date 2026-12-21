// E2E: ソースで削除されたタスクは一覧から消える（TASK-0026 / TC-E2E-04）。
//
// 【テスト目的】ソース DB からタスクが消えたら、一覧からもそのまま消えることを確認する
//   （取り消し線などで残さない）。
// 【テスト内容】2 件を表示 → ソース DB から 1 件を消し、hook（deleted）を投入する。
// 【期待される動作】リロード操作なしで、消したタスクの行が一覧から無くなる。

import { expect, test } from "@playwright/test"
import { startTestServer, type TestServer } from "./fixtures.js"

let server: TestServer

test.afterEach(async () => {
  await server?.close()
})

test("TC-E2E-04: ソースで削除されたタスクは一覧から消える", async ({
  page,
}) => {
  server = await startTestServer({
    gamma: [
      { taskId: 1, title: "残すタスク", status: "ready" },
      { taskId: 2, title: "消すタスク", status: "ready" },
    ],
  })

  await page.goto(server.baseUrl)
  await expect(page.getByTestId("task-row")).toHaveCount(2)

  server.deleteSourceTask("gamma", 2)
  const res = await server.postHook({
    type: "deleted",
    project: "gamma",
    taskId: 2,
  })
  expect(res.status).toBe(200)

  // SSE で自動 reload され、消したタスクの行が無くなる。
  await expect(page.getByTestId("task-row")).toHaveCount(1)
  await expect(page.getByTestId("row-title")).toHaveText("残すタスク")
})
