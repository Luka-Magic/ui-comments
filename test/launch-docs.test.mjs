// 受け入れテスト R1〜R5(docs/test-cases/5-launch-from-skill.md)。
// 境界: SKILL.md「プロジェクトに入れる」節と README.md「使い方」節の本文、およびその起動の例を実行したときの専用サーバー
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import net from "node:net";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = readFileSync(path.join(ROOT, "SKILL.md"), "utf8");
const README = readFileSync(path.join(ROOT, "README.md"), "utf8");
const DOC_PORT = "4319";
const DOC_SESSION = "my-session";

/** コードブロックの外の見出しを、行番号・階層・本文で返す */
function headings(md) {
  const out = [];
  let fence = false;
  md.split("\n").forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    else if (!fence) {
      const m = /^(#{1,6})\s+(.*)$/.exec(line);
      if (m) out.push({ i, level: m[1].length, text: m[2] });
    }
  });
  return out;
}

/** 見出しに name を含む節の本文(次の同じ階層以上の見出しの手前まで) */
function section(md, name) {
  const lines = md.split("\n");
  const hs = headings(md);
  const at = hs.findIndex((h) => h.text.includes(name));
  assert.ok(at >= 0, `節「${name}」が無い`);
  const next = hs.slice(at + 1).find((h) => h.level <= hs[at].level);
  return lines.slice(hs[at].i + 1, next ? next.i : lines.length).join("\n");
}

/** 節のコードブロックを { lang, body } で返す */
function codeBlocks(text) {
  const out = [];
  const re = /^\s*```(\w*)\s*\n([\s\S]*?)^\s*```\s*$/gm;
  for (let m; (m = re.exec(text));) out.push({ lang: m[1], body: m[2].replace(/^ {0,3}/gm, "") });
  return out;
}

