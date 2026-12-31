// ui-comments の道具本体。どの Web アプリにも script 1 行で重ねられるよう、素の DOM だけで書く。
// <script src="http://<host>:<port>/overlay.js" data-project="<名前>"></script>
// 画面は Shadow DOM の中に描き、アプリのスタイルの影響を受けない。
(() => {
  if (window.__uiComments) return;
  window.__uiComments = true;

  const script = document.currentScript;
  const API = new URL(script?.src ?? location.href).origin;
  const PROJECT = script?.dataset.project ?? "app";
  const KEY = `ui-comments:${location.origin}:${PROJECT}`;
  const POLL_MS = 3000;
  const BLUR_RENDER_MS = 300;
  const CLICK_PX = 6;
  const TOUCH_SLOP_PX = 12; // 指のタップはぶれるので、ボタンのドラッグと見なすまでを広く取る
  const MAX_TEXT = 4000;
  const newClientId = () => `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  // 吹き出しのアイコン(絵文字は使わない)
  const ICON_MENU = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 7h14M5 12h14M5 17h14"/></svg>`;
  const ICON_BUBBLE = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/></svg>`;

  // ---------- 小さな道具 ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const store = {
    get(k, fallback) {
      try { const v = localStorage.getItem(`${KEY}:${k}`); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
    },
    set(k, v) { try { localStorage.setItem(`${KEY}:${k}`, JSON.stringify(v)); } catch { /* 保存できなくても動く */ } },
  };
  const pad = (n) => String(n).padStart(2, "0");
  function fmtTime(iso) {
    const d = new Date(iso);
    const now = new Date(Date.now());
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const today = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    return today ? hm : `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${hm}`;
  }
  const herePage = () => location.pathname + location.search;
  const lastClaude = (t) => t.messages.findLastIndex((m) => m.from === "claude");
  const canModify = (t, i) => t.messages[i].from === "me" && i > lastClaude(t);
  const unseen = (t) => t.messages.filter((m) => m.from === "claude" && !m.seen).length;
  // 状態はサーバーが決める(threads.mjs の statusOf)。open = まだ送っていない返事待ち
  const statusOf = (t) => t.status ?? (t.resolved ? "resolved" : t.messages.at(-1)?.from === "claude" ? "replied" : "open");
  const STATUS_WORD = { open: "Open", running: "Running", replied: "Replied", resolved: "Resolved" };

  // ---------- 要素の名前と手がかり ----------
  function visibleText(el) {
    return (el.innerText ?? el.textContent ?? "").trim().replace(/\s+/g, " ");
  }
  function labelOf(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "canvas") return `canvas「${el.getAttribute("aria-label") || el.title || "3D 表示"}」`;
    const text = visibleText(el).slice(0, 20) || el.getAttribute("aria-label") || el.title || el.getAttribute("alt") || el.getAttribute("placeholder") || "";
    return text ? `${tag}「${text}」` : tag;
  }
  function selectorOf(el) {
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`;
    const parts = [];
    let cur = el;
    while (cur && cur !== document.body && parts.length < 6) {
      if (cur.id && document.querySelectorAll(`#${CSS.escape(cur.id)}`).length === 1) { parts.unshift(`#${CSS.escape(cur.id)}`); break; }
      const tag = cur.tagName.toLowerCase();
      const same = cur.parentElement ? [...cur.parentElement.children].filter((c) => c.tagName === cur.tagName) : [];
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
      cur = cur.parentElement;
    }
    return parts.join(" > ");
  }
  function componentOf(el) {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    let f = key ? el[key] : null;
    while (f) {
      const t = f.type;
      if (typeof t === "function" && t.name) return t.name;
      f = f.return;
    }
    return undefined;
  }
  const describe = (el) => {
    const c = componentOf(el);
    return { label: labelOf(el), selector: selectorOf(el), text: visibleText(el).slice(0, 40), ...(c ? { component: c } : {}) };
  };
  function find(target) {
    try { return target?.selector ? document.querySelector(target.selector) : null; } catch { return null; }
  }

  // ---------- 通信 ----------
  async function api(method, path, body) {
    const res = await fetch(API + path, {
      method,
      signal: AbortSignal.timeout(10000),
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error ?? `HTTP ${res.status}`), { status: res.status });
    return json;
  }

  // ---------- 状態 ----------
  const state = {
    threads: [],
    loaded: false,
    offline: false,
    mode: false, // コメントの状態
    lowered: false, // 一覧をたたんで、画面全体を指せる状態
    view: null, // 開いているスレッドの id
    showResolved: false,
    editing: null,
    picked: [], // 指した要素
    undo: null, // { threadId, mid }
    knownClaude: null, // トーストを出し終えた Claude の発言
    dispatch: false, // サーバーに送る先(--dispatch)があるか
    sending: false, // 「送信」の要求を送っている途中
  };
  let drafts = store.get("drafts", []);

  // ---------- 画面の土台 ----------
  const host = document.createElement("ui-comments");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${CSS_TEXT()}</style>
    <div class="root">
      <div class="capture" hidden></div>
      <svg class="stroke" aria-hidden="true" hidden><path d=""/></svg>
      <div class="hover" hidden><div class="hover-label"></div></div>
      <div class="marks"></div>
      <div class="banner" role="status" hidden><span class="banner-text"></span><button type="button" class="banner-btn banner-list" hidden>一覧</button><button type="button" class="banner-btn banner-exit">終了</button></div>
      <aside class="panel" aria-label="コメントのパネル" hidden></aside>
      <div class="composer" role="dialog" aria-label="コメントを書く" hidden></div>
      <div class="toasts"></div>
      <div class="snack" role="status" hidden></div>
      <div class="fab-wrap">
        <button type="button" class="grip" aria-label="コメントボタンを動かす">⋮⋮</button>
        <button type="button" class="fab" aria-label="コメント">${ICON_BUBBLE}<span class="badge" hidden></span></button>
      </div>
    </div>`;
  (document.body ?? document.documentElement).appendChild(host);
  const $ = (sel) => root.querySelector(sel);
  const el = {
    capture: $(".capture"), stroke: $(".stroke"), path: $(".stroke path"), hover: $(".hover"), hoverLabel: $(".hover-label"),
    marks: $(".marks"), banner: $(".banner"), bannerText: $(".banner-text"), panel: $(".panel"), composer: $(".composer"),
    toasts: $(".toasts"), snack: $(".snack"), fabWrap: $(".fab-wrap"), fab: $(".fab"), grip: $(".grip"), badge: $(".badge"),
  };
  const narrow = () => innerWidth < 900 && innerHeight > innerWidth;

  // ---------- 浮かぶボタン ----------
  function placeFab() {
    const pos = store.get("pos", null);
    const s = el.fabWrap.style;
    if (pos) {
      const x = Math.min(Math.max(0, pos.x), innerWidth - 80);
      const y = Math.min(Math.max(0, pos.y), innerHeight - 52);
      Object.assign(s, { left: `${x}px`, top: `${y}px`, right: "auto", bottom: "auto" });
    } else {
      Object.assign(s, { left: "auto", top: "auto", right: "24px", bottom: "132px" });
    }
  }
  // つまみでも丸いボタンでも動かせる。丸いボタンは CLICK_PX(指は TOUCH_SLOP_PX)以上動いたらドラッグ、それより小さければクリック。
  // ポインターを捕まえておくので、iframe の上を通っても、速く動かしても途切れない
  let dragged = false;
  function startDrag(e) {
    if (e.button !== 0 || !e.isPrimary) return;
    const handle = e.currentTarget;
    const r = el.fabWrap.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY };
    const slop = e.pointerType === "touch" ? TOUCH_SLOP_PX : CLICK_PX;
    dragged = false;
    handle.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (!dragged && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < slop) return;
      dragged = true;
      el.fabWrap.classList.add("dragging");
      const x = Math.min(Math.max(0, r.left + ev.clientX - from.x), innerWidth - r.width);
      const y = Math.min(Math.max(0, r.top + ev.clientY - from.y), innerHeight - r.height);
      Object.assign(el.fabWrap.style, { left: `${x}px`, top: `${y}px`, right: "auto", bottom: "auto" });
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
      el.fabWrap.classList.remove("dragging");
      if (!dragged) return;
      const b = el.fabWrap.getBoundingClientRect();
      store.set("pos", { x: Math.round(b.left), y: Math.round(b.top) });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end); // 離したとき・取り消されたときのどちらでも届く
  }
  el.grip.addEventListener("pointerdown", startDrag);
  el.fab.addEventListener("pointerdown", startDrag);
  el.fab.addEventListener("click", (e) => {
    const skip = dragged && e.detail > 0; // 動かした直後のクリックは押したことにしない(キーボードの操作は detail が 0)
    dragged = false;
    if (skip) return;
    if (state.mode) exitMode();
    else enterMode();
  });
  el.banner.querySelector(".banner-exit").addEventListener("click", () => exitMode());
  el.banner.querySelector(".banner-list").addEventListener("click", () => {
    state.lowered = false;
    render();
    el.panel.querySelector('[data-act="collapse"]')?.focus();
  });

  // ---------- コメントの状態 ----------
  function enterMode() {
    state.mode = true;
    state.lowered = false;
    render();
  }
  function exitMode() {
    Object.assign(state, { mode: false, lowered: false, picked: [], view: null, editing: null });
    render();
  }
  // 道具の中で起きた操作は、host の所で止めてアプリに届けない
  for (const type of ["keydown", "keyup", "keypress", "input", "beforeinput", "pointerdown", "pointermove", "pointerup", "pointercancel", "mousedown", "mousemove", "mouseup", "click", "dblclick", "contextmenu", "wheel", "touchstart", "touchmove", "touchend"]) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
  // コメントの状態の間は、アプリの上でのキー操作もアプリに届けない
  addEventListener("keydown", (e) => {
    if (!state.mode) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!el.composer.hidden) closeComposer();
      else exitMode();
      return;
    }
    if (!e.composedPath().includes(host)) e.stopPropagation();
  }, true);

  // 指す: クリックは 1 つ、なぞると線が通った要素をまとめて
  function pickAt(x, y) {
    for (const n of document.elementsFromPoint(x, y)) {
      if (n === host || host.contains(n) || n === document.documentElement || n === document.body) continue;
      return n;
    }
    return null;
  }
  el.capture.addEventListener("pointermove", (e) => {
    if (drag) return;
    const t = pickAt(e.clientX, e.clientY);
    showHover(t);
  });
  el.capture.addEventListener("pointerleave", () => showHover(null));
  let drag = null;
  el.capture.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    el.capture.setPointerCapture?.(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, points: [[e.clientX, e.clientY]], stroke: false };
  });
  el.capture.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const last = drag.points.at(-1);
    if (Math.hypot(e.clientX - last[0], e.clientY - last[1]) >= 3) drag.points.push([e.clientX, e.clientY]);
    if (!drag.stroke && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= CLICK_PX) drag.stroke = true;
    if (drag.stroke) {
      el.stroke.hidden = false;
      el.path.setAttribute("d", "M" + drag.points.map((p) => p.join(" ")).join(" L"));
      showHover(null);
    }
  });
  el.capture.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    el.stroke.hidden = true;
    let picked;
    if (d.stroke) {
      const found = [];
      for (const [x, y] of d.points) {
        const n = pickAt(x, y);
        if (n && !found.includes(n)) found.push(n);
      }
      // 外側の大きな枠(他の候補を内包する要素)は含めない
      picked = found.filter((n) => !found.some((o) => o !== n && n.contains(o)));
    } else {
      const n = pickAt(e.clientX, e.clientY);
      picked = n ? [n] : [];
    }
    if (picked.length) openComposer(picked);
  });
  el.capture.addEventListener("click", (e) => e.preventDefault());

  function showHover(t) {
    if (!t || !state.mode) { el.hover.hidden = true; return; }
    const r = t.getBoundingClientRect();
    Object.assign(el.hover.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    el.hoverLabel.textContent = labelOf(t);
    el.hover.hidden = false;
  }

  // ---------- 書き込み欄 ----------
  function openComposer(nodes) {
    state.picked = nodes;
    el.composer.innerHTML = `
      <div class="c-head">${nodes.length > 1 ? `${nodes.length} つの要素` : "1 つの要素"}</div>
      <div class="chips">${nodes.map((n) => `<span class="chip">${esc(labelOf(n))}</span>`).join("")}</div>
      <textarea aria-label="本文" rows="3" placeholder="直してほしいこと・気になること"></textarea>
      <div class="c-actions"><button type="button" class="btn ghost" data-act="cancel">やめる</button><button type="button" class="btn primary" data-act="submit">書き込む</button></div>`;
    el.composer.hidden = false;
    placeComposer();
    renderMarks();
    el.composer.querySelector("textarea").focus();
  }
  const touch = () => matchMedia("(pointer: coarse)").matches || narrow();
  /**
   * 書き込み欄の置き場所。タッチの端末では、キーボードに隠れないよう、見えている範囲(visualViewport)の
   * 下端に横長のシートとして出す。マウスでは指した要素の近く
   */
  function placeComposer() {
    if (el.composer.hidden) return;
    const vv = window.visualViewport;
    const vw = vv?.width ?? innerWidth;
    const vh = vv?.height ?? innerHeight;
    const ox = vv?.offsetLeft ?? 0;
    const oy = vv?.offsetTop ?? 0;
    el.composer.classList.toggle("sheet", touch());
    if (touch()) {
      const w = Math.min(640, vw - 24);
      el.composer.style.width = `${w}px`;
      const h = el.composer.offsetHeight;
      Object.assign(el.composer.style, { left: `${ox + (vw - w) / 2}px`, top: `${oy + vh - h - 12}px` });
      return;
    }
    const first = state.picked[0]?.getBoundingClientRect();
    const w = Math.min(400, vw - 32);
    el.composer.style.width = `${w}px`;
    const h = el.composer.offsetHeight;
    const left = Math.min(Math.max(16, first?.left ?? 16), vw - w - 16);
    const below = (first?.bottom ?? 16) + 12;
    const top = below + h < vh - 12 ? below : Math.max(16, (first?.top ?? vh) - h - 12);
    Object.assign(el.composer.style, { left: `${ox + left}px`, top: `${oy + top}px` });
  }
  window.visualViewport?.addEventListener("resize", placeComposer);
  window.visualViewport?.addEventListener("scroll", placeComposer);
  function closeComposer() {
    el.composer.hidden = true;
    state.picked = [];
    renderMarks();
  }
  el.composer.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "cancel") return closeComposer();
    if (act !== "submit") return;
    const box = el.composer.querySelector("textarea");
    const text = box.value;
    if (!text.trim()) return box.focus();
    if ([...text.trim()].length > MAX_TEXT) return composerError(`本文は ${MAX_TEXT} 字までです(今 ${[...text.trim()].length} 字)`);
    const body = { page: herePage(), target: state.picked.map(describe), text, clientId: newClientId() };
    closeComposer();
    state.lowered = false;
    // 下書きに積んでから送る(送れなかったら端末に残り、つながったときに送る)
    drafts = [...drafts, body];
    store.set("drafts", drafts);
    await refresh(true);
  });

  // ---------- 読み込み・新着 ----------
  const retryable = (e) => !e.status || e.status === 408 || e.status === 429 || e.status >= 500;
  async function sendDrafts() {
    drafts = store.get("drafts", []); // 別のタブが送った分を読み直す
    while (drafts.length) {
      const d = drafts[0];
      try {
        await api("POST", "/api/threads", d);
      } catch (e) {
        if (retryable(e)) throw e;
        showSnackText(`書いたコメントを保存できませんでした: ${e.message}`);
      }
      drafts = store.get("drafts", []).filter((x) => x.clientId !== d.clientId);
      store.set("drafts", drafts);
    }
  }
  let refreshing = null;
  /** 書いている間に後へ回した、パネルの描き直しがあるか */
  let panelStale = false;
  let lastKey = "";
  /** @param {boolean} [force] 中身が同じでもパネルを描き直す */
  function refresh(force = false) {
    // 前の読み込みが終わっていなければ、それを待つ(同じ下書きを重ねて送らない)
    if (refreshing) return refreshing.then(() => (force ? render(true) : undefined));
    refreshing = (async () => {
      try {
        if (drafts.length || store.get("drafts", []).length) await sendDrafts();
        const res = await api("GET", "/api/threads");
        notifyNew(res.threads);
        Object.assign(state, { threads: res.threads, dispatch: res.dispatch === true, loaded: true, offline: false });
      } catch {
        Object.assign(state, { loaded: true, offline: true });
      }
      const key = JSON.stringify([state.threads, state.offline, state.dispatch, drafts.length]);
      const changed = key !== lastKey;
      lastKey = key;
      // スマホでは欄を作り直すとキーボードが閉じるので、パネルの欄で書いている間は描き直しを後に回す
      if (!force && changed && typingInPanel()) { panelStale = true; render(false); }
      else render(force || changed);
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  function notifyNew(threads) {
    const ids = threads.flatMap((t) => t.messages.filter((m) => m.from === "claude").map((m) => [t, m]));
    if (state.knownClaude) {
      for (const [t, m] of ids) if (!state.knownClaude.has(m.id) && !m.seen && state.view !== t.id) toast(t, m);
    }
    state.knownClaude = new Set(ids.map(([, m]) => m.id));
  }
  function toast(t, m) {
    const node = document.createElement("div");
    node.className = `toast${m.fixed ? " fixed" : ""}`;
    node.setAttribute("role", "status");
    node.innerHTML = `
      <div class="t-icon">${m.fixed ? "✓" : "C"}</div>
      <div class="t-body"><div class="t-title">${m.fixed ? "直しました" : "Claude から返事"} <span class="mono">#${t.number} ${esc(t.target[0]?.label)}</span></div>
      <div class="t-text">${esc(m.text)}</div></div>
      <button type="button" class="btn small" data-open="${esc(t.id)}">開く</button>`;
    node.querySelector("button").addEventListener("click", () => {
      node.remove();
      state.mode = true;
      openThread(t.id);
    });
    el.toasts.appendChild(node);
    setTimeout(() => node.remove(), 12000);
  }
  setInterval(() => { if (document.visibilityState === "visible") refresh(); }, POLL_MS);

  // ---------- スレッドの操作 ----------
  async function act(fn) {
    try {
      await fn();
      state.offline = false;
    } catch (e) {
      if (!e.status) state.offline = true;
      else showSnackText(e.message); // 例: Claude が返事をした後なので変えられない
    }
    await refresh(true);
  }
  async function openThread(id) {
    state.view = id;
    state.lowered = false;
    state.editing = null;
    const t = state.threads.find((x) => x.id === id);
    if (t && t.page === herePage()) glow(find(t.target[0]));
    render();
    if (t && unseen(t)) await act(() => api("POST", `/api/threads/${id}/seen`));
  }
  function glow(node) {
    if (!node) return;
    node.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const r = node.getBoundingClientRect();
    const g = document.createElement("div");
    g.className = "glow";
    Object.assign(g.style, { left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
    el.marks.appendChild(g);
    setTimeout(() => g.remove(), 1600);
  }
  function showSnackText(text) {
    state.undo = null;
    el.snack.innerHTML = `<span>${esc(text)}</span>`;
    el.snack.hidden = false;
    clearTimeout(showSnack.timer);
    showSnack.timer = setTimeout(hideSnack, 6000);
  }
  function composerError(text) {
    let n = el.composer.querySelector(".c-error");
    if (!n) {
      n = document.createElement("p");
      n.className = "c-error";
      n.setAttribute("role", "alert");
      el.composer.querySelector(".c-actions").before(n);
    }
    n.textContent = text;
  }
  function showSnack(threadId, mid) {
    state.undo = { threadId, mid };
    el.snack.innerHTML = `<span>発言を消しました</span><button type="button" class="btn small">元に戻す</button>`;
    el.snack.hidden = false;
    el.snack.querySelector("button").onclick = () => {
      const u = state.undo;
      hideSnack();
      if (u) act(() => api("POST", `/api/threads/${u.threadId}/messages/${u.mid}/restore`));
    };
    clearTimeout(showSnack.timer);
    showSnack.timer = setTimeout(hideSnack, 8000);
  }
  function hideSnack() {
    state.undo = null;
    el.snack.hidden = true;
  }

  el.panel.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const { act: a, id, mid } = b.dataset;
    const t = state.threads.find((x) => x.id === (id ?? state.view));
    if (a === "collapse") {
      state.lowered = true;
      render();
      return el.banner.querySelector(".banner-list").focus();
    }
    if (a === "toggle-resolved") { state.showResolved = !state.showResolved; return render(); }
    if (a === "retry") return refresh();
    if (a === "back") { state.view = null; state.editing = null; return render(); }
    if (a === "row" && t) return openThread(t.id);
    if (a === "dispatch") return dispatch(state.threads);  // どの画面から押しても、まだ送っていない Open をすべて送る(知らせの番号が漏れないように)
    if (a === "goto" && t && sameOriginPath(t.page)) return location.assign(new URL(t.page, location.origin).href);
    if (!t) return;
    if (a === "resolve") return act(() => api("POST", `/api/threads/${t.id}/resolve`, { resolved: true }));
    if (a === "unresolve") return act(() => api("POST", `/api/threads/${t.id}/resolve`, { resolved: false }));
    if (a === "edit") { state.editing = mid; return render(); }
    if (a === "cancel-edit") { state.editing = null; return render(); }
    if (a === "save-edit") {
      const text = el.panel.querySelector(".edit-box").value;
      state.editing = null;
      return act(() => api("PATCH", `/api/threads/${t.id}/messages/${mid}`, { text }));
    }
    if (a === "delete") {
      return act(async () => {
        await api("DELETE", `/api/threads/${t.id}/messages/${mid}`);
        showSnack(t.id, mid);
      });
    }
    if (a === "send") {
      const box = el.panel.querySelector(".reply-box");
      const text = box.value;
      if (!text.trim()) return box.focus();
      box.value = "";
      return act(() => api("POST", `/api/threads/${t.id}/messages`, { text }));
    }
  });

  /** 「送信」: Open のスレッドを Claude に送る(サーバーが送る先のコマンドを起こす) */
  async function dispatch(threads) {
    const ids = threads.filter((x) => statusOf(x) === "open").map((x) => x.id);
    if (!ids.length || state.sending) return;
    state.sending = true;
    render();
    try {
      await act(() => api("POST", "/api/threads/dispatch", { ids }));
    } finally {
      state.sending = false;
      render();
    }
  }

  // ---------- 描画 ----------
  /** 同じサイトの中に解決されるパスだけを移動先として認める(`//host` や `/\\host` を弾く) */
  const sameOriginPath = (p) => {
    if (typeof p !== "string" || !p.startsWith("/")) return false;
    try { return new URL(p, location.origin).origin === location.origin; } catch { return false; }
  };
  function isMissing(t) {
    return t.page !== herePage() || !find(t.target[0]);
  }
  function rowHtml(t) {
    const missing = isMissing(t);
    const last = t.messages.at(-1);
    const hasClaude = t.messages.some((m) => m.from === "claude");
    return `<button type="button" class="row${missing ? " missing" : ""}${t.resolved ? " resolved" : ""}" data-act="row" data-id="${esc(t.id)}" data-missing="${missing}">
      <span class="pin-dot">${t.number}</span>
      <span class="r-main">
        <span class="r-label mono">${esc(t.target.map((g) => g.label).join("、"))}</span>
        <span class="r-text">${esc(t.messages[0]?.text)}</span>
        <span class="r-meta"><span class="time">${esc(fmtTime(last.at))}</span>${hasClaude ? `<span class="c-icon" title="Claude の返事あり">C</span>` : ""}${statusOf(t) === "running" ? `<span class="running">${SPIN}実行中</span>` : ""}${missing ? `<span class="path mono">${esc(t.page)}</span>` : ""}</span>
      </span>
      ${unseen(t) ? `<span class="unread" aria-label="まだ開いていない返事"></span>` : ""}
    </button>`;
  }
  function listHtml() {
    if (state.offline) {
      return `<div class="state"><p class="s-title">コメントのサーバーにつながりません</p>
        <p class="s-sub">接続先 <span class="mono">${esc(API.replace(/^https?:\/\//, ""))}</span></p>
        ${drafts.length ? `<p class="s-sub">書いた内容はこの端末に残しています</p>` : ""}
        <button type="button" class="btn primary" data-act="retry">もう一度つなぐ</button></div>`;
    }
    if (!state.loaded) return `<div class="skeleton"><i></i><i></i><i></i></div>`;
    const open = state.threads.filter((t) => !t.resolved);
    const done = state.threads.filter((t) => t.resolved);
    if (!open.length && !done.length) {
      return `<div class="state"><p class="s-title">このページのコメントはまだありません</p><button type="button" class="btn primary" data-act="point">要素を指す</button></div>`;
    }
    return `${open.map(rowHtml).join("")}
      ${done.length ? `<button type="button" class="disclosure" data-act="toggle-resolved" aria-expanded="${state.showResolved}">${state.showResolved ? "⌄" : "›"} 解決済み ${done.length}</button>${state.showResolved ? done.map(rowHtml).join("") : ""}` : ""}`;
  }
  function threadHtml(t) {
    const msgs = t.messages.map((m, i) => {
      const mine = m.from === "me";
      const editable = canModify(t, i);
      if (state.editing === m.id) {
        return `<li class="msg me" data-mid="${esc(m.id)}"><textarea class="edit-box" aria-label="発言を編集">${esc(m.text)}</textarea>
          <div class="m-actions"><button type="button" class="link" data-act="cancel-edit">やめる</button><button type="button" class="link strong" data-act="save-edit" data-mid="${esc(m.id)}">保存</button></div></li>`;
      }
      return `<li class="msg ${mine ? "me" : "claude"}" data-mid="${esc(m.id)}" data-from="${m.from}">
        ${mine ? "" : `<div class="avatar">C</div>`}
        <div class="m-col">
          ${mine ? "" : `<div class="m-name">Claude</div>`}
          <div class="bubble">${m.fixed ? `<span class="fixed-tag">✓ 修正</span>` : ""}<span class="text">${esc(m.text)}</span>${m.commit ? `<span class="commit mono">${esc(m.commit)}</span>` : ""}</div>
          <div class="m-meta">${m.edited ? `<span class="edited">編集済み</span>` : ""}<span class="time">${esc(fmtTime(m.at))}</span></div>
          ${editable ? `<div class="m-actions"><button type="button" class="link" data-act="edit" data-mid="${esc(m.id)}">編集</button><button type="button" class="link" data-act="delete" data-mid="${esc(m.id)}">削除</button></div>` : ""}
        </div></li>`;
    }).join("");
    return `<section class="thread" role="region" aria-label="スレッド">
      <div class="t-head">
        <button type="button" class="icon-btn" data-act="back" aria-label="一覧へ">‹</button>
        <span class="pin-dot">${t.number}</span>
        <span class="r-label mono">${esc(t.target.map((g) => g.label).join("、"))}</span>
        <span class="spacer"></span>
        ${t.resolved ? `<span class="resolved-tag">✓ 解決</span><button type="button" class="btn small ghost" data-act="unresolve">取り消す</button>` : `<button type="button" class="btn small ok" data-act="resolve">解決にする</button>`}
      </div>
      ${t.page !== herePage() ? `<div class="t-page"><span><span class="mono">${esc(t.page)}</span> で書いたコメント</span>${sameOriginPath(t.page) ? `<button type="button" class="btn small ghost" data-act="goto">このページへ移る</button>` : ""}</div>` : ""}
      <ol class="msgs">${msgs}</ol>
      <div class="composer-row"><textarea class="reply-box" aria-label="続けて書く" rows="2" placeholder="続けて書く"></textarea><button type="button" class="btn ghost" data-act="send">書き込む</button></div>
    </section>`;
  }
  const SPIN = `<span class="spin" aria-hidden="true"></span>`;
  /** 状態の言葉(英語 1 語)。Running は回るしるしと「実行中」を添える */
  function statusHtml(status, count) {
    const n = count === undefined ? "" : ` <span class="st-count">${count}</span>`;
    if (status === "running") return `<span class="st st-running">${SPIN}<span class="st-word">Running${n}</span><span class="st-sub">実行中</span></span>`;
    return `<span class="st st-${status}"><span class="st-dot" aria-hidden="true"></span><span class="st-word">${STATUS_WORD[status]}${n}</span></span>`;
  }
  /** パネルの一番下の帯。左に状態、右に「送信」 */
  function footHtml(t) {
    if (!state.loaded || state.offline) return "";
    const targets = t ? [t] : state.threads;
    const open = targets.filter((x) => statusOf(x) === "open");
    let left;
    if (t) {
      left = statusHtml(statusOf(t));
      if (statusOf(t) === "open" && t.dispatchError) left += `<span class="st-note">前回は送れませんでした</span>`;
    } else {
      const running = state.threads.filter((x) => statusOf(x) === "running").length;
      left = statusHtml("open", open.length) + (running ? statusHtml("running", running) : "");
    }
    const off = !open.length || state.sending;
    const button = state.dispatch
      ? `<button type="button" class="btn primary" data-act="dispatch" aria-disabled="${off}">${state.sending ? "送信中" : "送信"}</button>`
      : "";
    return `<div class="p-foot"><div class="st-group" role="status">${left}</div>${button}</div>`;
  }
  function currentCount() {
    return state.threads.find((x) => x.id === state.view)?.messages.length ?? -1;
  }
  function renderPanel() {
    const t = state.view && state.threads.find((x) => x.id === state.view);
    const head = `<header class="p-head"><span class="p-title">コメント</span><span class="p-path mono">${esc(location.pathname)}</span><span class="spacer"></span>
      <button type="button" class="icon-btn" data-act="collapse" aria-label="一覧をたたむ">${ICON_MENU}</button></header>`;
    el.panel.innerHTML = (t ? head + threadHtml(t) : head + `<div class="list">${listHtml()}</div>`) + footHtml(t);
    const msgs = el.panel.querySelector(".msgs");
    if (msgs) msgs.scrollTop = msgs.scrollHeight;
  }
  function renderMarks() {
    const html = [];
    if (state.mode) {
      for (const t of state.threads) {
        if (t.resolved || t.page !== herePage()) continue;
        const n = find(t.target[0]);
        if (!n) continue;
        const r = n.getBoundingClientRect();
        if (!r.width && !r.height) continue;
        html.push(`<div class="pin" data-pin="${t.number}" style="left:${r.right - 10}px;top:${Math.max(4, r.top - 20)}px">${t.number}</div>`);
      }
      for (const n of state.picked) {
        const r = n.getBoundingClientRect();
        html.push(`<div class="picked" style="left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px"></div>`);
      }
    }
    const glows = [...el.marks.querySelectorAll(".glow")];
    el.marks.innerHTML = html.join("");
    glows.forEach((g) => el.marks.appendChild(g));
  }
  function renderBadge() {
    const n = state.threads.reduce((s, t) => s + unseen(t), 0);
    el.badge.textContent = String(n);
    el.badge.hidden = n === 0;
  }
  /** @param {boolean} [full] パネルも描き直す(既定は true。ポーリングで変化が無いときだけ false) */
  function render(full = true) {
    const on = state.mode;
    el.root ??= root.querySelector(".root");
    el.root.classList.toggle("narrow", narrow());
    el.capture.hidden = !on;
    el.banner.hidden = !on;
    el.bannerText.textContent = narrow() || matchMedia("(pointer: coarse)").matches ? "要素をタップ / なぞって指す" : "コメントの状態 ― 要素をタップ / なぞって指す";
    el.panel.hidden = !on || state.lowered;
    el.banner.querySelector(".banner-list").hidden = !state.lowered;
    el.fab.classList.toggle("on", on);
    el.fab.setAttribute("aria-pressed", String(on));
    if (!on) { el.composer.hidden = true; el.hover.hidden = true; }
    if (on && !state.lowered && (full || !el.panel.firstChild)) {
      const active = root.activeElement;
      const focusSel = active?.classList?.contains("reply-box") ? ".reply-box" : active?.classList?.contains("edit-box") ? ".edit-box" : active?.dataset?.act === "dispatch" ? '[data-act="dispatch"]' : null;
      const keep = { reply: el.panel.querySelector(".reply-box")?.value, edit: el.panel.querySelector(".edit-box")?.value, list: el.panel.querySelector(".list")?.scrollTop, msgs: el.panel.querySelector(".msgs")?.scrollTop, view: state.view, count: currentCount() };
      panelStale = false;
      renderPanel();
      const reply = el.panel.querySelector(".reply-box");
      const edit = el.panel.querySelector(".edit-box");
      if (reply && keep.reply && keep.view === state.view) reply.value = keep.reply;
      if (edit && keep.edit !== undefined && keep.view === state.view) edit.value = keep.edit;
      const list = el.panel.querySelector(".list");
      if (list && keep.list) list.scrollTop = keep.list;
      const msgs = el.panel.querySelector(".msgs");
      // 開いたときと発言が増えたときだけ一番下へ。それ以外は読んでいた位置のまま
      if (msgs && keep.view === state.view && keep.count === currentCount() && keep.msgs !== undefined) msgs.scrollTop = keep.msgs;
      if (focusSel) el.panel.querySelector(focusSel)?.focus();
    }
    renderMarks();
    renderBadge();
  }
  addEventListener("scroll", () => state.mode && renderMarks(), true);
  // パネルの中身は画面の大きさに依らないので、resize では作り直さない(スマホではキーボードの開閉で resize が起きる)
  addEventListener("resize", () => { placeFab(); render(false); });
  /** パネルの欄(返事・編集)で書いているか */
  function typingInPanel() {
    const a = root.activeElement;
    return a?.tagName === "TEXTAREA" && el.panel.contains(a);
  }
  // 後に回した描き直しは、欄から離れてから行う。すぐ描き直すと、押したボタンが click の前に消えるので少し待つ
  el.panel.addEventListener("focusout", () => {
    if (!panelStale) return;
    setTimeout(() => { if (panelStale && !typingInPanel()) render(); }, BLUR_RENDER_MS);
  });
  new MutationObserver(() => { if (state.mode) requestAnimationFrame(renderMarks); }).observe(document.body ?? document.documentElement, { childList: true, subtree: true, attributes: true });

  placeFab();
  render();
  refresh();

  // ---------- 見た目 ----------
  function CSS_TEXT() {
    return `/* Hallmark · checked: 2026-11-19 · genre: modern-minimal (inferred) · scope: component
 * floor: 0 FAIL · built: Claude Design handoff (design/ui-comments-handoff) · redesign: polish
 * waive 24b: 余白はハンドオフの寸法(行 12×14・帯 6×16 など)に合わせる */
:host { all: initial !important; }
:host, :root {
  --tool: oklch(0.52 0.19 292); --tool-text: oklch(0.45 0.19 292); --tool-wash: oklch(0.965 0.025 292); --me: oklch(0.945 0.03 292);
  --ok: oklch(0.55 0.13 150); --ok-wash: oklch(0.95 0.04 150); --ok-text: oklch(0.42 0.11 150);
  --ink: #1d1d20; --text: #262624; --text-2: #45453f; --text-3: #55554f; --text-4: #8c8c86;
  --line: #d9d9d4; --line-2: #ececE8; --line-3: #efefeb; --surface: oklch(0.995 0.003 292); --surface-2: #f1f1ee; --dim: rgba(28, 28, 26, 0.24);
  --on-ink: oklch(0.985 0.006 292); --on-ink-soft: oklch(0.985 0.006 292 / 0.16); --on-ink-dim: oklch(0.985 0.006 292 / 0.8);
  --shade: rgba(20, 20, 24, 0.2); --shade-soft: rgba(20, 20, 24, 0.08); --shade-mid: rgba(20, 20, 24, 0.16); --shade-faint: rgba(20, 20, 24, 0.06);
  --danger: oklch(0.5 0.18 25); --tool-veil: oklch(0.52 0.19 292 / 0.08); --tool-veil-2: oklch(0.52 0.19 292 / 0.1); --tool-halo: oklch(0.52 0.19 292 / 0.25); --grip: #3a3a3e; --grip-text: #cfcfca;
}
.root {
  --font: "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", "Meiryo", system-ui, sans-serif;
  --mono: "JetBrains Mono", ui-monospace, "Consolas", monospace;
  color: var(--text); font: 400 13px/1.6 var(--font); font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased;
}
.root * { box-sizing: border-box; font: inherit; color: inherit; letter-spacing: normal; text-transform: none; }
[hidden] { display: none !important; }
.mono { font-family: var(--mono); font-size: 11.5px; color: var(--text-3); }
button { cursor: pointer; border: 0; background: none; padding: 0; }
button:focus-visible, textarea:focus-visible { outline: 2px solid var(--tool); outline-offset: 2px; transition: none; }
.capture { position: fixed; inset: 0; z-index: 2147483000; background: var(--dim); cursor: crosshair; touch-action: none; }
.stroke { position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 2147483001; pointer-events: none; }
.stroke path { fill: none; stroke: var(--tool); stroke-width: 3.5; stroke-linecap: round; stroke-linejoin: round; }
.hover { position: fixed; z-index: 2147483001; pointer-events: none; border: 1.5px dashed var(--tool); background: var(--tool-veil); border-radius: 3px; }
.hover-label { position: absolute; left: -1px; top: calc(100% + 4px); background: var(--ink); color: var(--on-ink); font: 500 11px/1.4 var(--mono); padding: 2px 6px; border-radius: 4px; white-space: nowrap; }
.marks { position: fixed; inset: 0; z-index: 2147483002; pointer-events: none; }
.pin { position: fixed; width: 26px; height: 26px; border-radius: 50% 50% 50% 4px; background: var(--tool); color: var(--on-ink); border: 2px solid var(--on-ink); display: grid; place-items: center; font-weight: 700; font-size: 12px; box-shadow: 0 2px 6px var(--shade); }
.picked { position: fixed; border: 2px solid var(--tool); background: var(--tool-veil-2); border-radius: 3px; }
.glow { position: fixed; border: 3px solid var(--tool); border-radius: 5px; box-shadow: 0 0 0 6px var(--tool-halo); }
.banner { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483003; display: flex; align-items: center; gap: 10px; background: var(--ink); color: var(--on-ink); padding: 6px 8px 6px 16px; border-radius: 999px; box-shadow: 0 6px 18px var(--shade); white-space: nowrap; }
.banner { pointer-events: none; }
.banner-btn { pointer-events: auto; background: var(--on-ink-soft); color: var(--on-ink); border-radius: 999px; padding: 3px 10px; font-size: 12px; }
.panel { position: fixed; top: 0; right: 0; bottom: 0; width: 380px; z-index: 2147483004; background: var(--surface); border-left: 1px solid var(--line); box-shadow: -8px 0 24px var(--shade-soft); display: flex; flex-direction: column; }
.narrow .panel { width: 100vw; border-left: 0; }
.p-head, .t-head { display: flex; align-items: center; gap: 8px; min-height: 52px; padding: 0 12px 0 16px; border-bottom: 1px solid var(--line-2); }
.p-title { font-weight: 700; font-size: 14px; color: var(--text); }
.spacer { flex: 1; }
.icon-btn { width: 32px; height: 32px; border-radius: 6px; font-size: 18px; color: var(--text-3); }
.icon-btn:hover { background: var(--surface-2); }
.list { overflow-y: auto; flex: 1; }
.row { display: flex; gap: 10px; width: 100%; text-align: left; padding: 12px 14px; border-bottom: 1px solid var(--line-3); position: relative; }
.row:hover { background: var(--tool-wash); }
.row.missing { opacity: .62; }
.row.missing .pin-dot { background: var(--text-4); }
.row.resolved .pin-dot { background: var(--ok); }
.pin-dot { flex: none; width: 22px; height: 22px; border-radius: 50% 50% 50% 4px; background: var(--tool); color: var(--on-ink); font-size: 11px; font-weight: 700; display: grid; place-items: center; }
.r-main { display: flex; flex-direction: column; min-width: 0; gap: 1px; }
.r-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.r-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
.r-meta { display: flex; align-items: center; gap: 6px; color: var(--text-4); font-size: 11px; }
.path { text-decoration: underline; }
.t-page { display: flex; align-items: center; gap: 8px; justify-content: space-between; padding: 8px 16px; border-bottom: 1px solid var(--line-2); color: var(--text-3); font-size: 12px; }
.c-icon, .avatar { display: inline-grid; place-items: center; border-radius: 50%; background: var(--ink); color: var(--on-ink); font-weight: 700; }
.c-icon { width: 16px; height: 16px; font-size: 9px; }
.unread { position: absolute; right: 14px; top: 14px; width: 8px; height: 8px; border-radius: 50%; background: var(--tool); }
.disclosure { width: 100%; text-align: left; padding: 10px 14px; color: var(--text-3); font-size: 12px; border-bottom: 1px solid var(--line-3); }
.state { padding: 40px 24px; display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; }
.s-title { margin: 0; font-weight: 500; color: var(--text); }
.s-sub { margin: 0; color: var(--text-3); font-size: 12px; }
.skeleton { padding: 12px 14px; display: grid; gap: 12px; }
.skeleton i { display: block; height: 44px; border-radius: 6px; background: var(--surface-2); }
.btn { display: inline-flex; align-items: center; justify-content: center; white-space: nowrap; flex: none; min-height: 32px; padding: 0 14px; border-radius: 7px; font-weight: 500; font-size: 13px; }
.btn.small { min-height: 28px; padding: 0 10px; font-size: 12px; }
.btn.primary { background: var(--tool); color: var(--on-ink); }
.btn.ghost { border: 1px solid var(--line); color: var(--text-2); background: var(--surface); }
.btn.ok { border: 1px solid var(--ok); color: var(--ok-text); background: var(--surface); }
.btn:active, .icon-btn:active, .row:active, .fab:active { transform: translateY(1px); }
.resolved-tag { color: var(--ok-text); font-weight: 500; font-size: 12px; }
.thread { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.msgs { list-style: none; margin: 0; padding: 16px 14px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 14px; }
.msg { display: flex; gap: 8px; }
.msg.me { justify-content: flex-end; }
.m-col { display: flex; flex-direction: column; max-width: 250px; min-width: 0; }
.msg.me .m-col { align-items: flex-end; }
.m-name { font-size: 11px; color: var(--text-3); margin-bottom: 2px; }
.avatar { width: 28px; height: 28px; font-size: 12px; flex: none; }
.bubble { padding: 8px 12px; overflow-wrap: anywhere; white-space: pre-wrap; display: flex; flex-direction: column; gap: 6px; }
.msg.me .bubble { background: var(--me); border-radius: 14px 14px 4px 14px; }
.msg.claude .bubble { background: var(--surface-2); border-radius: 4px 14px 14px 14px; }
.fixed-tag { align-self: flex-start; background: var(--ok-wash); color: var(--ok-text); font-size: 11px; font-weight: 700; padding: 1px 8px; border-radius: 999px; }
.commit { align-self: flex-start; background: var(--surface); border: 1px solid var(--line); border-radius: 4px; padding: 0 6px; }
.m-meta { display: flex; gap: 6px; font-size: 11px; color: var(--text-4); margin-top: 3px; }
.m-actions { display: flex; gap: 12px; margin-top: 2px; }
.link { font-size: 11px; color: var(--text-3); padding: 2px; }
.link.strong { color: var(--tool-text); font-weight: 500; }
.edit-box, .reply-box, .composer textarea { width: 100%; border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; resize: vertical; background: var(--surface); color: var(--text); min-height: 44px; }
.p-foot { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 52px; padding: 8px 12px 8px 16px; padding-bottom: max(8px, env(safe-area-inset-bottom)); border-top: 1px solid var(--line-2); background: var(--surface); }
.st-group { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 14px; min-width: 0; }
.st { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; font-size: 13px; color: var(--text-2); }
.st-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tool); flex: none; }
.st-replied .st-dot { background: var(--ink); }
.st-resolved .st-dot { background: var(--ok); }
.st-resolved { color: var(--ok-text); }
.st-running { color: var(--tool-text); }
.st-count { font-weight: 700; }
.st-sub { font-weight: 400; font-size: 12px; color: var(--text-3); }
.st-note { font-size: 12px; color: var(--danger); }
.running { display: inline-flex; align-items: center; gap: 4px; color: var(--tool-text); font-weight: 500; }
.spin { flex: none; width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--tool-halo); border-top-color: var(--tool); animation: uic-spin 0.9s linear infinite; }
@keyframes uic-spin { to { transform: rotate(360deg); } }
.btn[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
.composer-row { display: flex; gap: 8px; align-items: flex-end; padding: 10px 12px; border-top: 1px solid var(--line-2); }
.composer.sheet { border-radius: 14px; box-shadow: 0 -4px 32px var(--shade); padding: 16px; }
.composer.sheet textarea { font-size: 16px; min-height: 88px; }
.composer { position: fixed; z-index: 2147483005; background: var(--surface); border-radius: 10px; box-shadow: 0 12px 32px var(--shade); padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.c-head { font-weight: 700; font-size: 12px; color: var(--text-2); }
.chips { display: flex; flex-wrap: wrap; gap: 4px; }
.chip { font: 500 11px/1.5 var(--mono); background: var(--tool-wash); color: var(--tool-text); border-radius: 999px; padding: 1px 8px; }
.c-error { margin: 0; color: var(--danger); font-size: 12px; }
.c-actions { display: flex; justify-content: flex-end; gap: 8px; }
.fab-wrap { position: fixed; z-index: 2147483006; display: flex; align-items: center; gap: 4px; }
.grip { width: 24px; height: 44px; border-radius: 6px; background: var(--grip); color: var(--grip-text); font-size: 12px; cursor: grab; touch-action: none; user-select: none; }
.fab { width: 52px; height: 52px; border-radius: 50%; background: var(--ink); color: var(--on-ink); display: grid; place-items: center; position: relative; box-shadow: 0 6px 18px var(--shade); }
.fab { touch-action: none; user-select: none; -webkit-touch-callout: none; }
.fab-wrap.dragging .grip, .fab-wrap.dragging .fab { cursor: grabbing; }
.fab.on { background: var(--tool); }
.fab svg { width: 22px; height: 22px; }
.badge { position: absolute; top: -4px; right: -4px; min-width: 21px; height: 21px; padding: 0 5px; border-radius: 999px; background: var(--tool); color: var(--on-ink); border: 2px solid var(--on-ink); font-size: 11px; font-weight: 700; display: grid; place-items: center; }
.toasts { position: fixed; right: 24px; bottom: 200px; z-index: 2147483007; display: flex; flex-direction: column; gap: 8px; width: min(360px, calc(100vw - 32px)); }
.toast { display: flex; gap: 10px; align-items: center; background: var(--surface); border-radius: 10px; padding: 10px 12px; box-shadow: 0 10px 28px var(--shade-mid); }
.toast.fixed { background: var(--tool); color: var(--on-ink); }
.toast.fixed .mono { color: var(--on-ink-dim); }
.t-icon { flex: none; width: 28px; height: 28px; border-radius: 50%; background: var(--ink); color: var(--on-ink); display: grid; place-items: center; font-weight: 700; }
.toast.fixed .t-icon { background: var(--on-ink); color: var(--tool-text); }
.t-body { flex: 1; min-width: 0; }
.t-title { font-weight: 700; }
.t-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.toast .btn.small { background: var(--shade-faint); }
.snack { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 2147483008; display: flex; gap: 12px; align-items: center; background: var(--ink); color: var(--on-ink); padding: 8px 10px 8px 16px; border-radius: 8px; }
.snack .btn { color: var(--on-ink); background: var(--on-ink-soft); }
@media (pointer: coarse) { .pin { width: 30px; height: 30px; } .btn, .icon-btn { min-height: 44px; min-width: 44px; } }
@media (prefers-reduced-motion: reduce) { .glow { box-shadow: none; } .spin { animation: none; } }
`;
  }
})();
