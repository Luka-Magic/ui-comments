// 送信: 起動時に設定したコマンドを子プロセスとして起こし、Claude に対処を頼む。
// コマンドは起動時の設定なので信頼するが、スレッドの中身は渡さない(番号と保存先だけを環境変数で渡す)。
// 何度押されても子プロセスは 1 つずつ。動いている間に来た分は、終わってからまとめて 1 回で送る。
import { spawn } from "node:child_process";

export const DISPATCH_TIMEOUT_MS = 120_000;

/**
 * 設定の文字列をコマンドと引数に分ける(シェルは通さない。空白で区切るだけで、引用符は解釈しない)
 * @param {string | string[] | null | undefined} value
 * @returns {string[] | null}
 */
export function parseCommand(value) {
  const parts = Array.isArray(value) ? value.map(String) : String(value ?? "").trim().split(/\s+/);
  const out = parts.filter(Boolean);
  return out.length ? out : null;
}

const defaultLog = (text) => process.stderr.write(`[ui-comments dispatch] ${text}${text.endsWith("\n") ? "" : "\n"}`);

/** 子プロセスのグループ(孫の claude まで)に合図を送る。もう居なければ何もしない */
function killGroup(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    try { child.kill(signal); } catch { /* もう終わっている */ }
  }
}

/** 止めるときは SIGTERM、猶予のあと SIGKILL。それでも close が来なければ待つのをやめる */
export const KILL_GRACE_MS = 3_000;

/** 子プロセスを 1 回動かし、成功(終了コード 0)したかを返す */
function runOnce({ command, env, timeoutMs, killGraceMs, log, track }) {
  return new Promise((resolve) => {
    let done = false;
    let child = null;
    const timers = [];
    const settle = (ok) => {
      if (done) return;
      done = true;
      timers.forEach(clearTimeout);
      track(null);
      resolve(ok);
    };
    /** グループごと止める(close() からも呼ぶ) */
    const stop = () => {
      if (!child || done) return;
      killGroup(child, "SIGTERM");
      timers.push(setTimeout(() => {
        killGroup(child, "SIGKILL");
        // 孫がパイプを持ったままでも、ここで見切る
        timers.push(setTimeout(() => settle(false), killGraceMs));
      }, killGraceMs));
    };
    const [cmd, ...args] = command;
    try {
      // detached: 自分のプロセスグループを持たせ、孫までまとめて止められるようにする
      child = spawn(cmd, args, { shell: false, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      log(`起動できません: ${e?.message ?? e}`);
      settle(false);
      return;
    }
    track({ stop });
    timers.push(setTimeout(() => {
      log(`${timeoutMs / 1000} 秒で終わらないので止めます`);
      stop();
    }, timeoutMs));
    child.stdout.on("data", (d) => log(String(d)));
    child.stderr.on("data", (d) => log(String(d)));
    child.once("error", (e) => {
      log(`起動できません: ${e?.message ?? e}`);
      settle(false);
    });
    child.once("close", (code, signal) => {
      if (code !== 0) log(`終了コード ${code ?? "-"}${signal ? `(${signal})` : ""}`);
      settle(code === 0);
    });
  });
}

/**
 * @param {{
 *   command: string[],
 *   dir: string,
 *   onFailed: (batch: { id: string, number: number, at: string }[]) => Promise<void>,
 *   timeoutMs?: number,
 *   killGraceMs?: number,
 *   log?: (text: string) => void,
 * }} opts
 */
export function createDispatcher({ command, dir, onFailed, timeoutMs = DISPATCH_TIMEOUT_MS, killGraceMs = KILL_GRACE_MS, log = defaultLog }) {
  let pending = [];
  let draining = null;
  let current = null;
  let closed = false;

  async function drain() {
    try {
      await drainLoop();
    } catch (e) {
      log(`送信の処理で問題が起きました: ${e?.stack ?? e}`);
    } finally {
      draining = null;
    }
  }
  async function drainLoop() {
    while (pending.length && !closed) {
      const batch = pending;
      pending = [];
      const env = { ...process.env, UI_COMMENTS_DIR: dir, UI_COMMENTS_NUMBERS: batch.map((e) => e.number).join(",") };
      const ok = await runOnce({ command, env, timeoutMs, killGraceMs, log, track: (c) => { current = c; } });
      if (!ok && !closed) {
        try {
          await onFailed(batch);
        } catch (e) {
          log(`送れなかった印を付けられません: ${e?.stack ?? e}`);
        }
      }
    }
  }

  return {
    /** 送るスレッドを積む。子プロセスが動いていなければすぐ起こす */
    enqueue(entries) {
      const ids = new Set(entries.map((e) => e.id));
      pending = [...pending.filter((e) => !ids.has(e.id)), ...entries];
      draining ??= drain();
    },
    /** 積んだ分を送り終えるまで待つ(テスト用) */
    idle: () => draining ?? Promise.resolve(),
    close() {
      closed = true;
      pending = [];
      current?.stop();
    },
  };
}
