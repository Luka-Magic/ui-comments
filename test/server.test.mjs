// 受け入れテスト H1〜H20(docs/test-cases/ui-comments.md)。境界: 専用サーバーの HTTP 窓口
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { withServer, newThread, SAVE } from "./helpers.mjs";
import { startServer } from "../src/server.mjs";
import { runCli } from "./cli-helper.mjs";

const threadFiles = (dir) => (existsSync(path.join(dir, "threads")) ? readdirSync(path.join(dir, "threads")) : []);

test("H1 ユーザーはスレッドを作れる", async () => {
  const s = await withServer();
  try {
    const r = await newThread(s.call);
    assert.equal(r.status, 201);
    assert.equal(r.json.thread.number, 1);
    assert.equal(r.json.thread.messages.length, 1);
    assert.equal(r.json.thread.messages[0].from, "me");
    assert.equal(threadFiles(s.dir).length, 1);
  } finally { await s.close(); }
});

test("H2 ユーザーは書いたスレッドを一覧で読める", async () => {
  const s = await withServer();
  try {
    await newThread(s.call, "一つ目");
    await newThread(s.call, "二つ目", [{ label: "div「一覧」", selector: "#list", text: "一覧" }]);
    const r = await s.call("GET", "/api/threads");
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.threads.map((t) => t.number), [1, 2]);
    assert.equal(r.json.threads[0].target[0].label, "button「保存」");
    assert.equal(r.json.threads[1].messages[0].text, "二つ目");
  } finally { await s.close(); }
});

test("H3 ユーザーは続けて書ける", async () => {
  const s = await withServer();
  try {
    const { json } = await newThread(s.call);
    const id = json.thread.id;
    await s.call("POST", `/api/threads/${id}/messages`, { text: "あと色も" });
    const r = await s.call("POST", `/api/threads/${id}/messages`, { text: "やっぱり左" });
    assert.equal(r.status, 201);
    const msgs = r.json.thread.messages;
    assert.deepEqual(msgs.map((m) => m.text), ["保存ボタンを右へ", "あと色も", "やっぱり左"]);
    assert.ok(msgs.every((m) => m.from === "me"));
  } finally { await s.close(); }
});

test("H4 サーバーを起動し直しても書いたものは残る", async () => {
  const s = await withServer();
  try {
    await newThread(s.call);
    await s.server.close();
    const again = await startServer({ dir: s.dir, port: 0, hosts: [] });
    try {
      const res = await fetch(`http://127.0.0.1:${again.port}/api/threads`);
      const json = await res.json();
      assert.equal(json.threads.length, 1);
      assert.equal(json.threads[0].messages[0].text, "保存ボタンを右へ");
    } finally { await again.close(); }
  } finally { await s.close().catch(() => {}); }
});

test("H5 フォルダが無くても最初の書き込みで作られる", async () => {
  const s = await withServer();
  try {
    assert.equal(existsSync(s.dir), false);
    const r = await newThread(s.call);
    assert.equal(r.status, 201);
    assert.equal(existsSync(path.join(s.dir, "threads")), true);
  } finally { await s.close(); }
});

test("H6 ユーザーは Claude の返事が来る前の自分の発言を編集できる", async () => {
  const s = await withServer();
  try {
    const { json } = await newThread(s.call);
    const t = json.thread;
    const r = await s.call("PATCH", `/api/threads/${t.id}/messages/${t.messages[0].id}`, { text: "保存ボタンを左へ" });
    assert.equal(r.status, 200);
    assert.equal(r.json.thread.messages[0].text, "保存ボタンを左へ");
    assert.equal(r.json.thread.messages[0].edited, true);
  } finally { await s.close(); }
});

test("H7 ユーザーは Claude の返事より前の発言を編集できない", async () => {
  const s = await withServer();
  try {
    const { json } = await newThread(s.call);
    const t = json.thread;
    assert.equal(runCli(s.dir, "reply", "1", "右へ移しました").code, 0);
    const r = await s.call("PATCH", `/api/threads/${t.id}/messages/${t.messages[0].id}`, { text: "書き換え" });
    assert.equal(r.status, 409);
    const after = await s.call("GET", "/api/threads");
    assert.equal(after.json.threads[0].messages[0].text, "保存ボタンを右へ");
  } finally { await s.close(); }
});

