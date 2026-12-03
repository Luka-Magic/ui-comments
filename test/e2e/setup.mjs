// ブラウザテスト用: 一時フォルダで専用サーバーを起動し、試験ページを別の番号で配る
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../../src/server.mjs";
import { runCli } from "../cli-helper.mjs";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

/** @param {{ dispatch?: string[] }} [opts] */
export async function setup(opts = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "uic-e2e-"));
  const dir = path.join(root, ".ui-comments");
  let api = await startServer({ dir, port: 0, dispatch: opts.dispatch });
  const apiPort = api.port;
  const site = createServer((req, res) => {
    const name = new URL(req.url ?? "/", "http://x").pathname.replace(/^\//, "") || "index.html";
    if (!/^[a-z]+\.html$/.test(name)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(readFileSync(path.join(FIX, name), "utf8").replaceAll("{{API}}", `http://127.0.0.1:${apiPort}`));
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${site.address().port}`;
  return {
    url, dir,
    cli: (...args) => runCli(dir, ...args),
    async stopApi() { await api.close(); },
    async startApi() { api = await startServer({ dir, port: apiPort, dispatch: opts.dispatch }); },
    /** スレッドのファイルを直接置く(時刻などを固定したいとき) */
    seed(thread) {
      mkdirSync(path.join(dir, "threads"), { recursive: true });
      writeFileSync(path.join(dir, "threads", `${thread.id}.json`), JSON.stringify(thread));
    },
    async close() { await api.close().catch(() => {}); await new Promise((r) => site.close(r)); rmSync(root, { recursive: true, force: true }); },
  };
}

export const SAVE = { label: "button「保存」", selector: "#save", text: "保存" };

export function thread(number, messages, extra = {}) {
  return { id: `t-${String(number).padStart(4, "0")}`, number, page: "/", resolved: false, target: [SAVE], messages, ...extra };
}
export const me = (id, at, text) => ({ id, from: "me", at, text });
export const claude = (id, at, text, extra = {}) => ({ id, from: "claude", at, text, ...extra });
