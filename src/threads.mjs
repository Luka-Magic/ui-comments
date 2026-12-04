// スレッドの決まり(保存の仕方には依存しない純粋な関数)。元のスレッドは書き換えず、新しいものを返す。
export const MAX_TEXT = 4000;

export class RuleError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** 本文を確かめて、前後の空白を除いたものを返す */
export function cleanText(text) {
  if (typeof text !== "string" || text.trim() === "") throw new RuleError("本文が空です", 400);
  const t = text.trim();
  if ([...t].length > MAX_TEXT) throw new RuleError(`本文は ${MAX_TEXT} 字までです`, 400);
  return t;
}

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : undefined);

/** 指した要素(画面には名前だけ出す。残りは Claude が探すための手がかり) */
export function cleanTarget(target) {
  if (!Array.isArray(target) || target.length === 0) throw new RuleError("指した要素がありません", 400);
  if (target.length > 50) throw new RuleError("指した要素が多すぎます", 400);
  return target.map((t) => {
    const label = str(t?.label, 200);
    if (!label) throw new RuleError("要素の名前がありません", 400);
    const out = { label, selector: str(t.selector, 500) ?? "", text: str(t.text, 200) ?? "" };
    const component = str(t.component, 100);
    return component ? { ...out, component } : out;
  });
}

const newId = () => `m-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function message(from, text, extra = {}) {
  return { id: newId(), from, at: new Date().toISOString(), text, ...extra };
}

/** 同じオリジンの道だけ(「//他のサイト」は不可) */
const cleanPage = (page) => (typeof page === "string" && /^\/(?!\/)/.test(page) ? page.slice(0, 1000) : "/");

export function createThread({ id, number, page, target, text, clientId }) {
  const c = typeof clientId === "string" ? clientId.slice(0, 64) : undefined;
  return { id, number, page: cleanPage(page), resolved: false, target: cleanTarget(target), messages: [message("me", cleanText(text))], ...(c ? { clientId: c } : {}) };
}

const lastClaudeIndex = (thread) => thread.messages.findLastIndex((m) => m.from === "claude");

/** 自分の発言で、Claude の最後の返事より後のものだけ変えられる */
export function canModify(thread, messageId) {
  const i = thread.messages.findIndex((m) => m.id === messageId);
  return i >= 0 && thread.messages[i].from === "me" && i > lastClaudeIndex(thread);
}

function findOrThrow(thread, messageId) {
  if (!thread.messages.some((m) => m.id === messageId)) throw new RuleError("発言が見つかりません", 404);
  if (!canModify(thread, messageId)) throw new RuleError("Claude の返事より前の発言と、Claude の発言は変えられません", 409);
}

export const addMessage = (thread, from, text, extra) => ({ ...thread, messages: [...thread.messages, message(from, cleanText(text), extra)] });

export function editMessage(thread, messageId, text) {
  findOrThrow(thread, messageId);
  const t = cleanText(text);
  return { ...thread, messages: thread.messages.map((m) => (m.id === messageId ? { ...m, text: t, edited: true } : m)) };
}

/** 消した発言は「元に戻す」のために、元の位置と一緒に 1 つだけ取っておく */
export function deleteMessage(thread, messageId) {
  findOrThrow(thread, messageId);
  if (thread.messages.length === 1) throw new RuleError("最初の発言は消せません", 409);
  const index = thread.messages.findIndex((m) => m.id === messageId);
  return { ...thread, messages: thread.messages.filter((m) => m.id !== messageId), lastDeleted: { index, message: thread.messages[index] } };
}

/** 消した直後の発言を元の位置に戻す(その後に Claude が返事をしていたら戻せない) */
export function restoreMessage(thread, messageId) {
  const d = thread.lastDeleted;
  if (!d || d.message.id !== messageId) throw new RuleError("戻せる発言がありません", 404);
  if (d.index <= lastClaudeIndex(thread)) throw new RuleError("Claude が返事をした後なので戻せません", 409);
  const messages = [...thread.messages.slice(0, d.index), d.message, ...thread.messages.slice(d.index)];
  const { lastDeleted: _drop, ...rest } = thread;
  return { ...rest, messages };
}

export const setResolved = (thread, resolved) => ({ ...thread, resolved: Boolean(resolved) });

/** 開いた = Claude の返事を見た */
export const markSeen = (thread) => ({ ...thread, messages: thread.messages.map((m) => (m.from === "claude" && !m.seen ? { ...m, seen: true } : m)) });

/** 返事待ち = 解決しておらず、最後の発言が自分 */
export const isWaiting = (thread) => !thread.resolved && thread.messages.at(-1)?.from === "me";

// ---------- 送信(Claude にその場で対処を頼む) ----------
/** 送った時刻を記録する。前に失敗した印は消す */
export function markDispatched(thread, at = new Date().toISOString()) {
  const { dispatchError: _drop, ...rest } = thread;
  return { ...rest, dispatchedAt: at };
}

/** 送る先のコマンドが失敗した。同じ送信の分だけ取り消して、失敗の印を付ける(送り直した後なら何もしない) */
export function markDispatchFailed(thread, at) {
  if (thread.dispatchedAt !== at) return thread;
  const { dispatchedAt: _drop, ...rest } = thread;
  return { ...rest, dispatchError: at };
}

/** 送った印を外す(サーバーを起動し直したとき。送る先の子プロセスはもう居ないので Open に戻す) */
export function clearDispatched(thread) {
  const { dispatchedAt: _drop, ...rest } = thread;
  return rest;
}

/**
 * スレッドの状態
 * - resolved: 解決済み
 * - replied: 最後の発言が Claude
 * - running: 送った後、ユーザーは書き足しておらず、Claude の返事もまだ
 * - open: 最後の発言がユーザーで、まだ送っていない
 */
export function statusOf(thread) {
  if (thread.resolved) return "resolved";
  const last = thread.messages.at(-1);
  if (last?.from === "claude") return "replied";
  return thread.dispatchedAt && last && Date.parse(thread.dispatchedAt) >= Date.parse(last.at) ? "running" : "open";
}
