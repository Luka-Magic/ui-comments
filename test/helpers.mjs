// テスト用: 一時フォルダで専用サーバーを起動し、HTTP で叩く
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import { startServer } from "../src/server.mjs";

// fetch は Host を書き換えられないので、node:http で送る
function request(port, method, url, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8"), headers: new Headers(Object.entries(res.headers).map(([k, v]) => [k, String(v)])) }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

export async function withServer(opts = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "uic-"));
  const dir = path.join(root, ".ui-comments");
  const server = await startServer({ dir, port: 0, hosts: opts.hosts ?? [], dispatch: opts.dispatch, dispatchTimeoutMs: opts.dispatchTimeoutMs, dispatchKillGraceMs: opts.dispatchKillGraceMs });
  const base = `http://127.0.0.1:${server.port}`;
  const call = async (method, url, body, headers = {}) => {
    const res = await request(server.port, method, url, body, headers);
    let json = null;
    try { json = JSON.parse(res.text); } catch { /* JS など */ }
    return { ...res, json };
  };
  return {
    root, dir, base, call, server,
    async close() { await server.close(); rmSync(root, { recursive: true, force: true }); },
  };
}

export const SAVE = { label: "button「保存」", selector: "#save", text: "保存" };

export async function newThread(call, text = "保存ボタンを右へ", target = [SAVE], page = "/") {
  return call("POST", "/api/threads", { page, target, text });
}
