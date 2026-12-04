// 受け入れテスト U1〜U6・D1〜D6・C6・S1〜S2(docs/test-cases/ui-comments-dispatch.md)
// 境界: スレッドの決まり / 専用サーバーの HTTP 窓口 / Claude 用コマンド / 送る先のスクリプト
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { withServer, newThread } from "./helpers.mjs";
import { runCli } from "./cli-helper.mjs";
import * as T from "../src/threads.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fixtures", "fake-dispatch.mjs");
const CLI = path.join(HERE, "..", "src", "cli.mjs");
const SCRIPT = path.join(HERE, "..", "scripts", "dispatch-claude.sh");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readLog = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
async function waitFor(fn, ms = 5000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error("待っても条件を満たしませんでした");
    await sleep(30);
  }
}
const statusOf = async (s, id) => (await s.call("GET", "/api/threads")).json.threads.find((t) => t.id === id);

/** 送る先を偽のコマンドにしたサーバー */
async function withDispatch({ wait = 0, code = 0 } = {}) {
  const log = path.join(mkdtempSync(path.join(tmpdir(), "uic-log-")), "dispatch.jsonl");
  const s = await withServer({ dispatch: [process.execPath, FAKE, log, String(wait), String(code)] });
  return { ...s, log, async close() { await s.close(); rmSync(path.dirname(log), { recursive: true, force: true }); } };
}

// ---------- U: スレッドの状態 ----------
const base = () => T.createThread({ id: "t-0001", number: 1, page: "/", target: [{ label: "button「保存」", selector: "#save", text: "保存" }], text: "右へ" });
const later = (t, from, text, ms) => ({ ...t, messages: [...t.messages, { ...T.message(from, text), at: new Date(Date.parse(t.messages.at(-1).at) + ms).toISOString() }] });

test("U1 書いただけのスレッドは Open", () => {
  assert.equal(T.statusOf(base()), "open");
});

test("U2 送ったら Running。元のスレッドは変わらない", () => {
  const t = base();
  const sent = T.markDispatched(t, new Date(Date.parse(t.messages[0].at) + 1000).toISOString());
  assert.equal(T.statusOf(sent), "running");
  assert.equal(T.statusOf(t), "open");
  assert.equal(t.dispatchedAt, undefined);
});

test("U3 Claude が返事をしたら Replied", () => {
  const t = base();
  const sent = T.markDispatched(t, new Date(Date.parse(t.messages[0].at) + 1000).toISOString());
  assert.equal(T.statusOf(later(sent, "claude", "直しました", 2000)), "replied");
});

test("U4 送った後に書き足したら Open に戻る", () => {
  const t = base();
  const sent = T.markDispatched(t, new Date(Date.parse(t.messages[0].at) + 1000).toISOString());
  assert.equal(T.statusOf(later(sent, "me", "あと色も", 2000)), "open");
});

test("U5 解決は何より優先", () => {
  const t = base();
  const sent = T.markDispatched(t, new Date(Date.parse(t.messages[0].at) + 1000).toISOString());
  assert.equal(T.statusOf(T.setResolved(sent, true)), "resolved");
});

test("U6 送れなかったら Open に戻り、失敗の印が付く", () => {
  const t = base();
  const at = new Date(Date.parse(t.messages[0].at) + 1000).toISOString();
  const sent = T.markDispatched(t, at);
  const failed = T.markDispatchFailed(sent, at);
  assert.equal(T.statusOf(failed), "open");
  assert.ok(failed.dispatchError);
  assert.equal(sent.dispatchError, undefined);
  const again = T.markDispatched(failed, new Date(Date.parse(at) + 1000).toISOString());
  assert.equal(again.dispatchError, undefined);
  assert.equal(T.statusOf(again), "running");
  // 失敗を知らせる前に送り直していたら、新しい方を消さない
  assert.equal(T.markDispatchFailed(again, at), again);
});

// ---------- D: 専用サーバー ----------
test("D1 設定が無ければ送れない", async () => {
  const s = await withServer();
  try {
    const { json } = await newThread(s.call);
    const list = await s.call("GET", "/api/threads");
    assert.equal(list.json.dispatch, false);
    const r = await s.call("POST", "/api/threads/dispatch", { ids: [json.thread.id] });
    assert.equal(r.status, 409);
    assert.equal((await statusOf(s, json.thread.id)).status, "open");
  } finally { await s.close(); }
});

