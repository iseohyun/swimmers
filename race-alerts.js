// ==========================================================================
// 예상 알림 시각 (설정 > 알림 설정 · 대진표 서랍이 함께 쓴다)
//
//   운영진은 내 경기보다 N경기 앞 경기가 시작될 때 호출한다 (기본 7경기 전).
//   호출 시각 = (내 경기 순서 - N) 번째 경기의 예상(또는 실제) 시작 시각
//   알림 시각 = 호출 시각 - 호출지 대기시간(기본 10분) - 호출지까지 이동시간(기본 10분)
//
//   알림 대상은 여러 개 고를 수 있다: 개인 알림(내 이름) · 팀 알림(우리 팀 선수)
//   값은 이 기기 localStorage 에 둔다. 대진표가 열려 있으면 알림 시각에 소리·진동·시스템 알림을 띄운다.
// 의존: 없음 (경기 목록·예상 시각은 부르는 쪽이 calculateScheduleEstimates 결과로 넘긴다)
// ==========================================================================

export const RACE_ALERT_PREFS_KEY = "swimmers_race_alert_prefs_v1";
export const RACE_ALERT_DEFAULTS = Object.freeze({
  callBefore: 7,     // 운영진 호출: 몇 경기 전
  travelMin: 10,     // 호출지까지 이동시간 (분)
  waitMin: 10,       // 호출지 대기시간 (분) — 호출되기 이만큼 전에 도착
  personal: true,    // 개인 알림 (내 이름)
  team: true,        // 팀 알림 (우리 팀 선수)
  photo: true        // 사진 알림 (트레이스한 선수 경기 바로 앞 경기가 시작되면 "사진 찍을 준비")
});
const FIRED_KEY = "swimmers_race_alert_fired_v1";
const DRAWER_KEY = "swimmers_race_alert_drawer_closed_v1";

export function getRaceAlertPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(RACE_ALERT_PREFS_KEY) || "{}");
    const p = { ...RACE_ALERT_DEFAULTS, ...(saved && typeof saved === "object" ? saved : {}) };
    p.callBefore = clampInt(p.callBefore, 0, 40, RACE_ALERT_DEFAULTS.callBefore);
    p.travelMin = clampInt(p.travelMin, 0, 120, RACE_ALERT_DEFAULTS.travelMin);
    p.waitMin = clampInt(p.waitMin, 0, 120, RACE_ALERT_DEFAULTS.waitMin);
    p.personal = Boolean(p.personal);
    p.team = Boolean(p.team);
    p.photo = p.photo !== false;
    return p;
  } catch (e) {
    return { ...RACE_ALERT_DEFAULTS };
  }
}

export function saveRaceAlertPrefs(patch) {
  const next = { ...getRaceAlertPrefs(), ...(patch || {}) };
  const raw = JSON.stringify(next);
  try { localStorage.setItem(RACE_ALERT_PREFS_KEY, raw); } catch (e) {}
  // 같은 창의 대진표 iframe 에도 알린다 (storage 이벤트는 다른 문서에만 간다)
  try {
    if (window.top && window.top !== window) window.top.dispatchEvent(new StorageEvent("storage", { key: RACE_ALERT_PREFS_KEY, newValue: raw }));
  } catch (e) {}
  return getRaceAlertPrefs();
}

function clampInt(v, lo, hi, dflt) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

function isIndividual(team) {
  const t = String(team || "").trim();
  return !t || t === "개인" || t === "개인출전";
}

function toDate(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d) ? null : d;
}

/**
 * 앞으로 있을 알림 목록 (알림 시각이 이른 것부터)
 * @param o.races       calculateScheduleEstimates(...).races (경기 순서대로, state · estimated_start_time · lanes)
 * @param o.myName      내 이름
 * @param o.teamEntries 우리 팀 설정 (팀 이름 또는 선수 이름 목록)
 * @param o.prefs       getRaceAlertPrefs()
 */
