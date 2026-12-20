// ==========================================================================
// Swimmers - 데이터 사용량 모니터 (대진표 화면, 로그인 사용자)
//
// [모니터링 시작]부터 [모니터링 끝]까지 이 화면이 주고받은 데이터 양을 잰다.
//   - XHR · fetch (Firestore 실시간 상태·대진표·알림, whisper 확인 등): 받는 대로(progress) 본문 바이트를 더하고,
//     보낸 본문 크기도 더한다. Firestore 실시간 연결처럼 오래 열린 요청도 받는 동안 바로 늘어난다.
//   - 스크립트·스타일·그림·글꼴 등: 브라우저 자원 기록(PerformanceResourceTiming)의 전송 크기.
//     캐시에서 꺼낸 것은 0, 다른 사이트가 크기를 알려 주지 않으면 '크기 모름'으로 센다.
//   - 대진표가 사이트 틀(index.html) 안에 열려 있으면 바깥 틀의 통신도 함께 센다 (같은 사이트일 때).
// 어림값: 헤더·TLS 부가 바이트는 빠지고, fetch 는 압축을 푼 크기로 세어 조금 크게 나올 수 있다. localhost 통신은 합계에서 뺀다.
// 끝낸 기록은 이 기기에 최근 10개까지 남는다.
//
// live-schedule.js 가 createDataUsageMonitor({ miniHost }) 로 만든다. 위치는 마이크 자동 진행 패널 바로 위.
// ==========================================================================

import { askToStart } from "./mini-ask.js?v=20261220v39";
const HISTORY_KEY = "swimmers_data_usage_history_v1";
const PREFS_KEY = "swimmers_data_usage_prefs_v1";
const HISTORY_MAX = 10;
const LIVE_KEY = "swimmers_data_usage_live_v1";   // 재는 중인 값 (새 버전으로 새로고침돼도 이어서 잰다)
const RESUME_WINDOW_MS = 120000;                  // 마지막 저장이 2분 안이면 이어 가고, 더 오래됐으면 그때까지를 기록으로 남긴다
const SKIP_PERF_TYPES = new Set(["xmlhttprequest", "fetch", "beacon"]);   // 이것들은 XHR·fetch 감시로 센다

// 쓰임새(종류): 주소로 나눈다
const CATS = [
  { key: "info", label: "대회정보 다운로드", color: "#0284c7" },
  { key: "live", label: "실시간 데이터 수집", color: "#16a34a" },
  { key: "alert", label: "알림", color: "#f97316" },
  { key: "voice", label: "음성분석", color: "#a855f7" },
  { key: "etc", label: "기타(로그인 등)", color: "#94a3b8" }
];
const CAT_INDEX = Object.fromEntries(CATS.map((c, i) => [c.key, i]));

/** 이 컴퓨터 안의 주소 (localhost · 127.x · ::1 · *.localhost) */
function isLocalHost(hostname) {
  const h = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127\./.test(h);
}

/**
 * 요청 주소 → 종류
 *   음성분석: whisper 확인(Firestore REST 의 asr_ 문서) · 마이크 디버그 로그(/__debug/audio) · 부저 학습 녹음(/__lab/)
 *   알림: 푸시 보내기(cloudfunctions) · 브라우저 푸시 등록(FCM · firebaseinstallations)
 *   실시간 데이터 수집: Firestore 실시간 연결(진행 상태 · 호출 알림 문서 · 접속자 등)
 *   대회정보 다운로드: 사이트 파일(화면 · 스크립트 · 대진표 자료) · Firebase SDK · 대진표 문서(competition_brackets)
 *   기타: 로그인 등
 */
export function categorize(url, base) {
  let u;
  try { u = new URL(url, base); } catch (e) { return "etc"; }
  const host = u.host, p = u.pathname + u.search;
  if (isLocalHost(u.hostname)) return "local";   // 이 컴퓨터 안의 통신 (node server.js) — 밖으로 나가지 않아 합계에서 뺀다
  if (p.startsWith("/__debug/audio") || p.startsWith("/__lab/") || /asr_/.test(p)) return "voice";
  if (/cloudfunctions\.net$/.test(host) || /^fcm/.test(host) || host === "firebaseinstallations.googleapis.com") return "alert";
  if (host === "firestore.googleapis.com") return /competition_brackets/.test(p) ? "info" : "live";
  if (/identitytoolkit|securetoken|accounts\.google|apis\.google\.com|kakao|naver/.test(host)) return "etc";
  return "info";
}

