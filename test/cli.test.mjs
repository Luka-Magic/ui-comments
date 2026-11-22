// 受け入れテスト C1〜C5。境界: Claude 用のコマンド(list / reply)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { withServer, newThread } from "./helpers.mjs";
import { runCli } from "./cli-helper.mjs";

const snapshot = (dir) => readdirSync(path.join(dir, "threads")).sort().map((f) => readFileSync(path.join(dir, "threads", f), "utf8")).join("\n");

test("C1 Claude は返事待ちのスレッドを一覧できる", async () => {
  const s = await withServer();
  try {
    await newThread(s.call, "保存ボタンを右へ");
    await newThread(s.call, "返事済みのもの", [{ label: "div「一覧」", selector: "#list", text: "一覧" }]);
    const third = await newThread(s.call, "解決済みのもの", [{ label: "span「案」", selector: ".plan", text: "案" }]);
    runCli(s.dir, "reply", "2", "見ました");
    await s.call("POST", `/api/threads/${third.json.thread.id}/resolve`, { resolved: true });
    const r = runCli(s.dir, "list");
    assert.equal(r.code, 0);
    assert.match(r.out, /#1/);
    assert.match(r.out, /button「保存」/);
    assert.match(r.out, /#save/);
    assert.match(r.out, /保存ボタンを右へ/);
    assert.match(r.out, /ページ: \//);
    assert.doesNotMatch(r.out, /#2/);
    assert.doesNotMatch(r.out, /#3/);
  } finally { await s.close(); }
});

test("C2 返事待ちが無ければそう言う", async () => {
  const s = await withServer();
  try {
    const r = runCli(s.dir, "list");
    assert.equal(r.code, 0);
    assert.match(r.out, /返事待ちのコメントはありません/);
  } finally { await s.close(); }
});

test("C3 Claude は返事を書ける", async () => {
  const s = await withServer();
  try {
    await newThread(s.call);
    assert.equal(runCli(s.dir, "reply", "1", "右へ移しました").code, 0);
    const last = (await s.call("GET", "/api/threads")).json.threads[0].messages.at(-1);
    assert.equal(last.from, "claude");
    assert.equal(last.text, "右へ移しました");
    assert.doesNotMatch(runCli(s.dir, "list").out, /#1/);
  } finally { await s.close(); }
});

test("C4 Claude は「直した」印とコミットを付けられる", async () => {
  const s = await withServer();
  try {
    await newThread(s.call);
    assert.equal(runCli(s.dir, "reply", "1", "直しました", "--fixed", "--commit", "a3f9c21").code, 0);
    const last = (await s.call("GET", "/api/threads")).json.threads[0].messages.at(-1);
    assert.equal(last.fixed, true);
    assert.equal(last.commit, "a3f9c21");
  } finally { await s.close(); }
});

test("C5 無いスレッド・空の本文には返事できない", async () => {
  const s = await withServer();
  try {
    await newThread(s.call);
    const before = snapshot(s.dir);
    const a = runCli(s.dir, "reply", "9", "x");
    const b = runCli(s.dir, "reply", "1", "");
    assert.equal(a.code, 1);
    assert.match(a.err, /#9 のスレッドはありません/);
    assert.equal(b.code, 1);
    assert.match(b.err, /本文が空です/);
    assert.equal(snapshot(s.dir), before);
  } finally { await s.close(); }
});
