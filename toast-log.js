// ==========================================================================
// 토스트 알림: 보여 주기 · 눌러서 고정 · 이 브라우저에 기록 (설정 > 로그 확인 에서 본다)
//
//   showManagedToast(el, msg, opts)  — 글 길이에 맞춰 6~15초 보여 준다. 누르면 고정(자동으로 안 사라짐), 다시 누르면 닫힘.
//   readToastLog() / clearToastLog() — 기록 읽기 · 지우기 (최근 300개, localStorage)
// 의존: 없음
// ==========================================================================

export const TOAST_LOG_KEY = "swimmers_toast_log_v1";
const MAX_ENTRIES = 300;
const MIN_MS = 6000, PER_CHAR_MS = 80, MAX_MS = 15000;

export function toastDurationMs(msg) {
  return Math.min(MAX_MS, Math.max(MIN_MS, String(msg || "").length * PER_CHAR_MS + 3000));
}

export function readToastLog() {
  try {
    const a = JSON.parse(localStorage.getItem(TOAST_LOG_KEY) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) { return []; }
}

export function clearToastLog() {
  try { localStorage.removeItem(TOAST_LOG_KEY); } catch (e) {}
}

/** 토스트 한 건을 기록한다. 같은 글이 3초 안에 다시 오면 횟수만 올린다. */
export function recordToast(msg, page) {
  const text = String(msg || "").trim();
  if (!text) return;
  try {
    const log = readToastLog();
    const now = Date.now();
    const top = log[0];
    if (top && top.msg === text && now - top.t < 3000) { top.n = (top.n || 1) + 1; top.t = now; }
    else log.unshift({ t: now, msg: text, page: page || pageName(), comp: compFromUrl() });
    localStorage.setItem(TOAST_LOG_KEY, JSON.stringify(log.slice(0, MAX_ENTRIES)));
  } catch (e) {}
}

function pageName() {
  const p = (location.pathname.split("/").pop() || "").replace(/\.html$/, "");
  const tab = new URLSearchParams(location.search).get("tab");
  const div = new URLSearchParams(location.search).get("div");
  if (p === "live-schedule") return div === "student" ? "학생부 대진표" : div === "adult" ? "성인부 대진표" : "대진표";
  if (p === "share") return tab === "share" || !tab ? "공유" : "설정";
  if (p === "recruit") return "모집";
  return p || "화면";
}
function compFromUrl() {
  try { return new URLSearchParams(location.search).get("comp") || ""; } catch (e) { return ""; }
}

let styleAdded = false;
function addStyle() {
  if (styleAdded) return;
  styleAdded = true;
  const s = document.createElement("style");
  s.textContent = `
    .tl-managed{cursor:pointer;user-select:none;-webkit-user-select:none;border-radius:14px !important;text-align:center;max-width:min(560px,calc(100vw - 24px))}
    .tl-managed.show{pointer-events:auto}
    .tl-managed .tl-hint{display:block;margin-top:3px;font-size:11px;font-weight:600;opacity:.7}
    .tl-managed.tl-pinned{outline:2px solid #facc15;outline-offset:2px}
    .tl-managed.tl-pinned .tl-hint{opacity:1;color:#facc15}`;
  document.head.appendChild(s);
}

/**
 * @param el     토스트 상자
 * @param msg    보여 줄 글
 * @param opts   textEl(글을 넣을 곳, 없으면 el) · show(el) · hide(el) · page(기록에 남길 화면 이름) · record(false면 기록 안 함)
 */
export function showManagedToast(el, msg, opts = {}) {
  if (!el) return;
  addStyle();
  const show = opts.show || (e => { e.style.display = "block"; });
  const hide = opts.hide || (e => { e.style.display = "none"; });
  const textEl = opts.textEl || el;
  if (opts.record !== false) recordToast(msg, opts.page);

  textEl.textContent = msg;
  let hint = el.querySelector(":scope > .tl-hint");
  if (!hint) { hint = document.createElement("span"); hint.className = "tl-hint"; el.appendChild(hint); }
  hint.textContent = "눌러서 고정";
  el.classList.add("tl-managed");
  el.classList.remove("tl-pinned");   // 새 알림은 고정을 풀고 새로 센다 (지난 글은 로그에 남아 있다)
  clearTimeout(el.__tlTimer);

  const close = () => { clearTimeout(el.__tlTimer); el.classList.remove("tl-pinned"); hide(el); };
  el.__tlTimer = setTimeout(close, toastDurationMs(msg));
  if (!el.__tlBound) {
    el.__tlBound = true;
    el.addEventListener("click", () => {
      const h = el.querySelector(":scope > .tl-hint");
      if (el.classList.contains("tl-pinned")) { el.__tlClose && el.__tlClose(); return; }
      clearTimeout(el.__tlTimer);
      el.classList.add("tl-pinned");
      if (h) h.textContent = "📌 고정됨 · 다시 누르면 닫힘";
    });
  }
  el.__tlClose = close;
  show(el);
}
