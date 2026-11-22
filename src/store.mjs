// コメントの保存。ここだけがファイルを知っている(あとでデータベースなどに差し替えられるよう、
// 外へは listThreads / getThread / saveThread / nextNumber だけを見せる)。
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const ID = /^t-\d{4,}$/;
const LOCK_STALE_MS = 10_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 保存先全体のロック。サーバーと Claude 用コマンドは別のプロセスなので、ファイルで排他する
 * (読んでから書くまでの間に、もう一方の書き込みを上書きしないため)。
 */
async function withLock(dir, fn) {
  await mkdir(dir, { recursive: true });
  const lock = path.join(dir, ".lock");
  for (let i = 0; ; i++) {
    try {
      const h = await open(lock, "wx");
      await h.close();
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > LOCK_STALE_MS) await rm(lock, { force: true }); // 落ちたプロセスの残り
      else if (i > 400) throw new Error("保存先のロックを取れません");
      else await sleep(25);
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lock, { force: true });
  }
}

export const isThreadId = (id) => typeof id === "string" && ID.test(id);
export const threadId = (number) => `t-${String(number).padStart(4, "0")}`;

/** @param {string} dir 保存先(.ui-comments/) */
export function createFileStore(dir) {
  const threadsDir = path.join(dir, "threads");
  const fileOf = (id) => {
    if (!isThreadId(id)) return null;
    const file = path.join(threadsDir, `${id}.json`);
    // 念のため、組み立てた道が保存先の中にあることを確かめる
    return path.dirname(file) === threadsDir ? file : null;
  };

  async function readOne(file) {
    try {
      const thread = JSON.parse(await readFile(file, "utf8"));
      return isThreadId(thread?.id) && Array.isArray(thread.messages) ? thread : null;
    } catch {
      return null; // 壊れたファイルは飛ばす
    }
  }

  return {
    async listThreads() {
      let names = [];
      try {
        names = await readdir(threadsDir);
      } catch (e) {
        if (e.code === "ENOENT") return [];
        throw e;
      }
      const threads = await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => readOne(path.join(threadsDir, n))));
      return threads.filter(Boolean).sort((a, b) => a.number - b.number);
    },
    async getThread(id) {
      const file = fileOf(id);
      return file ? readOne(file) : null;
    },
    async saveThread(thread) {
      const file = fileOf(thread.id);
      if (!file) throw new Error(`スレッドの id が正しくありません: ${thread.id}`);
      await mkdir(threadsDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(thread, null, 2) + "\n");
      await rename(tmp, file);
      return thread;
    },
    /** ロックの中で読み、fn で変えたものを書く。fn が null を返したら何もしない */
    async updateThread(id, fn) {
      return withLock(dir, async () => {
        const current = await this.getThread(id);
        const next = await fn(current);
        return next ? this.saveThread(next) : current;
      });
    },
    /** ロックの中で新しい番号を取り、fn で作ったスレッドを書く */
    async createThread(fn) {
      return withLock(dir, async () => this.saveThread(await fn(await this.nextNumber(), await this.listThreads())));
    },
    async nextNumber() {
      let names = [];
      try {
        names = await readdir(threadsDir);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      const used = names.map((n) => Number(/^t-(\d+)\.json$/.exec(n)?.[1] ?? 0));
      return Math.max(0, ...used) + 1;
    },
  };
}