/** 行末 `\` の継続行をつないだ 1 コマンドずつ */
function commands(body) {
  return body.replace(/\\\n\s*/g, " ").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

const shellBlocks = (text) => codeBlocks(text).filter((b) => b.lang === "bash" || b.lang === "sh");
const shellCommands = (text) => shellBlocks(text).flatMap((b) => commands(b.body));
const serverCommands = (text) => shellCommands(text).filter((c) => c.includes("server.mjs"));

const SKILL_SETUP = section(SKILL, "プロジェクトに入れる");
const README_USAGE = section(README, "使い方");

// ---- R1 ----
test("R1-1 導入手順が場所の求め方を示す", () => {
  assert.ok(SKILL_SETUP.includes("readlink -f ~/.claude/skills/ui-comments"));
});

test("R1-2 起動の例が求めた場所の道具を使う", () => {
  const lines = SKILL_SETUP.split("\n").filter((l) => l.includes("server.mjs"));
  assert.ok(lines.length > 0, "server.mjs を含む行が無い");
  const bad = lines.filter((l) => {
    const all = [...l.matchAll(/src\/server\.mjs/g)];
    return all.length === 0 || all.some((m) => !/(\$UIC|\$\{UIC\})\/$/.test(l.slice(0, m.index)));
  });
  assert.deepEqual(bad, []);
});

test("R1-3 写しのパスを使わない", () => {
  assert.ok(!SKILL_SETUP.includes("packages/"));
});

test("R1-4 禁止や写しの話を書かない", () => {
  assert.ok(!SKILL_SETUP.includes("写"));
});

// ---- R2 ----
test("R2-1 起動の例に送信の送り先が入っている", () => {
  const cmds = serverCommands(SKILL_SETUP);
  assert.ok(cmds.length > 0, "シェルの起動の例が無い");
  for (const c of cmds) {
    assert.ok(c.includes("--dispatch"), c);
    assert.ok(c.includes("$UIC/scripts/dispatch-claude.sh"), c);
  }
});

test("R2-2 送信の任意の別節が無い", () => {
  const bad = SKILL.split("\n").filter((l) => l.startsWith("#") && l.includes("送信") && l.includes("任意"));
  assert.deepEqual(bad, []);
});

test("R2-3 送り先に渡るものが導入手順に書かれている", () => {
  assert.ok(SKILL_SETUP.includes("UI_COMMENTS_DIR"));
  assert.ok(SKILL_SETUP.includes("UI_COMMENTS_NUMBERS"));
});

test("R2-4 送信を必須とは書かない", () => {
  assert.ok(!SKILL_SETUP.includes("必須"));
});

// ---- R3 ----
test("R3-1 シェルの例がある", () => {
  const ok = shellBlocks(SKILL_SETUP).some((b) => b.body.includes("server.mjs") && b.body.includes("--dispatch"));
  assert.ok(ok);
});

/** 節の json ブロックから、条件を満たす scripts の値を返す(断片なら { } で包んで読む) */
function packageScript(text) {
  for (const b of codeBlocks(text).filter((x) => x.lang === "json")) {
    let obj;
    try { obj = JSON.parse(b.body); } catch { obj = JSON.parse(`{${b.body}}`); }
    const scripts = obj.scripts ?? obj;
    for (const [name, value] of Object.entries(scripts)) {
      if (typeof value === "string" && ["readlink -f ~/.claude/skills/ui-comments", "server.mjs", "--dispatch"].every((s) => value.includes(s))) return { name, value };
    }
  }
  return null;
}

test("R3-2 package.json の例がある", () => {
  assert.ok(packageScript(SKILL_SETUP));
});

// ---- R4 ----
test("R4-1 場所の求め方が同じ", () => {
  assert.ok(README_USAGE.includes("readlink -f ~/.claude/skills/ui-comments"));
});

test("R4-2 起動の例が求めた場所と送信を使う", () => {
  const cmds = serverCommands(README_USAGE);
  assert.ok(cmds.some((c) => c.includes("$UIC/src/server.mjs") && c.includes("--dispatch")));
  const bad = cmds.filter((c) => !/(\$UIC|\$\{UIC\})\/src\/server\.mjs/.test(c));
  assert.deepEqual(bad, []);
});

test("R4-3 写しのパスを使わない", () => {
  assert.ok(!README_USAGE.includes("packages/"));
});

// ---- R5 ----
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/** 一時の HOME(スキルのリンク付き)と、別のプロジェクトのフォルダ */
function makeEnv() {
  const base = mkdtempSync(path.join(tmpdir(), "uic-launch-"));
  const home = path.join(base, "home");
  const project = path.join(base, "project");
  mkdirSync(path.join(home, ".claude", "skills"), { recursive: true });
  mkdirSync(project);
  const link = path.join(home, ".claude", "skills", "ui-comments");
  symlinkSync(ROOT, link);
  return { base, home, project, link, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

/** 文書の例のうち、ポートとセッション名だけを置き換える */
const substitute = (s, port) => s.replaceAll(DOC_PORT, String(port)).replaceAll(DOC_SESSION, "test-session");

/** シェルの例(UIC を求める行と起動の行)を 1 本のスクリプトにする */
function shellScript(text, port) {
  const cmds = shellCommands(text);
  const uic = cmds.find((c) => c.startsWith("UIC="));
  const server = cmds.find((c) => c.includes("server.mjs"));
  assert.ok(uic && server, "UIC を求める行か起動の行が無い");
  return `${uic}\nexec ${substitute(server, port)}`;
}

async function getThreads(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/threads`);
    return { status: r.status, json: await r.json() };
  } catch { return null; }
}

/** コマンドを起動し、/api/threads が応えるまで待つ。終わったらプロセスのグループごと止める */
async function launch(cmd, args, { cwd, home }, port) {
  const child = spawn(cmd, args, { cwd, env: { ...process.env, HOME: home }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => { log += d; });
  child.stderr.on("data", (d) => { log += d; });
  let exited = false;
  child.on("exit", () => { exited = true; });
  const stop = () => { try { process.kill(-child.pid, "SIGTERM"); } catch { /* もう居ない */ } };
  try {
    for (let i = 0; i < 100 && !exited; i++) {
      const r = await getThreads(port);
      if (r) return { res: r, log, stop };
      await new Promise((ok) => setTimeout(ok, 100));
    }
    stop();
    return { res: null, log, stop };
  } catch (e) { stop(); throw e; }
}

test("R5-1・R5-2・R5-5 SKILL.md のシェルの例で専用サーバーが起動し、送信が有効で、保存先はプロジェクトのフォルダ", async () => {
  const env = makeEnv();
  const before = existsSync(path.join(ROOT, ".ui-comments"));
  const port = await freePort();
  const { res, log, stop } = await launch("bash", ["-c", shellScript(SKILL_SETUP, port)], { cwd: env.project, home: env.home }, port);
  try {
    assert.ok(res, `起動しなかった: ${log}`);
    assert.equal(res.status, 200);
    assert.equal(res.json.dispatch, true);
    assert.deepEqual(res.json.threads, []);
    // 保存先は最初の書き込みで作られる。1 件書いてから場所を見る
    const w = await fetch(`http://127.0.0.1:${port}/api/threads`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ page: "/", target: [{ label: "button「保存」", selector: "#save", text: "保存" }], text: "保存先の確認" }),
    });
    assert.equal(w.status, 201);
    assert.ok(existsSync(path.join(env.project, ".ui-comments")), "プロジェクトに .ui-comments が無い");
    assert.equal(existsSync(path.join(ROOT, ".ui-comments")), before, "本リポジトリに .ui-comments ができた");
  } finally { stop(); env.cleanup(); }
});

test("R5-3 package.json の例でも同じく動く", async () => {
  const env = makeEnv();
  const port = await freePort();
  const script = packageScript(SKILL_SETUP);
  assert.ok(script, "package.json の例が無い");
  writeFileSync(path.join(env.project, "package.json"), JSON.stringify({ name: "t", private: true, scripts: { [script.name]: substitute(script.value, port) } }));
  const { res, log, stop } = await launch("npm", ["run", "-s", script.name], { cwd: env.project, home: env.home }, port);
  try {
    assert.ok(res, `起動しなかった: ${log}`);
    assert.equal(res.status, 200);
    assert.equal(res.json.dispatch, true);
  } finally { stop(); env.cleanup(); }
});

test("R5-4 README の例も動く", async () => {
  const env = makeEnv();
  const port = await freePort();
  const { res, log, stop } = await launch("bash", ["-c", shellScript(README_USAGE, port)], { cwd: env.project, home: env.home }, port);
  try {
    assert.ok(res, `起動しなかった: ${log}`);
    assert.equal(res.status, 200);
    assert.equal(res.json.dispatch, true);
  } finally { stop(); env.cleanup(); }
});