test("D2 送ると Running になり、設定のコマンドが番号だけを受け取る", async () => {
  const s = await withDispatch();
  try {
    const a = (await newThread(s.call, "秘密の本文 $(touch /tmp/x)")).json.thread;
    const b = (await newThread(s.call, "二つ目")).json.thread;
    assert.equal((await s.call("GET", "/api/threads")).json.dispatch, true);
    const r = await s.call("POST", "/api/threads/dispatch", { ids: [a.id, b.id] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.dispatched, [1, 2]);
    assert.equal((await statusOf(s, a.id)).status, "running");
    assert.equal((await statusOf(s, b.id)).status, "running");
    const [run] = await waitFor(() => { const l = readLog(s.log); return l.length ? l : null; });
    assert.deepEqual(run.args, [s.log, "0", "0"]);
    assert.deepEqual(run.env, { UI_COMMENTS_DIR: s.dir, UI_COMMENTS_NUMBERS: "1,2" });
    assert.ok(!JSON.stringify(run).includes("秘密"));
    await sleep(200);
    assert.equal(readLog(s.log).length, 1);
  } finally { await s.close(); }
});

test("D3 Open でないものは送らない", async () => {
  const s = await withDispatch();
  try {
    const a = (await newThread(s.call)).json.thread;
    const b = (await newThread(s.call)).json.thread;
    assert.equal(runCli(s.dir, "reply", "1", "直しました").code, 0);
    await s.call("POST", `/api/threads/${b.id}/resolve`, { resolved: true });
    const r = await s.call("POST", "/api/threads/dispatch", { ids: [a.id, b.id] });
    assert.equal(r.status, 409);
    await sleep(200);
    assert.equal(readLog(s.log).length, 0);
  } finally { await s.close(); }
});

test("D4 続けて押されてもコマンドを重ねて起動しない", async () => {
  const s = await withDispatch({ wait: 300 });
  try {
    const a = (await newThread(s.call)).json.thread;
    const b = (await newThread(s.call)).json.thread;
    const [r1, r2] = await Promise.all([
      s.call("POST", "/api/threads/dispatch", { ids: [a.id] }),
      s.call("POST", "/api/threads/dispatch", { ids: [b.id] }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    const runs = await waitFor(() => { const l = readLog(s.log); return l.length >= 2 ? l : null; });
    assert.equal(runs.length, 2);
    assert.ok(runs[1].start >= runs[0].end, "2 回目は 1 回目が終わってから");
    assert.deepEqual(runs.map((x) => x.env.UI_COMMENTS_NUMBERS), ["1", "2"]);
    await sleep(500);
    assert.equal(readLog(s.log).length, 2);
  } finally { await s.close(); }
});

test("D5 形の正しくない要求は断る", async () => {
  const s = await withDispatch();
  try {
    await newThread(s.call);
    for (const body of [{}, { ids: "t-0001" }, { ids: ["../x"] }, { ids: [] }]) {
      const r = await s.call("POST", "/api/threads/dispatch", body);
      assert.equal(r.status, 400, JSON.stringify(body));
    }
  } finally { await s.close(); }
});

test("D6 コマンドが失敗したら Open に戻る", async () => {
  const s = await withDispatch({ code: 1 });
  try {
    const a = (await newThread(s.call)).json.thread;
    const r = await s.call("POST", "/api/threads/dispatch", { ids: [a.id] });
    assert.equal(r.status, 200);
    const t = await waitFor(async () => { const x = await statusOf(s, a.id); return x.status === "open" ? x : null; });
    assert.ok(t.dispatchError);
  } finally { await s.close(); }
});

// ---------- C: Claude 用のコマンド ----------
test("C6 送られたスレッドは list で分かる", () => {
  const root = mkdtempSync(path.join(tmpdir(), "uic-"));
  try {
    const dir = path.join(root, ".ui-comments");
    mkdirSync(path.join(dir, "threads"), { recursive: true });
    const target = [{ label: "button「保存」", selector: "#save", text: "保存" }];
    const msg = (id, at) => ({ id, from: "me", at, text: "右へ" });
    writeFileSync(path.join(dir, "threads", "t-0001.json"), JSON.stringify({ id: "t-0001", number: 1, page: "/", resolved: false, target, messages: [msg("m1", "2026-12-01T14:30:00.000Z")], dispatchedAt: "2026-12-01T14:40:00.000Z" }));
    writeFileSync(path.join(dir, "threads", "t-0002.json"), JSON.stringify({ id: "t-0002", number: 2, page: "/", resolved: false, target, messages: [msg("m2", "2026-12-01T14:30:00.000Z")] }));
    const r = spawnSync(process.execPath, [CLI, "list", "--dir", dir], { encoding: "utf8", env: { ...process.env, TZ: "Asia/Tokyo" } });
    assert.equal(r.status, 0);
    const [first, second] = r.stdout.split("\n\n");
    assert.match(first, /^#1 .*送信済み 12\/01 23:40/);
    assert.doesNotMatch(second, /送信済み/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------- S: 送る先のスクリプト ----------
function fakeClaude() {
  const root = mkdtempSync(path.join(tmpdir(), "uic-claude-"));
  const bin = path.join(root, "claude");
  const out = path.join(root, "out.json");
  writeFileSync(bin, `#!/usr/bin/env node\nconst fs=require("fs");fs.writeFileSync(${JSON.stringify(out)},JSON.stringify({args:process.argv.slice(2),stdin:fs.readFileSync(0,"utf8")}));\n`);
  chmodSync(bin, 0o755);
  return { root, bin, out };
}

test("S1 claude -p を道具 2 つに絞って 1 回起動する", () => {
  const f = fakeClaude();
  try {
    const r = spawnSync("bash", [SCRIPT, "my-session"], { encoding: "utf8", env: { ...process.env, UI_COMMENTS_CLAUDE: f.bin, UI_COMMENTS_DIR: "/work/.ui-comments", UI_COMMENTS_NUMBERS: "6,7" } });
    assert.equal(r.status, 0, r.stderr);
    const { args, stdin } = JSON.parse(readFileSync(f.out, "utf8"));
    assert.ok(args.includes("-p"));
    const after = (flag) => args[args.indexOf(flag) + 1];
    assert.equal(after("--tools"), "ListAgents,SendMessage");
    assert.equal(after("--allowedTools"), "ListAgents,SendMessage");
    assert.ok(args.includes("--strict-mcp-config"));
    assert.ok(args.includes("--model=sonnet"));
    for (const flag of ["--no-session-persistence", "--disable-slash-commands"]) assert.ok(args.includes(flag), flag);
    assert.equal(after("--setting-sources"), "");
    assert.equal(after("--permission-mode"), "auto");
    for (const word of ["my-session", "#6,#7", "/work/.ui-comments", "ui-comments スキル"]) assert.ok(stdin.includes(word), word);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("S2 足りないものがあれば起動しない", () => {
  const f = fakeClaude();
  try {
    const env = { ...process.env, UI_COMMENTS_CLAUDE: f.bin, UI_COMMENTS_DIR: "/work/.ui-comments" };
    const cases = [
      [[], { ...env, UI_COMMENTS_NUMBERS: "6" }],
      [["my-session"], { ...env, UI_COMMENTS_NUMBERS: "6;rm" }],
      [["my-session"], { ...env, UI_COMMENTS_NUMBERS: "" }],
    ];
    for (const [args, e] of cases) {
      const r = spawnSync("bash", [SCRIPT, ...args], { encoding: "utf8", env: e });
      assert.ok(r.status >= 2, `${args} ${e.UI_COMMENTS_NUMBERS}: ${r.status}`);
      assert.equal(existsSync(f.out), false);
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// ---------- レビューの指摘(2026-12-02) ----------
test("D7 時間切れでは孫のプロセスまで止め、次の送信が詰まらない", async () => {
  // bash が子の sleep を待つ形。sleep が出力のパイプを持ち続ける
  const s = await withServer({ dispatch: ["bash", "-c", "sleep 30; true"], dispatchTimeoutMs: 300, dispatchKillGraceMs: 300 });
  try {
    const a = (await newThread(s.call)).json.thread;
    const b = (await newThread(s.call)).json.thread;
    const started = Date.now();
    assert.equal((await s.call("POST", "/api/threads/dispatch", { ids: [a.id] })).status, 200);
    assert.equal((await s.call("POST", "/api/threads/dispatch", { ids: [b.id] })).status, 200);
    // 1 回目も 2 回目も時間切れで Open に戻る(詰まれば戻らない)
    await waitFor(async () => (await statusOf(s, b.id)).status === "open", 8000);
    assert.equal((await statusOf(s, a.id)).status, "open");
    assert.ok(Date.now() - started < 5000, "SIGTERM でグループごと止まる");
  } finally { await s.close(); }
});

test("D8 起動し直すと、送ったまま残った Running は Open に戻る", async () => {
  const s = await withDispatch();
  try {
    mkdirSync(path.join(s.dir, "threads"), { recursive: true });
    const target = [{ label: "button「保存」", selector: "#save", text: "保存" }];
    writeFileSync(path.join(s.dir, "threads", "t-0001.json"), JSON.stringify({ id: "t-0001", number: 1, page: "/", resolved: false, target, messages: [{ id: "m1", from: "me", at: "2026-12-01T14:30:00.000Z", text: "右へ" }], dispatchedAt: "2026-12-01T14:40:00.000Z" }));
    const { startServer } = await import("../src/server.mjs");
    const again = await startServer({ dir: s.dir, port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${again.port}/api/threads`);
      assert.equal((await res.json()).threads[0].status, "open");
    } finally { await again.close(); }
  } finally { await s.close(); }
});