export function computeRaceAlerts({ races, myName, teamEntries, prefs }) {
  const p = prefs || getRaceAlertPrefs();
  const me = String(myName || "").trim();
  const teamSet = new Set((teamEntries || []).map(s => String(s || "").trim()).filter(Boolean));
  const list = Array.isArray(races) ? races : [];
  const out = [];
  list.forEach((race, i) => {
    if (!race || race.state === "finished" || race.state === "running" || race.state === "paused") return;
    const lanes = Array.isArray(race.lanes) ? race.lanes : [];
    const mine = [], team = [];
    for (const l of lanes) {
      const names = [l.name, ...(Array.isArray(l.relaySwimmers) ? l.relaySwimmers : [])].map(s => String(s || "").trim()).filter(Boolean);
      if (me && names.includes(me)) { mine.push({ lane: l.lane, name: me }); continue; }
      const isTeam = (!isIndividual(l.team) && teamSet.has(String(l.team).trim())) || names.some(n => teamSet.has(n));
      if (isTeam) team.push({ lane: l.lane, name: l.name || l.team || "" });
    }
    const kinds = [];
    if (p.personal && mine.length) kinds.push("personal");
    if (p.team && team.length) kinds.push("team");
    if (!kinds.length) return;

    const raceAt = toDate(race.estimated_start_time);
    const callRace = list[Math.max(0, i - p.callBefore)];
    const callAt = toDate(callRace && (callRace.actual_started_at || callRace.estimated_start_time));
    if (!raceAt || !callAt) return;
    const called = Boolean(callRace && callRace.state && callRace.state !== "waiting");
    const alertAt = new Date(callAt.getTime() - (p.waitMin + p.travelMin) * 60000);
    out.push({
      id: `${race.race_index}`,
      matchNo: race.primary_match_no || String(race.race_index),
      title: race.title || "",
      kinds,
      mine: kinds.includes("personal") ? mine : [],
      team: kinds.includes("team") ? team : [],
      raceAt, callAt, alertAt, called,
      callMatchNo: callRace ? (callRace.primary_match_no || String(callRace.race_index)) : ""
    });
  });
  out.sort((a, b) => a.alertAt - b.alertAt);
  return out;
}

// ---- 사진 알림 (트레이스한 선수) ----
//   관람 중 사진 찍어 주기: 트레이스한 선수 경기의 '바로 앞 경기'가 시작되면 알린다 → 그 경기 동안 자리를 잡는다.
//   내 경기는 내가 헤엄치므로 넣지 않는다. 트레이스 목록은 대진표 검색에서 만든다 (이 기기에만 저장).
export function getTracedNames(compId) {
  try {
    const a = JSON.parse(localStorage.getItem(`swimmers_trace_names_v1_${compId}`) || "[]");
    return Array.isArray(a) ? a.map(x => String(x || "").trim()).filter(Boolean) : [];
  } catch (e) { return []; }
}

/**
 * @returns [{ id, matchNo, title, who:[{name,lane}], prevMatchNo, alertAt(앞 경기 시작), raceAt, prevStarted }]
 */
export function computePhotoAlerts({ races, tracedNames, myName }) {
  const me = String(myName || "").trim();
  const traced = new Set((tracedNames || []).map(s => String(s || "").trim()).filter(n => n && n !== me));
  const list = Array.isArray(races) ? races : [];
  if (!traced.size) return [];
  const out = [];
  list.forEach((race, i) => {
    if (!race || i === 0 || race.state === "finished" || race.state === "running" || race.state === "paused") return;
    const lanes = Array.isArray(race.lanes) ? race.lanes : [];
    const who = [];
    for (const l of lanes) {
      const names = [l.name, ...(Array.isArray(l.relaySwimmers) ? l.relaySwimmers : [])].map(s => String(s || "").trim()).filter(Boolean);
      if (me && names.includes(me)) continue;
      const hit = names.find(n => traced.has(n));
      if (hit) who.push({ lane: l.lane, name: hit });
    }
    if (!who.length) return;
    const prev = list[i - 1];
    const alertAt = toDate(prev && (prev.actual_started_at || prev.estimated_start_time));
    const raceAt = toDate(race.estimated_start_time);
    if (!alertAt) return;
    out.push({
      id: `photo:${race.race_index}`,
      matchNo: race.primary_match_no || String(race.race_index),
      title: race.title || "",
      who, alertAt, raceAt,
      prevMatchNo: prev ? (prev.primary_match_no || String(prev.race_index)) : "",
      prevStarted: Boolean(prev && prev.state && prev.state !== "waiting")
    });
  });
  out.sort((a, b) => a.alertAt - b.alertAt);
  return out;
}

