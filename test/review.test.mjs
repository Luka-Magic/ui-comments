// レビュー指摘の再発防止(承認済み 47 件とは別に足したもの)
import { test } from "node:test";
import assert from "node:assert/strict";
import { withServer, SAVE } from "./helpers.mjs";
import { runCli } from "./cli-helper.mjs";

test("同じ下書き(clientId)を 2 回送っても、スレッドは 1 つ", async () => {
  const s = await withServer();
  try {
    const body = { page: "/", target: [SAVE], text: "右へ", clientId: "c-abc" };
    const [a, b] = await Promise.all([s.call("POST", "/api/threads", body), s.call("POST", "/api/threads", body)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201]);
    assert.equal((await s.call("GET", "/api/threads")).json.threads.length, 1);
  } finally { await s.close(); }
});

test("ほかのサイトへの道(//)はページとして残さない", async () => {
  const s = await withServer();
  try {
    const r = await s.call("POST", "/api/threads", { page: "//evil.example/x", target: [SAVE], text: "x" });
    assert.equal(r.json.thread.page, "/");
  } finally { await s.close(); }
});

test("JSON の null を送ると 400", async () => {
  const s = await withServer();
  try {
    const r = await s.call("POST", "/api/threads", null);
    assert.equal(r.status, 400);
  } finally { await s.close(); }
});

test("サーバーの更新と Claude の返事が重なっても、どちらも消えない", async () => {
  const s = await withServer();
  try {
    const { json } = await s.call("POST", "/api/threads", { page: "/", target: [SAVE], text: "右へ" });
    const id = json.thread.id;
    const writes = [];
    for (let i = 0; i < 8; i++) {
      writes.push(s.call("POST", `/api/threads/${id}/resolve`, { resolved: i % 2 === 0 }));
      writes.push(new Promise((r) => setImmediate(() => r(runCli(s.dir, "reply", "1", `返事 ${i}`)))));
    }
    await Promise.all(writes);
    const t = (await s.call("GET", "/api/threads")).json.threads[0];
    assert.equal(t.messages.filter((m) => m.from === "claude").length, 8);
  } finally { await s.close(); }
});