function readJson(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
function writeJson(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
function esc(s) { return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

export function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
function formatDur(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
function hostOf(url, win) {
  try { return new URL(url, win.location.href).host || "(이 사이트)"; } catch (e) { return "(알 수 없음)"; }
}
/** 보내는 본문 크기 (문자열은 UTF-8 바이트) */
function bodySize(body) {
  if (body == null) return 0;
  try {
    if (typeof body === "string") return new TextEncoder().encode(body).length;
    if (body instanceof Blob) return body.size;
    if (body instanceof ArrayBuffer) return body.byteLength;
    if (ArrayBuffer.isView(body)) return body.byteLength;
    if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString()).length;
  } catch (e) {}
  return 0;   // FormData·스트림 등은 크기를 알 수 없어 뺀다
}

export function createDataUsageMonitor(o = {}) {
  const prefs = Object.assign({ collapsed: true, minimized: false }, readJson(PREFS_KEY) || {});
  const freshState = () => ({ rx: 0, tx: 0, req: 0, unknown: 0, hosts: new Map(), cats: CATS.map(() => ({ rx: 0, tx: 0, n: 0 })), secs: new Map(), local: { rx: 0, tx: 0, n: 0 } });
  const st = { on: false, startAt: 0, endAt: 0, last: null, ...freshState() };
  let panel = null, miniBtn = null, visible = false;
  let graphRange = prefs.graphRange || "min";   // min(최근 1분·초 단위) · hour(최근 1시간·분 단위) · all(전체)

  // ---- 세기 ----
  function add(url, win, rx, tx, newReq) {
    if (!st.on) return;
    rx = Math.max(0, rx || 0); tx = Math.max(0, tx || 0);
    const cat = categorize(url, win.location.href);
    if (cat === "local") {   // 밖으로 나가지 않는 통신: 따로 적어 두기만 하고 합계·그래프에는 넣지 않는다
      st.local.rx += rx; st.local.tx += tx; if (newReq) st.local.n++;
      return;
    }
    const host = hostOf(url, win);
    const ci = CAT_INDEX[cat] ?? CAT_INDEX.etc;
    st.rx += rx; st.tx += tx; if (newReq) st.req++;
    let h = st.hosts.get(host);
    if (!h) { h = { rx: 0, tx: 0, n: 0 }; st.hosts.set(host, h); }
    h.rx += rx; h.tx += tx; if (newReq) h.n++;
    const c = st.cats[ci];
    c.rx += rx; c.tx += tx; if (newReq) c.n++;
    // 그래프용: 측정 시작 뒤 몇 초째에 종류별로 얼마나
    if (rx + tx > 0) {
      const sec = Math.floor((Date.now() - st.startAt) / 1000);
      let b = st.secs.get(sec);
      if (!b) { b = new Float64Array(CATS.length); st.secs.set(sec, b); }
      b[ci] += rx + tx;
    }
  }

  // 한 창(window)의 XHR · fetch · 자원 기록에 감시를 붙인다 (한 번만)
  function hookWindow(win) {
    if (!win || win.__swimmersDataHooked) return;
    try { void win.location.href; } catch (e) { return; }   // 다른 사이트 틀이면 건너뜀
    win.__swimmersDataHooked = true;

    const XHR = win.XMLHttpRequest;
    if (XHR && XHR.prototype) {
      const open0 = XHR.prototype.open, send0 = XHR.prototype.send;
      XHR.prototype.open = function (method, url) {
        this.__duUrl = String(url);
        return open0.apply(this, arguments);
      };
      XHR.prototype.send = function (body) {
        const xhr = this, url = xhr.__duUrl || "";
        let seen = 0;
        add(url, win, 0, bodySize(body), true);
        const onProg = ev => {
          const loaded = ev && Number.isFinite(ev.loaded) ? ev.loaded : 0;
          if (loaded > seen) { add(url, win, loaded - seen, 0, false); seen = loaded; }
        };
        try {
          xhr.addEventListener("progress", onProg);
          xhr.addEventListener("loadend", onProg);
        } catch (e) {}
        return send0.apply(this, arguments);
      };
    }

    const fetch0 = win.fetch;
    if (typeof fetch0 === "function") {
      win.fetch = function (input, init) {
        const url = typeof input === "string" ? input : (input && input.url) || String(input);
        add(url, win, 0, bodySize(init && init.body), true);
        return fetch0.apply(this, arguments).then(res => {
          // 받은 본문 바이트: 복사본을 읽어 센다 (원본은 부른 쪽이 그대로 읽는다)
          if (st.on && res && res.body && typeof res.clone === "function") {
            try {
              const reader = res.clone().body.getReader();
              const pump = () => reader.read().then(({ done, value }) => {
                if (done) return;
                if (value) add(url, win, value.byteLength, 0, false);
                return pump();
              }).catch(() => {});
              pump();
            } catch (e) {}
          }
          return res;
        });
      };
    }

    if (typeof win.PerformanceObserver === "function") {
      try {
        const po = new win.PerformanceObserver(list => {
          for (const e of list.getEntries()) {
            if (SKIP_PERF_TYPES.has(e.initiatorType)) continue;
            const size = e.transferSize || 0;
            if (size > 0) add(e.name, win, size, 0, true);
            else if (!(e.encodedBodySize > 0) && st.on) { st.unknown++; add(e.name, win, 0, 0, true); }   // 캐시(0)가 아닌데 크기를 모름
            else add(e.name, win, 0, 0, true);   // 캐시에서 꺼냄 = 통신 0
          }
        });
        po.observe({ type: "resource", buffered: false });
      } catch (e) {}
    }
  }

  /** 페이지를 연 뒤 지금까지 (브라우저 기록 기준, 크기를 아는 것만 · 끝난 요청만) */
  function sincePageLoad() {
    let total = 0, unknown = 0;
    for (const win of targetWindows()) {
      try {
        const perf = win.performance;
        const nav = perf.getEntriesByType("navigation")[0];
        if (nav && categorize(nav.name, win.location.href) !== "local") total += nav.transferSize || 0;
        for (const e of perf.getEntriesByType("resource")) {
          if (categorize(e.name, win.location.href) === "local") continue;   // 이 컴퓨터 안의 통신은 빼고
          if (e.transferSize > 0) total += e.transferSize;
          else if (!(e.encodedBodySize > 0)) unknown++;
        }
      } catch (e) {}
    }
    return { total, unknown };
  }
  function targetWindows() {
    const wins = [window];
    try { if (window.parent && window.parent !== window) { void window.parent.location.href; wins.push(window.parent); } } catch (e) {}
    return wins;
  }

  // ---- 이어 재기: 재는 동안 5초마다 값을 저장해 두고, 새로고침 뒤 다시 읽어 이어 간다 ----
  function saveLive() {
    if (!st.on) return;
    writeJson(LIVE_KEY, {
      savedAt: Date.now(), startAt: st.startAt, rx: st.rx, tx: st.tx, req: st.req, unknown: st.unknown,
      hosts: [...st.hosts.entries()], cats: st.cats, local: st.local,
      secs: [...st.secs.entries()].slice(-4000).map(([k, v]) => [k, Array.from(v)])
    });
  }
  function restoreLive(j) {
    Object.assign(st, { startAt: j.startAt || Date.now(), rx: j.rx || 0, tx: j.tx || 0, req: j.req || 0, unknown: j.unknown || 0,
      hosts: new Map(j.hosts || []), local: j.local || { rx: 0, tx: 0, n: 0 },
      cats: CATS.map((c, i) => (j.cats && j.cats[i]) || { rx: 0, tx: 0, n: 0 }),
      secs: new Map((j.secs || []).map(([k, v]) => [k, Float64Array.from(v)])) });
  }
  let liveTimer = null;
  const saved = readJson(LIVE_KEY);
  let resumePending = false;
  if (saved && saved.startAt) {
    restoreLive(saved);
    if (Date.now() - (saved.savedAt || 0) < RESUME_WINDOW_MS) resumePending = true;
    else { st.on = true; stop("페이지 닫힘", saved.savedAt); }   // 오래 닫혀 있었다: 마지막 저장까지를 기록으로
  }

  // ---- 시작 · 끝 ----
  function start(resume = false) {
    if (st.on) return;
    targetWindows().forEach(hookWindow);
    if (resume) Object.assign(st, { on: true, endAt: 0, last: null });
    else Object.assign(st, { on: true, startAt: Date.now(), endAt: 0, last: null, ...freshState() });
    saveLive();
    clearInterval(liveTimer);
    liveTimer = setInterval(saveLive, 5000);
    render();
  }
  function stop(reason = "", endAt = Date.now()) {
    if (!st.on) return;
    st.on = false;
    clearInterval(liveTimer);
    try { localStorage.removeItem(LIVE_KEY); } catch (e) {}
    st.endAt = endAt;
    const durMs = st.endAt - st.startAt;
    const rec = {
      at: new Date(st.startAt).toISOString(), durMs, rx: st.rx, tx: st.tx, req: st.req, unknown: st.unknown,
      comp: o.compId || "", reason,
      cats: CATS.map((c, i) => ({ key: c.key, rx: st.cats[i].rx, tx: st.cats[i].tx, n: st.cats[i].n })),
      local: { ...st.local },
      hosts: [...st.hosts.entries()].sort((a, b) => (b[1].rx + b[1].tx) - (a[1].rx + a[1].tx)).slice(0, 6)
        .map(([host, h]) => ({ host, rx: h.rx, tx: h.tx, n: h.n }))
    };
    st.last = rec;
    const hist = readJson(HISTORY_KEY) || [];
    hist.unshift(rec);
    writeJson(HISTORY_KEY, hist.slice(0, HISTORY_MAX));
    render();
    return rec;
  }
  // 측정 중에 페이지를 닫거나 새로고침하면 값을 저장해 둔다 → 2분 안에 다시 열리면(새 버전 등) 이어서 재고,
  // 그보다 늦게 열리면 저장해 둔 데까지를 기록으로 남긴다
  window.addEventListener("pagehide", () => { if (st.on) saveLive(); });

  // ---- 화면 ----
  function perHour(bytes, ms) { return ms > 5000 ? bytes / ms * 3600000 : 0; }

  const RANGES = { min: { label: "분", span: 60, bucket: 1, unit: "초" }, hour: { label: "시", span: 3600, bucket: 60, unit: "분" }, all: { label: "모두" } };

  /** 사용량 그래프: 세로 = 칸마다 쓴 양(종류별로 쌓음), 가로 = 시간 */
  function drawGraph(cv) {
    if (!cv) return;
    const g = cv.getContext("2d");
    const W = cv.width, H = cv.height, TOP = 14, BOT = 16, PH = H - TOP - BOT;
    g.clearRect(0, 0, W, H);
    g.fillStyle = "#f8fafc"; g.fillRect(0, 0, W, H);
    const endMs = st.on ? Date.now() : (st.endAt || Date.now());
    if (!st.startAt) { g.fillStyle = "#94a3b8"; g.font = "12px sans-serif"; g.fillText("모니터링을 시작하면 그래프가 그려집니다.", 8, H / 2); return; }
    const nowSec = Math.max(0, Math.floor((endMs - st.startAt) / 1000));
    let span, bucket, startSec, unit;
    if (graphRange === "all") {
      span = Math.max(60, nowSec + 1);
      bucket = Math.max(1, Math.ceil(span / 60));
      startSec = 0;
      unit = bucket === 1 ? "초" : bucket % 60 === 0 ? `${bucket / 60}분` : `${bucket}초`;
    } else {
      ({ span, bucket, unit } = RANGES[graphRange]);
      startSec = nowSec - span + 1;
    }
    const nb = Math.ceil(span / bucket);
    const bars = Array.from({ length: nb }, () => new Float64Array(CATS.length));
    for (const [sec, arr] of st.secs) {
      if (sec < startSec || sec > nowSec) continue;
      const k = Math.floor((sec - startSec) / bucket);
      if (k >= 0 && k < nb) for (let i = 0; i < CATS.length; i++) bars[k][i] += arr[i];
    }
    let max = 0;
    for (const b of bars) { let s = 0; for (const v of b) s += v; if (s > max) max = s; }
    // 눈금
    g.strokeStyle = "#e2e8f0"; g.lineWidth = 1;
    [0, 0.5, 1].forEach(f => { const y = Math.round(TOP + PH - f * PH) + 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); });
    const bw = W / nb;
    if (max > 0) {
      bars.forEach((b, k) => {
        let y = TOP + PH;
        for (let i = 0; i < CATS.length; i++) {
          if (!b[i]) continue;
          const h = b[i] / max * PH;
          g.fillStyle = CATS[i].color;
          g.fillRect(k * bw + (bw > 3 ? 0.5 : 0), y - h, Math.max(1, bw - (bw > 3 ? 1 : 0)), h);
          y -= h;
        }
      });
    }
    g.fillStyle = "#475569"; g.font = "10.5px sans-serif";
    g.fillText(`최대 ${formatBytes(max)} / ${unit}`, 4, 10);
    const leftLabel = graphRange === "all" ? "시작" : graphRange === "min" ? "1분 전" : "1시간 전";
    const rightLabel = st.on ? "지금" : `끝 (${formatDur(endMs - st.startAt)})`;
    g.fillText(leftLabel, 4, H - 4);
    const rw = g.measureText(rightLabel).width;
    g.fillText(rightLabel, W - rw - 4, H - 4);
  }

  function catRows(cats) {
    const total = cats.reduce((s, c) => s + c.rx + c.tx, 0);
    return CATS.map((c, i) => {
      const x = cats[i] || { rx: 0, tx: 0, n: 0 };
      const sum = x.rx + x.tx;
      const pct = total > 0 ? Math.round(sum / total * 100) : 0;
      return `<li><i style="background:${c.color}"></i><span class="du-cat-name">${c.label}</span><b>${formatBytes(sum)}</b><span class="du-cat-pct">${pct}%</span><span class="du-cat-n">요청 ${x.n}</span></li>`;
    }).join("");
  }
  function hostRows(entries) {
    return entries.map(h => `<li><b>${esc(h.host)}</b> 받음 ${formatBytes(h.rx)} · 보냄 ${formatBytes(h.tx)} · 요청 ${h.n}</li>`).join("");
  }
  function render() {
    if (!panel) return;
    const stateEl = panel.querySelector(".du-state");
    const now = Date.now();
    const durMs = st.on ? now - st.startAt : (st.last ? st.last.durMs : 0);
    if (stateEl) {
      stateEl.textContent = st.on ? `측정 중 ${formatDur(durMs)}` : "꺼짐 ▶";
      stateEl.classList.toggle("is-off", !st.on);
      stateEl.title = st.on ? "" : "누르면 바로 측정을 시작합니다";
    }
    panel.querySelector(".du-head").style.background = st.on ? "#15803d" : "#0f172a";
    updateMiniBtn();
    const body = panel.querySelector(".du-body");
    if (!body || panel.classList.contains("is-collapsed")) return;
    const cur = st.on ? { rx: st.rx, tx: st.tx, req: st.req, unknown: st.unknown, cats: st.cats, local: st.local,
      hosts: [...st.hosts.entries()].sort((a, b) => (b[1].rx + b[1].tx) - (a[1].rx + a[1].tx)).slice(0, 6).map(([host, h]) => ({ host, ...h })) } : st.last;
    const since = sincePageLoad();
    const hist = readJson(HISTORY_KEY) || [];
    const totalNow = cur ? cur.rx + cur.tx : 0;
    body.innerHTML = `
      <div class="du-row"><button type="button" data-du="toggle" class="du-btn ${st.on ? "is-on" : ""}">${st.on ? "■ 모니터링 끝" : "▶ 모니터링 시작"}</button>
        <span class="du-small">${st.on ? "끝을 누르면 이 기록이 저장됩니다" : (st.last ? "방금 끝난 측정 결과" : "시작부터 끝까지 주고받은 양을 잽니다")}</span></div>
      ${cur ? `
      <div class="du-big"><span>합계 <b>${formatBytes(totalNow)}</b></span><span>받음 ${formatBytes(cur.rx)}</span><span>보냄 ${formatBytes(cur.tx)}</span></div>
      <div class="du-row du-small">경과 ${formatDur(durMs)} · 요청 ${cur.req}개 · 1시간이면 약 <b>${formatBytes(perHour(totalNow, durMs))}</b>${cur.unknown ? ` · 크기 모름 ${cur.unknown}개` : ""}</div>
      ${cur.cats ? `<ul class="du-cats">${catRows(cur.cats)}</ul>` : ""}
      ${cur.local && cur.local.n ? `<div class="du-row du-small du-local">로컬(이 컴퓨터 안 · 외부 아님, 합계 제외): ${formatBytes(cur.local.rx + cur.local.tx)} · 요청 ${cur.local.n}</div>` : ""}
      <div class="du-graph-bar"><span class="du-small"><b>사용량 그래프</b></span>
        <span class="du-range">${Object.entries(RANGES).map(([k, r]) => `<button type="button" data-du="range" data-range="${k}" class="${graphRange === k ? "is-active" : ""}">${r.label}</button>`).join("")}</span></div>
      <canvas class="du-graph" width="360" height="120"></canvas>
      <details class="du-hosts-wrap"><summary class="du-small">주소별 자세히</summary>${cur.hosts && cur.hosts.length ? `<ul class="du-hosts">${hostRows(cur.hosts)}</ul>` : ""}</details>` : ""}
      <div class="du-row du-small du-since">페이지를 연 뒤 지금까지(브라우저 기록, 끝난 요청만): 약 <b>${formatBytes(since.total)}</b>${since.unknown ? ` · 크기 모름 ${since.unknown}개` : ""}</div>
      ${hist.length ? `<div class="du-small du-hist-title">지난 기록 (이 기기 · 최근 ${Math.min(hist.length, 5)}개)</div>
      <ol class="du-hist">${hist.slice(0, 5).map(h => `<li>${esc(new Date(h.at).toLocaleString())} · ${formatDur(h.durMs)} · <b>${formatBytes(h.rx + h.tx)}</b> (1시간 약 ${formatBytes(perHour(h.rx + h.tx, h.durMs))})${h.reason ? ` · ${esc(h.reason)}` : ""}</li>`).join("")}</ol>` : ""}
      <div class="du-small du-note">어림값입니다: 헤더·암호화 부가분은 빠지고, 압축되어 오는 fetch 자료는 푼 크기로 세어 조금 크게 나올 수 있습니다. 크롬 음성 인식은 브라우저가 직접 주고받아 음성분석에 들어가지 않습니다. whisper 확인은 한 번에 약 1MB(46.5초 녹음)를 올립니다. Firestore 로 주고받는 호출 알림 문서는 실시간 데이터에 들어갑니다.</div>`;
    const det = body.querySelector(".du-hosts-wrap");
    if (det) { det.open = hostsOpen; det.addEventListener("toggle", () => { hostsOpen = det.open; }); }
    drawGraph(body.querySelector(".du-graph"));
  }
  let hostsOpen = false;

  function updateMiniBtn() {
    if (!miniBtn) return;
    miniBtn.classList.toggle("is-on", st.on);
    miniBtn.title = `${st.on ? `데이터 측정 중 · ${formatBytes(st.rx + st.tx)}` : "데이터 사용량 꺼짐"} · 누르면 패널 열기`;
    miniBtn.setAttribute("aria-label", miniBtn.title);
  }
  function applyMinimized() {
    if (!panel) return;
    panel.classList.toggle("is-minimized", Boolean(prefs.minimized));
    if (miniBtn) miniBtn.classList.toggle("is-shown", Boolean(prefs.minimized) && visible);
    reposition();
    render();
  }
  function savePrefs() { writeJson(PREFS_KEY, prefs); }

  // 마이크 자동 진행 패널(#audioAssistPanel) 바로 위에 놓는다
  function reposition() {
    if (!panel) return;
    const mic = document.getElementById("audioAssistPanel");
    let bottom = 10;
    if (mic) {
      const cs = getComputedStyle(mic);
      if (cs.display !== "none" && mic.offsetHeight > 0) bottom = 10 + mic.offsetHeight + 8;
    }
    panel.style.bottom = `${bottom}px`;
    panel.style.maxHeight = `calc(100vh - ${bottom + 10}px)`;
  }

  function mount() {
    if (panel) return;
    // 패널이 뜰 때부터 감시를 붙여 둔다 (세는 것은 [모니터링 시작] 뒤부터) — 시작 전에 열린 실시간 연결도 놓치지 않게
    targetWindows().forEach(hookWindow);
    const style = document.createElement("style");
    style.textContent = `
      #dataUsagePanel{position:fixed;left:10px;bottom:10px;z-index:9001;width:min(380px,calc(100vw - 20px));background:#fff;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 28px rgba(15,23,42,.18);font-size:12.5px;color:#0f172a;overflow-y:auto}
      #dataUsagePanel .du-head{display:flex;align-items:center;justify-content:space-between;padding:7px 10px;background:#0f172a;color:#fff;border-radius:12px 12px 0 0;cursor:pointer;font-weight:800}
      #dataUsagePanel.is-collapsed .du-head{border-radius:12px}
      #dataUsagePanel .du-state.is-off{border:1px solid rgba(255,255,255,.45);border-radius:999px;padding:1px 8px;background:rgba(255,255,255,.12);cursor:pointer}
      #dataUsagePanel.is-collapsed .du-body{display:none}
      #dataUsagePanel.is-minimized{display:none !important}
      #dataUsagePanel .du-head-right{display:inline-flex;align-items:center;gap:8px}
      #dataUsagePanel .du-min{border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;border-radius:6px;width:24px;height:22px;padding:0;font-weight:900;line-height:1;cursor:pointer}
      #dataUsagePanel .du-body{padding:8px 10px}
      #dataUsagePanel .du-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
      #dataUsagePanel .du-small{font-size:12px;color:#334155}
      #dataUsagePanel .du-btn{border:1px solid #0284c7;background:#0284c7;color:#fff;border-radius:8px;padding:5px 12px;font-weight:800;cursor:pointer}
      #dataUsagePanel .du-btn.is-on{background:#dc2626;border-color:#dc2626}
      #dataUsagePanel .du-big{display:flex;gap:10px;flex-wrap:wrap;align-items:baseline;background:#f1f5f9;border-radius:8px;padding:6px 8px;margin-bottom:6px;font-size:12px;color:#334155}
      #dataUsagePanel .du-big b{font-size:16px;color:#0f172a}
      #dataUsagePanel .du-hosts,#dataUsagePanel .du-hist{margin:0 0 6px;padding-left:16px;font-size:11.5px;line-height:1.5;color:#334155}
      #dataUsagePanel .du-hist-title{font-weight:800;margin-top:4px}
      #dataUsagePanel .du-since{background:#f8fafc;border-radius:6px;padding:4px 6px}
      #dataUsagePanel .du-note{color:#94a3b8;font-size:11px}
      #dataUsagePanel .du-local{color:#64748b;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:6px;padding:3px 6px}
      #dataUsagePanel .du-cats{list-style:none;margin:0 0 6px;padding:0;font-size:12px;color:#334155}
      #dataUsagePanel .du-cats li{display:flex;align-items:center;gap:6px;padding:2px 0}
      #dataUsagePanel .du-cats i{width:10px;height:10px;border-radius:3px;flex-shrink:0}
      #dataUsagePanel .du-cat-name{flex:1}
      #dataUsagePanel .du-cat-pct{width:34px;text-align:right;color:#64748b}
      #dataUsagePanel .du-cat-n{width:56px;text-align:right;color:#94a3b8;font-size:11px}
      #dataUsagePanel .du-graph-bar{display:flex;align-items:center;justify-content:space-between;margin:4px 0}
      #dataUsagePanel .du-range{display:inline-flex;border:1px solid #cbd5e1;border-radius:7px;overflow:hidden}
      #dataUsagePanel .du-range button{border:0;background:#fff;padding:3px 10px;font-size:11.5px;font-weight:800;color:#475569;cursor:pointer}
      #dataUsagePanel .du-range button+button{border-left:1px solid #cbd5e1}
      #dataUsagePanel .du-range button.is-active{background:#0f172a;color:#fff}
      #dataUsagePanel canvas.du-graph{display:block;width:100%;border:1px solid #e2e8f0;border-radius:6px;margin-bottom:6px}
      #dataUsagePanel .du-hosts-wrap summary{cursor:pointer;margin-bottom:4px}
      #dataUsageMiniBtn{position:relative;display:none}
      #dataUsageMiniBtn.is-shown{display:inline-flex}
      #dataUsageMiniBtn.is-on{background:#15803d;border-color:#4ade80;color:#fff}
      #dataUsageMiniBtn.is-on::after{content:'';position:absolute;top:-3px;right:-3px;width:8px;height:8px;border-radius:50%;background:#4ade80;box-shadow:0 0 6px #4ade80;animation:duMiniPulse 1.4s ease-in-out infinite}
      @keyframes duMiniPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(.7)}}`;
    document.head.appendChild(style);

    panel = document.createElement("div");
    panel.id = "dataUsagePanel";
    panel.className = prefs.collapsed ? "is-collapsed" : "";
    panel.innerHTML = `<div class="du-head" data-du="collapse"><span>📶 데이터 사용량</span><span class="du-head-right"><span class="du-state">꺼짐</span><button type="button" class="du-min" data-du="minimize" title="작게 표시 (대진표 위 아이콘으로)" aria-label="데이터 사용량 패널 작게 표시">–</button></span></div><div class="du-body"></div>`;
    document.body.appendChild(panel);

    miniBtn = document.createElement("button");
    miniBtn.type = "button";
    miniBtn.id = "dataUsageMiniBtn";
    miniBtn.className = "ctrl-icon-btn";
    miniBtn.innerHTML = `<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" y1="20" x2="6" y2="14"/><line x1="12" y1="20" x2="12" y2="9"/><line x1="18" y1="20" x2="18" y2="4"/></svg>`;
    // 켜져 있으면 패널을 연다. 꺼져 있으면 "켤까요?" 묻고 [켜기]면 작게 둔 채 바로 켠다
    const openPanel = () => { prefs.minimized = false; savePrefs(); applyMinimized(); };
    miniBtn.addEventListener("click", () => {
      if (st.on) { openPanel(); return; }
      askToStart(miniBtn, { question: "데이터 사용량 측정을 켤까요?", startLabel: "📶 켜기", onStart: () => start(), onOpen: openPanel });
    });
    if (o.miniHost) o.miniHost.insertBefore(miniBtn, o.miniHost.firstChild);

    panel.addEventListener("click", ev => {
      // 머리의 '꺼짐 ▶' 을 누르면 펼치기 대신 바로 켠다
      if (!st.on && ev.target.closest(".du-state")) { ev.stopPropagation(); start(); return; }
      const el = ev.target.closest("[data-du]");
      if (!el) return;
      const a = el.getAttribute("data-du");
      if (a === "minimize") { prefs.minimized = true; savePrefs(); applyMinimized(); }
      else if (a === "collapse") { panel.classList.toggle("is-collapsed"); prefs.collapsed = panel.classList.contains("is-collapsed"); savePrefs(); render(); reposition(); }
      else if (a === "toggle") { st.on ? stop() : start(); }
      else if (a === "range") { graphRange = el.getAttribute("data-range") || "min"; prefs.graphRange = graphRange; savePrefs(); render(); }
    });
    // 숫자·위치는 1초마다 새로 (마이크 패널을 펼치거나 접으면 그 위로 따라 움직인다)
    setInterval(() => { reposition(); if (st.on || !panel.classList.contains("is-collapsed")) render(); }, 1000);
    applyMinimized();
  }

  function setVisible(v) {
    visible = Boolean(v);
    if (v) mount();
    if (panel) panel.style.display = v ? "" : "none";
    if (!v && st.on) stop("로그아웃");
    if (v && resumePending && !st.on) { resumePending = false; start(true); }
    applyMinimized();
  }

  return { setVisible, start, stop, get state() { return st; } };
}