export function photoRowHtml(a, now = new Date(), compact = false) {
  const who = a.who.map(x => `<b>${esc(x.name)}</b>${x.lane ? `(${esc(x.lane)}레인)` : ""}`).join(", ");
  const ready = a.prevStarted;
  return `<div class="ra-row" style="display:flex;align-items:center;gap:8px;padding:${compact ? "4px 0" : "9px 2px"};${compact ? "" : "border-bottom:1px solid #f1f5f9;"}font-size:${compact ? "12px" : "13px"};line-height:1.4;">
    <span style="flex:0 0 auto;min-width:${compact ? "74px" : "92px"};font-weight:900;color:${ready ? "#7c3aed" : "#0f172a"};font-variant-numeric:tabular-nums;">📸 ${fmtHM(a.alertAt)}<span style="display:block;font-size:10.5px;font-weight:700;color:${ready ? "#7c3aed" : "#64748b"};">${ready ? "지금 준비" : fmtUntil(a.alertAt, now)}</span></span>
    <span style="flex:1 1 auto;min-width:0;overflow:hidden;${compact ? "white-space:nowrap;text-overflow:ellipsis;" : ""}">
      <span style="background:#ede9fe;color:#6d28d9;border-radius:5px;padding:0 5px;font-size:10.5px;font-weight:800;">사진</span> <b>${esc(a.matchNo)}</b> ${esc(a.title.replace(/ 결승$/, ""))}
      <span style="display:block;color:#475569;${compact ? "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" : ""}">${who} · 앞 경기 ${esc(a.prevMatchNo)} 시작 때 알림 · 경기 ${fmtHM(a.raceAt)}</span>
    </span>
  </div>`;
}

/** 앞 경기가 시작된 사진 알림을 한 번씩만 울린다 (앞 경기 시작 10분 넘게 지난 것은 울리지 않음) */
export function firePhotoAlerts(photos, compId, fire, now = new Date()) {
  const fired = readFired();
  let changed = false;
  for (const a of photos) {
    const key = `${compId}:${a.id}`;
    if (fired[key] || !a.prevStarted) continue;
    if (now - a.alertAt > 10 * 60000) continue;
    fired[key] = now.getTime();
    changed = true;
    try { fire(a); } catch (e) {}
  }
  if (changed) { try { localStorage.setItem(FIRED_KEY, JSON.stringify(fired)); } catch (e) {} }
}

