#!/usr/bin/env node
// ui-comments の専用サーバー。道具のスクリプトを配り、コメントを読み書きする。
// アプリには依存しない。プロジェクトごとに起動する(例: node src/server.mjs --dir .ui-comments --port 4319)。
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFileStore, threadId } from "./store.mjs";
import * as T from "./threads.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 64 * 1024;
const LOCAL = ["127.0.0.1", "localhost"];

const hostnameOf = (value) => {
  try {
    return new URL(value.includes("://") ? value : `http://${value}`).hostname.toLowerCase();
  } catch {
    return null;
  }
};

/** 受け付ける名前。localhost と、設定で足した名前(Tailscale など)だけ */
export function allowedHosts(extra = []) {
  return new Set([...LOCAL, ...extra.map((h) => h.trim().toLowerCase()).filter(Boolean)]);
}

function send(res, status, body, headers = {}) {
  const isText = typeof body === "string";
  res.writeHead(status, { "content-type": isText ? "text/plain; charset=utf-8" : "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(isText ? body : JSON.stringify(body));
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new T.RuleError("送る内容が大きすぎます", 413);
    chunks.push(c);
  }
  let body;
  try {
    body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
  } catch {
    throw new T.RuleError("JSON の形が正しくありません", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new T.RuleError("JSON のオブジェクトを送ってください", 400);
  return body;
}

/** 外へ出すスレッド(元に戻す用の控えは出さない) */
const view = ({ lastDeleted, ...t }) => (lastDeleted ? { ...t, undo: lastDeleted.message.id } : t);

function routes(store) {
  // 同じスレッドへの書き込みが重ならないよう、書き込みは 1 本ずつ通す
  let chain = Promise.resolve();
  const serial = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };
    const update = (id, fn) =>
    serial(() =>
      store.updateThread(id, (t) => {
        if (!t) throw new T.RuleError("スレッドが見つかりません", 404);
        return fn(t);
      }),
    );

  return [
    ["GET", /^\/api\/threads$/, async () => [200, { threads: (await store.listThreads()).map(view) }]],
    ["POST", /^\/api\/threads$/, async (_m, body) =>
      serial(async () => {
        // 同じ下書き(clientId)が重ねて届いたら、前に作ったものを返す
        let existing = null;
        const saved = await store.createThread(async (number, threads) => {
          existing = body.clientId ? threads.find((t) => t.clientId === body.clientId) ?? null : null;
          if (existing) return existing;
          return T.createThread({ id: threadId(number), number, page: body.page, target: body.target, text: body.text, clientId: body.clientId });
        });
        return [existing ? 200 : 201, { thread: view(saved) }];
      })],
    ["POST", /^\/api\/threads\/([^/]+)\/messages$/, async (m, body) => [201, { thread: view(await update(m[1], (t) => T.addMessage(t, "me", body.text))) }]],
    ["PATCH", /^\/api\/threads\/([^/]+)\/messages\/([^/]+)$/, async (m, body) => [200, { thread: view(await update(m[1], (t) => T.editMessage(t, m[2], body.text))) }]],
    ["DELETE", /^\/api\/threads\/([^/]+)\/messages\/([^/]+)$/, async (m) => [200, { thread: view(await update(m[1], (t) => T.deleteMessage(t, m[2]))) }]],
    ["POST", /^\/api\/threads\/([^/]+)\/messages\/([^/]+)\/restore$/, async (m) => [200, { thread: view(await update(m[1], (t) => T.restoreMessage(t, m[2]))) }]],
    ["POST", /^\/api\/threads\/([^/]+)\/resolve$/, async (m, body) => [200, { thread: view(await update(m[1], (t) => T.setResolved(t, body.resolved))) }]],
    ["POST", /^\/api\/threads\/([^/]+)\/seen$/, async (m) => [200, { thread: view(await update(m[1], T.markSeen)) }]],
  ];
}

/**
 * @param {{ dir: string, port?: number, hosts?: string[], store?: ReturnType<typeof createFileStore> }} opts
 */
export async function startServer({ dir, port = 4319, hosts = [], store = createFileStore(dir) }) {
  const allowed = allowedHosts(hosts);
  const table = routes(store);
  const overlayFile = path.join(HERE, "overlay.js");

  const server = createServer(async (req, res) => {
    const host = hostnameOf(req.headers.host ?? "");
    const origin = req.headers.origin;
    const originHost = origin ? hostnameOf(origin) : null;
    if (!host || !allowed.has(host) || (origin && (!originHost || !allowed.has(originHost)))) {
      return send(res, 403, { error: "この名前からは受け付けません" });
    }
    const cors = origin ? { "access-control-allow-origin": origin, vary: "origin" } : {};
    if (req.method === "OPTIONS") {
      return send(res, 204, "", { ...cors, "access-control-allow-methods": "GET, POST, PATCH, DELETE", "access-control-allow-headers": "content-type", "access-control-max-age": "600" });
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    } catch {
      return send(res, 404, { error: "見つかりません" }, cors);
    }
    if (req.method === "GET" && pathname === "/overlay.js") {
      try {
        return send(res, 200, await readFile(overlayFile, "utf8"), { ...cors, "content-type": "text/javascript; charset=utf-8" });
      } catch (e) {
        process.stderr.write(`[ui-comments] overlay.js を読めません: ${e?.message ?? e}\n`);
        return send(res, 500, { error: "道具のスクリプトを読めません" }, cors);
      }
    }
    for (const [method, re, handler] of table) {
      const m = re.exec(pathname);
      if (!m || method !== req.method) continue;
      try {
        const body = method === "GET" || method === "DELETE" ? {} : await readJson(req);
        const [status, out] = await handler(m, body);
        return send(res, status, out, cors);
      } catch (e) {
        if (e instanceof T.RuleError) return send(res, e.status, { error: e.message }, cors);
        process.stderr.write(`[ui-comments] ${req.method} ${pathname}: ${e?.stack ?? e}\n`);
        return send(res, 500, { error: "サーバーで問題が起きました" }, cors);
      }
    }
    return send(res, 404, { error: "見つかりません" }, cors);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(arg("dir", ".ui-comments"));
  const port = Number(arg("port", process.env.UI_COMMENTS_PORT ?? 4319));
  const hosts = (arg("hosts", process.env.UI_COMMENTS_HOSTS ?? "") ?? "").split(",");
  const s = await startServer({ dir, port, hosts });
  process.stdout.write(`ui-comments: http://127.0.0.1:${s.port}/overlay.js (保存先: ${dir})\n`);
}
