// 受け入れテスト C1〜C5。境界: Claude 用のコマンド(list / reply)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { withServer, newThread } from "./helpers.mjs";
import { runCli } from "./cli-helper.mjs";

const firstId = (res) => res.json.thread.messages[0].id;
const snapshot = (dir) => readdirSync(path.join(dir, "threads")).sort().map((f) => readFileSync(path.join(dir, "threads", f), "utf8")).join("\n");

test("C1 Claude は返事待ちのスレッドを一覧できる", async () => {
  const s = await withServer();
  try {
    await newThread(s.call, "保存ボタンを右へ");
    const second = await newThread(s.call, "返事済みのもの", [{ label: "div「部屋」", selector: "#room", text: "部屋" }]);
    const third = await newThread(s.call, "解決済みのもの", [{ label: "span「案」", selector: ".plan", text: "案" }]);
    runCli(s.dir, "reply", "2", "--to", firstId(second), "見ました");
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
    const t = await newThread(s.call);
    assert.match(runCli(s.dir, "list").out, new RegExp(`\\[発言 ${firstId(t)}\\]`));
    assert.equal(runCli(s.dir, "reply", "1", "--to", firstId(t), "右へ移しました").code, 0);
    const last = (await s.call("GET", "/api/threads")).json.threads[0].messages.at(-1);
    assert.equal(last.from, "claude");
    assert.equal(last.text, "右へ移しました");
    assert.doesNotMatch(runCli(s.dir, "list").out, /#1/);
  } finally { await s.close(); }
});

test("C4 Claude は「直した」印とコミットを付けられる", async () => {
  const s = await withServer();
  try {
    const t = await newThread(s.call);
    assert.equal(runCli(s.dir, "reply", "1", "--to", firstId(t), "直しました", "--fixed", "--commit", "a3f9c21").code, 0);
    const last = (await s.call("GET", "/api/threads")).json.threads[0].messages.at(-1);
    assert.equal(last.fixed, true);
    assert.equal(last.commit, "a3f9c21");
  } finally { await s.close(); }
});

test("C5 無いスレッド・空の本文には返事できない", async () => {
  const s = await withServer();
  try {
    const t = await newThread(s.call);
    const before = snapshot(s.dir);
    const a = runCli(s.dir, "reply", "9", "--to", firstId(t), "x");
    const b = runCli(s.dir, "reply", "1", "--to", firstId(t), "");
    assert.equal(a.code, 1);
    assert.match(a.err, /#9 のスレッドはありません/);
    assert.equal(b.code, 1);
    assert.match(b.err, /本文が空です/);
    assert.equal(snapshot(s.dir), before);
  } finally { await s.close(); }
});

test("C6 返事は相手の発言を指して書く。別のスレッドの発言を指すと書かない", async () => {
  const s = await withServer();
  try {
    const one = await newThread(s.call, "保存ボタンを右へ");
    const two = await newThread(s.call, "色を変えて", [{ label: "div「部屋」", selector: "#room", text: "部屋" }]);
    const before = snapshot(s.dir);
    const none = runCli(s.dir, "reply", "1", "直しました", "--raw");
    const wrong = runCli(s.dir, "reply", "1", "--to", firstId(two), "色を変えました");
    assert.equal(none.code, 1);
    assert.match(none.err, /--to/);
    assert.equal(wrong.code, 1);
    assert.match(wrong.err, /#2 のもの/);
    assert.equal(snapshot(s.dir), before);
    assert.equal(runCli(s.dir, "reply", "1", "--to", firstId(one), "右へ移しました").code, 0);
    assert.equal(runCli(s.dir, "reply", "1", "--to", firstId(one), "訂正です").code, 0);  // 同じ発言に続けて返事を足せる
  } finally { await s.close(); }
});