export function fmtHM(d) {
  if (!d) return "-";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** "12분 뒤" · "지금 출발" · "3분 지남" */
export function fmtUntil(d, now = new Date()) {
  const m = Math.round((d - now) / 60000);
  if (m > 59) return `${Math.floor(m / 60)}시간 ${m % 60}분 뒤`;
  if (m > 0) return `${m}분 뒤`;
  if (m === 0) return "지금 출발";
  return `${-m}분 지남`;
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** 알림 한 줄 (설정 화면·서랍 공용) */
export function alertRowHtml(a, now = new Date(), compact = false) {
  const who = [
    ...a.mine.map(x => `<b>${esc(x.name)}</b>${x.lane ? `(${esc(x.lane)}레인)` : ""}`),
    ...a.team.slice(0, compact ? 2 : 8).map(x => `${esc(x.name)}${x.lane ? `(${esc(x.lane)})` : ""}`)
  ].join(", ") + (compact && a.team.length > 2 ? ` 외 ${a.team.length - 2}명` : "");
  const tag = a.kinds.map(k => k === "personal"
    ? '<span style="background:#fef3c7;color:#92400e;border-radius:5px;padding:0 5px;font-size:10.5px;font-weight:800;">개인</span>'
    : '<span style="background:#dbeafe;color:#1e40af;border-radius:5px;padding:0 5px;font-size:10.5px;font-weight:800;">팀</span>').join(" ");
  const late = a.alertAt <= now;
  return `<div class="ra-row" style="display:flex;align-items:center;gap:8px;padding:${compact ? "4px 0" : "9px 2px"};${compact ? "" : "border-bottom:1px solid #f1f5f9;"}font-size:${compact ? "12px" : "13px"};line-height:1.4;">
    <span style="flex:0 0 auto;min-width:${compact ? "74px" : "92px"};font-weight:900;color:${late ? "#dc2626" : "#0f172a"};font-variant-numeric:tabular-nums;">🔔 ${fmtHM(a.alertAt)}<span style="display:block;font-size:10.5px;font-weight:700;color:${late ? "#dc2626" : "#64748b"};">${a.called ? "이미 호출됨" : fmtUntil(a.alertAt, now)}</span></span>
    <span style="flex:1 1 auto;min-width:0;overflow:hidden;${compact ? "white-space:nowrap;text-overflow:ellipsis;" : ""}">
      ${tag} <b>${esc(a.matchNo)}</b> ${esc(a.title.replace(/ 결승$/, ""))}
      <span style="display:block;color:#475569;${compact ? "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" : ""}">${who} · 호출 ${fmtHM(a.callAt)} · 경기 ${fmtHM(a.raceAt)}</span>
    </span>
  </div>`;
}

// ---- 알림 울리기 (대진표가 열려 있을 때) ----
function readFired() {
  try { return JSON.parse(localStorage.getItem(FIRED_KEY) || "{}") || {}; } catch (e) { return {}; }
}

/**
 * 알림 시각이 된 것을 한 번씩만 울린다. 하루 지난 기록은 지운다.
 * @param fire(a) 소리·진동·시스템 알림을 띄우는 함수
 */
export function fireDueAlerts(alerts, compId, fire, now = new Date()) {
  const fired = readFired();
  let changed = false;
  for (const k of Object.keys(fired)) if (now - fired[k] > 86400000) { delete fired[k]; changed = true; }
  for (const a of alerts) {
    const key = `${compId}:${a.id}`;
    if (fired[key]) continue;
    // 알림 시각이 지났고, 아직 경기 시작 전이며, 너무 오래(30분) 지난 것은 울리지 않는다
    if (a.alertAt <= now && now - a.alertAt < 30 * 60000 && a.raceAt > now) {
      fired[key] = now.getTime();
      changed = true;
      try { fire(a); } catch (e) {}
    }
  }
  if (changed) { try { localStorage.setItem(FIRED_KEY, JSON.stringify(fired)); } catch (e) {} }
}

// ---- 대진표 서랍 ----
/**
 * 상단 패널(card) 아래에 예상 알림 서랍을 붙인다. 닫으면 헤더(miniHost)의 데이터 아이콘 옆 🔔 로 다시 연다.
 * @returns { update(alerts) }
 */
export function createAlertDrawer({ card, miniHost, onOpenSettings }) {
  let closed = false;
  try { closed = localStorage.getItem(DRAWER_KEY) === "1"; } catch (e) {}
  const style = document.createElement("style");
  style.textContent = `
    .ra-drawer{margin-top:8px;background:#fff;border-radius:10px;padding:6px 10px 4px;color:#0f172a;overflow:hidden;max-height:200px;transition:max-height .25s ease,opacity .2s ease,margin .25s ease,padding .25s ease}
    .ra-drawer.is-closed{max-height:0;opacity:0;margin-top:0;padding-top:0;padding-bottom:0}
    .ra-drawer-head{display:flex;align-items:center;gap:6px;font-size:11.5px;font-weight:800;color:#475569}
    .ra-drawer-head .ra-t{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ra-drawer-head button{flex:0 0 auto;white-space:nowrap;border:1px solid #cbd5e1;background:#fff;border-radius:6px;font-size:11px;font-weight:800;color:#334155;padding:2px 7px;cursor:pointer}
    .ra-drawer-list{max-height:132px;overflow-y:auto}
    .ra-drawer hr.ra-sep{border:0;border-top:1px dashed #cbd5e1;margin:4px 0}
    .ra-drawer .ra-sub{font-size:11px;font-weight:800;color:#6d28d9;padding-top:2px}
    #raceAlertMiniBtn{position:relative;display:none}
    #raceAlertMiniBtn.is-shown{display:inline-flex}
    #raceAlertMiniBtn .ra-dot{position:absolute;top:-3px;right:-3px;min-width:14px;height:14px;border-radius:7px;background:#f97316;color:#fff;font-size:9.5px;font-weight:900;line-height:14px;text-align:center;padding:0 3px}`;
  document.head.appendChild(style);

  const drawer = document.createElement("div");
  drawer.className = "ra-drawer";
  drawer.id = "raceAlertDrawer";
  card.appendChild(drawer);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "raceAlertMiniBtn";
  btn.className = "ctrl-icon-btn";
  btn.title = "예상 알림 시각 보기";
  btn.setAttribute("aria-label", "예상 알림 시각 보기");
  btn.innerHTML = `<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg><span class="ra-dot"></span>`;
  if (miniHost) {
    const data = miniHost.querySelector("#dataUsageMiniBtn");
    if (data) data.insertAdjacentElement("afterend", btn);
    else miniHost.insertBefore(btn, miniHost.firstChild);   // 데이터 아이콘이 나중에 생기면 그 앞(왼쪽)에 붙는다
  }

  let last = [];
  let lastPhotos = [];
  const setClosed = v => {
    closed = v;
    try { localStorage.setItem(DRAWER_KEY, v ? "1" : "0"); } catch (e) {}
    apply();
  };
  function apply() {
    const has = last.length + lastPhotos.length > 0;
    drawer.style.display = has ? "" : "none";
    drawer.classList.toggle("is-closed", closed);
    btn.classList.toggle("is-shown", has && closed);
    const dot = btn.querySelector(".ra-dot");
    if (dot) dot.textContent = String(Math.min(99, last.length + lastPhotos.length));
  }
  btn.addEventListener("click", () => setClosed(false));
  drawer.addEventListener("click", e => {
    if (e.target.closest("[data-ra='close']")) setClosed(true);
    else if (e.target.closest("[data-ra='settings']") && onOpenSettings) onOpenSettings();
  });

  return {
    update(alerts, prefs, photos = []) {
      last = alerts || [];
      lastPhotos = photos || [];
      const now = new Date();
      if (last.length || lastPhotos.length) {
        const head = last.length
          ? `🔔 예상 알림 ${last.length}건 · 호출 ${prefs.callBefore}경기 전 · 대기 ${prefs.waitMin}분 · 이동 ${prefs.travelMin}분`
          : `📸 사진 알림 ${lastPhotos.length}건`;
        const photoHtml = lastPhotos.length
          ? `${last.length ? '<hr class="ra-sep">' : ""}<div class="ra-sub">📸 사진 찍어 주기 · 트레이스 선수 ${lastPhotos.length}건 (앞 경기 시작 때 알림)</div>${lastPhotos.slice(0, 4).map(a => photoRowHtml(a, now, true)).join("")}`
          : "";
        drawer.innerHTML = `
          <div class="ra-drawer-head"><span class="ra-t">${head}</span>
            <button type="button" data-ra="settings">설정</button><button type="button" data-ra="close" aria-label="예상 알림 닫기">닫기 ▲</button></div>
          <div class="ra-drawer-list">${last.slice(0, 6).map(a => alertRowHtml(a, now, true)).join("")}${photoHtml}</div>`;
      }
      apply();
    }
  };
}