test("H8 ユーザーは Claude の返事より後の自分の発言を削除できる", async () => {
  const s = await withServer();
  try {
    const { json } = await newThread(s.call);
    runCli(s.dir, "reply", "1", "右へ移しました");
    const added = await s.call("POST", `/api/threads/${json.thread.id}/messages`, { text: "確認しました" });
    const mid = added.json.thread.messages.at(-1).id;
    const r = await s.call("DELETE", `/api/threads/${json.thread.id}/messages/${mid}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.thread.messages.length, 2);
  } finally { await s.close(); }
});

test("H9 ユーザーは Claude の発言を編集・削除できない", async () => {
  const s = await withServer();
  try {
    const { json } = await newThread(s.call);
    runCli(s.dir, "reply", "1", "右へ移しました");
    const list = await s.call("GET", "/api/threads");
    const claude = list.json.threads[0].messages[1];
    assert.equal(claude.from, "claude");
    const p = await s.call("PATCH", `/api/threads/${json.thread.id}/messages/${claude.id}`, { text: "x" });
    const d = await s.call("DELETE", `/api/threads/${json.thread.id}/messages/${claude.id}`);
    assert.equal(p.status, 409);
    assert.equal(d.status, 409);
    const after = await s.call("GET", "/api/threads");
    assert.equal(after.json.threads[0].messages[1].text, "右へ移しました");
  } finally { await s.close(); }
});

test("H10 ユーザーは解決にでき、取り消せる", async () => {
  const s = await withServer();
  try {
    const { json } = await newThread(s.call);
    const on = await s.call("POST", `/api/threads/${json.thread.id}/resolve`, { resolved: true });
    assert.equal(on.json.thread.resolved, true);
    assert.equal((await s.call("GET", "/api/threads")).json.threads[0].resolved, true);
    const off = await s.call("POST", `/api/threads/${json.thread.id}/resolve`, { resolved: false });
    assert.equal(off.json.thread.resolved, false);
    assert.equal((await s.call("GET", "/api/threads")).json.threads[0].resolved, false);
  } finally { await s.close(); }
});

test("H11 空の本文では書けない", async () => {
  const s = await withServer();
  try {
    assert.equal((await newThread(s.call, "")).status, 400);
    assert.equal((await newThread(s.call, "   ")).status, 400);
    assert.equal(threadFiles(s.dir).length, 0);
  } finally { await s.close(); }
});

test("H12 指した要素が無いとスレッドを作れない", async () => {
  const s = await withServer();
  try {
    assert.equal((await newThread(s.call, "本文", [])).status, 400);
    assert.equal(threadFiles(s.dir).length, 0);
  } finally { await s.close(); }
});

test("H13 本文は 4000 字まで書ける", async () => {
  const s = await withServer();
  try {
    assert.equal((await newThread(s.call, "あ".repeat(4000))).status, 201);
    assert.equal((await newThread(s.call, "あ".repeat(4001))).status, 400);
  } finally { await s.close(); }
});

test("H14 無いスレッドには書けない", async () => {
  const s = await withServer();
  try {
    const r = await s.call("POST", "/api/threads/t-9999/messages", { text: "x" });
    assert.equal(r.status, 404);
  } finally { await s.close(); }
});

test("H15 壊れたファイルがあっても他のスレッドは読める", async () => {
  const s = await withServer();
  try {
    await newThread(s.call, "一つ目");
    await newThread(s.call, "二つ目");
    writeFileSync(path.join(s.dir, "threads", "t-0099.json"), "{ 壊れている");
    const r = await s.call("GET", "/api/threads");
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.threads.map((t) => t.messages[0].text), ["一つ目", "二つ目"]);
  } finally { await s.close(); }
});

test("H16 知らない名前から来た要求は断る", async () => {
  const s = await withServer();
  try {
    const r = await s.call("GET", "/api/threads", undefined, { host: "evil.example" });
    assert.equal(r.status, 403);
  } finally { await s.close(); }
});

test("H17 自分の Tailscale の名前からは受け付ける", async () => {
  const s = await withServer({ hosts: ["box.example.ts.net"] });
  try {
    const r = await s.call("GET", "/api/threads", undefined, { host: "box.example.ts.net:4319" });
    assert.equal(r.status, 200);
  } finally { await s.close(); }
});

test("H18 ほかのサイトのページからの書き込みは断る", async () => {
  const s = await withServer();
  try {
    const r = await s.call("POST", "/api/threads", { page: "/", target: [SAVE], text: "x" }, { origin: "https://evil.example" });
    assert.equal(r.status, 403);
    assert.equal(threadFiles(s.dir).length, 0);
  } finally { await s.close(); }
});

test("H19 .ui-comments/ の外には書けない", async () => {
  const s = await withServer();
  try {
    mkdirSync(s.dir, { recursive: true });
    const r = await s.call("POST", "/api/threads/..%2F..%2Fx/messages", { text: "x" });
    assert.equal(r.status, 404);
    assert.equal(existsSync(path.join(s.root, "x")), false);
    assert.equal(existsSync(path.join(s.root, "x.json")), false);
    assert.equal(existsSync(path.join(path.dirname(s.root), "x.json")), false);
  } finally { await s.close(); }
});

test("H20 道具のスクリプトを配る", async () => {
  const s = await withServer();
  try {
    const r = await s.call("GET", "/overlay.js");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /text\/javascript/);
    assert.ok(r.text.length > 0);
  } finally { await s.close(); }
});
