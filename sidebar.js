// ==========================================================================
// Swimmers - Multi-Competition Collapsible Sidebar & SPA Router
// 메뉴: 1.모집 / 2.대회요강 / 3.학생부 / 4.성인부 / 5.설정
// 현재 대회 이름 클릭 -> 등록된 대회 목록 모달 팝업
// 최초 방문 시: 기본 대회(competitions.js 의 DEFAULT_COMPETITION_ID)의 첫 화면으로 이동
// ==========================================================================

import {
  COMPETITIONS,
  DEFAULT_COMPETITION_ID,
  getCompetitionById,
  getRacesDataUrl,
  setActiveCompetitionId
} from "./competitions.js?v=20261220v52";
import { APP_SEMVER, CACHE_TAG } from "./version.js?v=20261220v52";
import { getMySwimmerName, saveMySwimmerName, saveUserTeamConfig, findTeamsBySwimmerName, fetchUserAccountProfile, subscribeCallAlerts, playAlertBeep, showSystemNotification, registerSwimmersPushToken, updateSwimmerPresence, isCallAlertReceiveEnabled, isVirtualModeActive, isVirtualLinkActive } from "./user-team-store.js?v=20261208v2";

const SIDEBAR_COLLAPSED_KEY = "swimmers_sidebar_collapsed";
const SIDEBAR_CAT_STATES_KEY = "swimmers_sidebar_cat_states_v1";
const ALL_CATEGORY_IDS = ["cat-recruit", "cat-guide", "cat-student", "cat-adult", "cat-settings", "cat-admin"];

function loadCategoryCollapsedStates() {
  try {
    const raw = localStorage.getItem(SIDEBAR_CAT_STATES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch (e) {}
  // 최초 접속 시: 모두 기본 접힘(true), 성인부(cat-adult)만 펼침(false)
  return {
    "cat-recruit": true,
    "cat-guide": true,
    "cat-student": true,
    "cat-adult": false,
    "cat-settings": true,
    "cat-admin": true
  };
}

function saveCategoryCollapsedStates() {
  const state = {};
  ALL_CATEGORY_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el) state[id] = el.classList.contains("collapsed");
  });
  try {
    localStorage.setItem(SIDEBAR_CAT_STATES_KEY, JSON.stringify(state));
  } catch (e) {}
}

function applyCategoryCollapsedStates() {
  const states = loadCategoryCollapsedStates();
  ALL_CATEGORY_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const isCollapsed = Object.prototype.hasOwnProperty.call(states, id)
      ? Boolean(states[id])
      : id !== "cat-adult";
    // NEW 배지가 있는 분류는 먼저 보이도록 펼친다 (저장된 접힘 상태는 그대로)
    el.classList.toggle("collapsed", isCollapsed && !el.querySelector(".sidebar-new-badge"));
  });
  refreshCategoryNewDots();
}

let authModRef = null;
let authModPromise = null;
function loadAuthModule() {
  if (!authModPromise) {
    authModPromise = import(`./auth.js?v=${CACHE_TAG}`).then(mod => {
      authModRef = mod;
      return mod;
    }).catch(err => {
      authModPromise = null;
      throw err;
    });
  }
  return authModPromise;
}

let activeCompId = DEFAULT_COMPETITION_ID;
let activeViewKey = "adult-live";

function buildRouteInfo(compId, viewKey) {
  const comp = getCompetitionById(compId);
  const v = CACHE_TAG;
  const routes = {
    "recruit-form":     { url: `recruit.html?comp=${comp.id}&tab=form&v=${v}`, title: "모집서 작성", itemId: "recruit-form", catId: "cat-recruit" },
    "recruit-status":   { url: `recruit.html?comp=${comp.id}&tab=status&v=${v}`, title: "모집현황", itemId: "recruit-status", catId: "cat-recruit" },
    "prospectus":       { url: `prospectus.html?comp=${comp.id}&v=${v}`, title: "모집요강", itemId: "prospectus", catId: "cat-guide" },
    "coach-meeting":    { url: `coach-meeting.html?comp=${comp.id}&v=${v}`, title: "감독자회의", itemId: "coach-meeting", catId: "cat-guide" },
    "ops-guide":        { url: `coach-meeting.html?comp=${comp.id}&doc=ops&v=${v}`, title: "세부운영지침", itemId: "ops-guide", catId: "cat-guide" },
    "seat-guide":       { url: `coach-meeting.html?comp=${comp.id}&doc=seats&v=${v}`, title: "자리안내", itemId: "seat-guide", catId: "cat-guide" },
    // 대회요강 > 대진표: 한 줄 순서 대회는 진행·조작까지 하는 하나뿐인 대진표, 다른 대회는 두 부를 모아 보는 읽기 화면
    "bracket":          { url: comp.singleSequence
                            ? `live-schedule.html?comp=${comp.id}&div=all&v=${v}`
                            : `bracket-all.html?comp=${comp.id}&v=${v}`,
                          title: `대진표${comp.schedulePreview ? " (예상)" : ""}`, itemId: "bracket", catId: "cat-guide" },
    // 학생부·성인부 진행요약을 합친 통합분석 (대회 설정 combinedProgress). 안에서 전체/성인부/학생부를 고른다
    "progress-summary": { url: `competition-result.html?comp=${comp.id}&div=all&tab=progress&v=${v}`, title: "진행요약 (통합분석)", itemId: "progress-summary", catId: "cat-guide", div: "all", tab: "progress" },
    "student-live":     { url: `live-schedule.html?comp=${comp.id}&div=student&v=${v}`, title: `학생부 대진표${comp.schedulePreview ? " (예상)" : ""}`, itemId: "student-live", catId: "cat-student" },
    "student-entry":    { url: `competition-result.html?comp=${comp.id}&div=student&tab=entry&v=${v}`, title: "학생부 접수분석", itemId: "student-entry", catId: "cat-student", div: "student", tab: "entry" },
    "student-progress": { url: `competition-result.html?comp=${comp.id}&div=student&tab=progress&v=${v}`, title: "학생부 진행요약", itemId: "student-progress", catId: "cat-student", div: "student", tab: "progress" },
    "student-result":   { url: `competition-result.html?comp=${comp.id}&div=student&tab=result&v=${v}`, title: "학생부 결과분석", itemId: "student-result", catId: "cat-student", div: "student", tab: "result" },
    "student-records":  { url: `competition-result.html?comp=${comp.id}&div=student&tab=records&v=${v}`, title: "학생부 기록지DB", itemId: "student-records", catId: "cat-student", div: "student", tab: "records" },
    "adult-live":       { url: `live-schedule.html?comp=${comp.id}&div=adult&v=${v}`, title: `성인부 대진표${comp.schedulePreview ? " (예상)" : ""}`, itemId: "adult-live", catId: "cat-adult" },
    "adult-entry":      { url: `competition-result.html?comp=${comp.id}&div=adult&tab=entry&v=${v}`, title: "성인부 접수분석", itemId: "adult-entry", catId: "cat-adult", div: "adult", tab: "entry" },
    "adult-progress":   { url: `competition-result.html?comp=${comp.id}&div=adult&tab=progress&v=${v}`, title: "성인부 진행요약", itemId: "adult-progress", catId: "cat-adult", div: "adult", tab: "progress" },
    "adult-result":     { url: `competition-result.html?comp=${comp.id}&div=adult&tab=result&v=${v}`, title: "성인부 결과분석", itemId: "adult-result", catId: "cat-adult", div: "adult", tab: "result" },
    "adult-records":    { url: `competition-result.html?comp=${comp.id}&div=adult&tab=records&v=${v}`, title: "성인부 기록지DB", itemId: "adult-records", catId: "cat-adult", div: "adult", tab: "records" },
    "settings-general":     { url: `share.html?comp=${comp.id}&tab=general&v=${v}`, title: "기본 설정", itemId: "settings-general", catId: "cat-settings" },
    // 우리팀 설정은 알림 설정 안으로, 공유는 기본 설정 안으로 합쳤다 — 예전 주소는 그 자리로 이어 준다
    "settings-team":        { url: `share.html?comp=${comp.id}&tab=contacts&v=${v}`, title: "팀 설정", itemId: "settings-contacts", catId: "cat-settings" },
    "settings-contacts":    { url: `share.html?comp=${comp.id}&tab=contacts&v=${v}`, title: "팀 설정", itemId: "settings-contacts", catId: "cat-settings" },
    "settings-permissions": { url: `share.html?comp=${comp.id}&tab=permissions&v=${v}`, title: "알림 설정", itemId: "settings-permissions", catId: "cat-settings" },
    "share":                { url: `share.html?comp=${comp.id}&tab=general&focus=share&v=${v}`, title: "기본 설정", itemId: "settings-general", catId: "cat-settings" },
    "settings-test":        { url: `share.html?comp=${comp.id}&tab=test&v=${v}`, title: "가상 테스트", itemId: "settings-test", catId: "cat-admin" },
    "settings-logs":        { url: `share.html?comp=${comp.id}&tab=logs&v=${v}`, title: "로그 확인", itemId: "settings-logs", catId: "cat-settings" }
  };
  return routes[viewKey] || routes[comp.singleSequence ? "bracket" : "adult-live"];
}

/** 대회를 열 때 첫 화면 (대회마다 defaultView, 없으면 성인부 대진표) */
function defaultViewOf(compId) {
  return getCompetitionById(compId).defaultView || "adult-live";
}

// ---- 사이드바 NEW 배지: 대회의 newMenus 항목, 사이드바에서 한 번 눌러 보면 사라진다 ----
const NEW_BADGE_SEEN_KEY = "swimmers_new_badge_seen_v1";
function loadSeenNewBadges() {
  try { return JSON.parse(localStorage.getItem(NEW_BADGE_SEEN_KEY) || "{}") || {}; } catch (e) { return {}; }
}
// newMenusRev 를 바꾸면(새 공지·새 자료) 이미 본 사람에게도 배지가 다시 뜬다
function newBadgeKey(comp, viewKey) {
  return comp.newMenusRev ? `${comp.id}/${viewKey}@${comp.newMenusRev}` : `${comp.id}/${viewKey}`;
}
function isNewMenu(comp, viewKey) {
  return (comp.newMenus || []).includes(viewKey) && !loadSeenNewBadges()[newBadgeKey(comp, viewKey)];
}
function markNewMenuSeen(compId, viewKey) {
  const comp = getCompetitionById(compId);
  if (!(comp.newMenus || []).includes(viewKey)) return;
  const seen = loadSeenNewBadges();
  const key = newBadgeKey(comp, viewKey);
  if (seen[key]) return;
  seen[key] = Date.now();
  try { localStorage.setItem(NEW_BADGE_SEEN_KEY, JSON.stringify(seen)); } catch (e) {}
  document.querySelector(`#navItem-${viewKey} .sidebar-new-badge`)?.remove();
  refreshCategoryNewDots();
}
function newBadgeHtml(comp, viewKey) {
  return isNewMenu(comp, viewKey) ? `<span class="sidebar-new-badge" aria-label="새 메뉴">NEW</span>` : "";
}
// 접힌 분류에도 새 항목이 있으면 점으로 알린다
function refreshCategoryNewDots() {
  document.querySelectorAll(".sidebar-category").forEach(cat => {
    const has = !!cat.querySelector(".sidebar-new-badge");
    cat.querySelector(".sidebar-cat-header")?.classList.toggle("has-new", has);
  });
}

function parseHash(rawHash) {
  const clean = String(rawHash || "").trim();
  const m = clean.match(/^#\/([^/]+)\/([a-z-]+)$/);
  if (m && COMPETITIONS.some(c => c.id === m[1])) {
    // 진행요약을 합친 대회는 예전 부별 진행요약 주소도 통합 진행요약으로
    if (getCompetitionById(m[1]).combinedProgress && /^(student|adult|all)-progress$/.test(m[2])) {
      return { compId: m[1], viewKey: "progress-summary" };
    }
    // 한 줄 순서 대회는 부별 대진표가 없다 → 예전 주소(알림·즐겨찾기)도 대회요강 > 대진표로
    if (getCompetitionById(m[1]).singleSequence && /^(student|adult)-live$/.test(m[2])) {
      return { compId: m[1], viewKey: "bracket" };
    }
    return { compId: m[1], viewKey: m[2] };
  }
  return { compId: DEFAULT_COMPETITION_ID, viewKey: defaultViewOf(DEFAULT_COMPETITION_ID) };
}

function buildSidebarMenuHTML(comp) {
  const cid = comp.id;
  const stuDay = "";
  const aduDay = "";

  return `
    <div class="sidebar-category" id="cat-recruit">
      <div class="sidebar-cat-header" data-cat-id="cat-recruit">
        <div class="cat-title-wrap">
          <span class="cat-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></span>
          <span>1. 모집</span>
        </div>
        <span class="cat-arrow">▼</span>
      </div>
      <div class="sidebar-submenu">
        <a href="#/${cid}/recruit-form" class="sidebar-item-link" id="navItem-recruit-form" data-view="recruit-form">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg></span>
          <span class="item-title">모집서 작성</span>${newBadgeHtml(comp, "recruit-form")}
        </a>
        <a href="#/${cid}/recruit-status" class="sidebar-item-link" id="navItem-recruit-status" data-view="recruit-status">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg></span>
          <span class="item-title">모집현황</span>
        </a>
      </div>
    </div>

    <div class="sidebar-category" id="cat-guide">
      <div class="sidebar-cat-header" data-cat-id="cat-guide">
        <div class="cat-title-wrap">
          <span class="cat-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></span>
          <span>2. 대회요강</span>
        </div>
        <span class="cat-arrow">▼</span>
      </div>
      <div class="sidebar-submenu">
        <a href="#/${cid}/prospectus" class="sidebar-item-link" id="navItem-prospectus" data-view="prospectus">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></span>
          <span class="item-title">모집요강</span>${newBadgeHtml(comp, "prospectus")}
        </a>
        ${(comp.guideDocs || []).includes("ops-guide") ? `
        <a href="#/${cid}/ops-guide" class="sidebar-item-link" id="navItem-ops-guide" data-view="ops-guide">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></span>
          <span class="item-title">세부운영지침</span>${newBadgeHtml(comp, "ops-guide")}
        </a>` : ""}
        <a href="#/${cid}/coach-meeting" class="sidebar-item-link" id="navItem-coach-meeting" data-view="coach-meeting">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg></span>
          <span class="item-title">감독자회의</span>${newBadgeHtml(comp, "coach-meeting")}
        </a>
        ${(comp.guideDocs || []).includes("seat-guide") ? `
        <a href="#/${cid}/seat-guide" class="sidebar-item-link" id="navItem-seat-guide" data-view="seat-guide">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg></span>
          <span class="item-title">자리안내</span>${newBadgeHtml(comp, "seat-guide")}
        </a>` : ""}
        <a href="#/${cid}/bracket" class="sidebar-item-link is-highlight" id="navItem-bracket" data-view="bracket">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg></span>
          <span class="item-title">대진표${comp.schedulePreview ? " (예상)" : ""}</span>${newBadgeHtml(comp, "bracket")}
        </a>
        ${comp.combinedProgress ? `
        <a href="#/${cid}/progress-summary" class="sidebar-item-link" id="navItem-progress-summary" data-view="progress-summary">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg></span>
          <span class="item-title">진행요약${comp.schedulePreview ? " (예상)" : ""}</span>${newBadgeHtml(comp, "progress-summary")}
        </a>` : ""}
      </div>
    </div>

    <div class="sidebar-category" id="cat-student">
      <div class="sidebar-cat-header" data-cat-id="cat-student">
        <div class="cat-title-wrap">
          <span class="cat-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg></span>
          <span>3. 학생부</span>
        </div>
        <span class="cat-arrow">▼</span>
      </div>
      <div class="sidebar-submenu">
        ${comp.singleSequence ? "" : `<a href="#/${cid}/student-live" class="sidebar-item-link" id="navItem-student-live" data-view="student-live">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></span>
          <span class="item-title">대진표${comp.schedulePreview ? " (예상)" : ""}${stuDay}</span>${newBadgeHtml(comp, "student-live")}
        </a>`}
        <a href="#/${cid}/student-entry" class="sidebar-item-link" id="navItem-student-entry" data-view="student-entry">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg></span>
          <span class="item-title">접수분석</span>
        </a>
        ${comp.combinedProgress ? "" : `<a href="#/${cid}/student-progress" class="sidebar-item-link" id="navItem-student-progress" data-view="student-progress">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg></span>
          <span class="item-title">진행요약</span>
        </a>`}
        <a href="#/${cid}/student-result" class="sidebar-item-link" id="navItem-student-result" data-view="student-result">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg></span>
          <span class="item-title">결과분석</span>
        </a>
        <a href="#/${cid}/student-records" class="sidebar-item-link" id="navItem-student-records" data-view="student-records">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg></span>
          <span class="item-title">기록지DB</span>
        </a>
      </div>
    </div>

    <div class="sidebar-category" id="cat-adult">
      <div class="sidebar-cat-header" data-cat-id="cat-adult">
        <div class="cat-title-wrap">
          <span class="cat-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg></span>
          <span>4. 성인부</span>
        </div>
        <span class="cat-arrow">▼</span>
      </div>
      <div class="sidebar-submenu">
        ${comp.singleSequence ? "" : `<a href="#/${cid}/adult-live" class="sidebar-item-link" id="navItem-adult-live" data-view="adult-live">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></span>
          <span class="item-title">대진표${comp.schedulePreview ? " (예상)" : ""}${aduDay}</span>${newBadgeHtml(comp, "adult-live")}
        </a>`}
        <a href="#/${cid}/adult-entry" class="sidebar-item-link" id="navItem-adult-entry" data-view="adult-entry">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg></span>
          <span class="item-title">접수분석</span>
        </a>
        ${comp.combinedProgress ? "" : `<a href="#/${cid}/adult-progress" class="sidebar-item-link" id="navItem-adult-progress" data-view="adult-progress">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg></span>
          <span class="item-title">진행요약</span>
        </a>`}
        <a href="#/${cid}/adult-result" class="sidebar-item-link" id="navItem-adult-result" data-view="adult-result">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg></span>
          <span class="item-title">결과분석</span>
        </a>
        <a href="#/${cid}/adult-records" class="sidebar-item-link" id="navItem-adult-records" data-view="adult-records">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg></span>
          <span class="item-title">기록지DB</span>
        </a>
      </div>
    </div>

    <div class="sidebar-category" id="cat-settings">
      <div class="sidebar-cat-header" data-cat-id="cat-settings">
        <div class="cat-title-wrap">
          <span class="cat-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span>
          <span>5. 설정</span>
        </div>
        <span class="cat-arrow">▼</span>
      </div>
      <div class="sidebar-submenu">
        <a href="#/${cid}/settings-general" class="sidebar-item-link" id="navItem-settings-general" data-view="settings-general">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg></span>
          <span class="item-title">기본 설정</span>
        </a>
        <a href="#/${cid}/settings-permissions" class="sidebar-item-link" id="navItem-settings-permissions" data-view="settings-permissions">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg></span>
          <span class="item-title">알림 설정</span>
        </a>
        <a href="#/${cid}/settings-contacts" class="sidebar-item-link" id="navItem-settings-contacts" data-view="settings-contacts">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg></span>
          <span class="item-title">팀 설정</span>
        </a>
        <a href="#/${cid}/settings-logs" class="sidebar-item-link" id="navItem-settings-logs" data-view="settings-logs">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg></span>
          <span class="item-title">로그 확인</span>
        </a>
      </div>
    </div>

    <!-- 관리자 모드: 관리자로 로그인했을 때만 보인다 (updateAdminMenuVisibility) -->
    <div class="sidebar-category" id="cat-admin" style="display:none;">
      <div class="sidebar-cat-header" data-cat-id="cat-admin">
        <div class="cat-title-wrap">
          <span class="cat-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>
          <span>관리자 모드</span>
        </div>
        <span class="cat-arrow">▼</span>
      </div>
      <div class="sidebar-submenu">
        <a href="#/${cid}/settings-test" class="sidebar-item-link" id="navItem-settings-test" data-view="settings-test">
          <span class="item-icon"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg></span>
          <span class="item-title">가상 테스트</span>
        </a>
      </div>
    </div>
  `;
}

function buildSidebarHTML(comp) {
  return `
    <div class="sidebar-header">
      <button type="button" class="sidebar-brand sidebar-comp-switcher" id="btnOpenCompModal" title="클릭하여 등록된 대회 목록 보기">
        <span class="sidebar-logo-icon"><img src="logo-swimmer.svg?v=${CACHE_TAG}" alt="" width="28" height="28" style="display:block;flex-shrink:0;background:#ffffff;border-radius:7px;padding:2px;box-sizing:border-box;" /></span>
        <div class="sidebar-brand-text">
          <span class="brand-title" id="sidebarBrandTitle">${comp.shortTitle} <span class="brand-caret">▾</span></span>
          <span class="brand-subtitle" id="sidebarBrandSubtitle">${comp.subtitle}</span>
        </div>
      </button>
      <button type="button" class="btn-sidebar-collapse" id="btnToggleSidebar" title="사이드바 접기/펼치기" aria-label="사이드바 접기/펼치기">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <polyline points="15 18 9 12 15 6"></polyline>
        </svg>
      </button>
      <button type="button" class="btn-mobile-sidebar-close" id="btnMobileCloseSidebar" aria-label="메뉴 닫기">✕</button>
    </div>

    <nav class="sidebar-menu" id="sidebarMenuNav" aria-label="대회 메뉴">
      ${buildSidebarMenuHTML(comp)}
    </nav>

    <div class="sidebar-footer" id="sidebarFooter">
      <div class="sidebar-user-card" id="sidebarUserCard">
        <button type="button" class="btn-sidebar-login" id="btnSidebarLogin">
          <svg class="google-svg" viewBox="0 0 24 24" width="14" height="14">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
          </svg>
          <span>구글 로그인</span>
        </button>
      </div>
      <button type="button" class="sidebar-version-meta" id="btnCheckAppVersion" title="클릭하여 최신 버전 확인" style="width:100%;background:transparent;border:none;cursor:pointer;padding:4px 0;">Swimmers v${APP_SEMVER} · ${CACHE_TAG}</button>
    </div>
  `;
}

function openCompetitionModal() {
  const existing = document.getElementById("compListModalOverlay");
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = "compListModalOverlay";
  overlay.className = "sidebar-modal-overlay comp-modal-overlay";

  const cardsHtml = COMPETITIONS.map(c => {
    const isCurrent = c.id === activeCompId;
    const teamsText = (c.ourTeams || []).join(" · ");
    return `
      <button type="button" class="comp-select-card ${isCurrent ? "is-current" : ""}" data-select-comp="${c.id}">
        <div class="comp-card-top">
          <strong class="comp-card-title">${c.shortTitle}</strong>
          ${isCurrent ? '<span class="comp-current-badge">현재 선택됨</span>' : '<span class="comp-open-badge">전환 →</span>'}
        </div>
        <div class="comp-card-full">${c.fullTitle}</div>
        <div class="comp-card-meta">
          <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> ${c.dateRange}</span>
          <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg> ${c.venue}</span>
          ${teamsText ? `<span class="comp-team-pill"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 우리 팀: ${teamsText}</span>` : ""}
        </div>
      </button>
    `;
  }).join("");

  overlay.innerHTML = `
    <div class="sidebar-modal-box comp-modal-box" role="dialog" aria-modal="true" aria-label="등록된 대회 목록">
      <div class="comp-modal-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg> 등록된 대회 목록</h3>
          <p>확인할 대회를 선택하면 해당 대회의 기록과 대진표로 전환됩니다.</p>
        </div>
        <button type="button" class="comp-modal-close-x" id="btnCloseCompModalX" aria-label="닫기">✕</button>
      </div>
      <div class="comp-cards-list">
        ${cardsHtml}
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const closeModal = () => overlay.remove();
  overlay.querySelector("#btnCloseCompModalX")?.addEventListener("click", closeModal);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeModal();
    const btn = e.target.closest("[data-select-comp]");
    if (btn) {
      const nextCompId = btn.getAttribute("data-select-comp");
      closeModal();
      if (nextCompId && nextCompId !== activeCompId) {
        if (isCompDbAlreadyCached(nextCompId)) {
          // 이미 이 버전의 DB를 받아둔 대회는 재다운로드·토스트 없이 즉시 전환
          navigateTo(nextCompId, defaultViewOf(nextCompId));
        } else {
          const nextComp = getCompetitionById(nextCompId);
          const spaFrame = document.getElementById("spaFrame");
          prefetchCompetitionDbWithProgress(nextCompId).then(() => {
            markCompDbCached(nextCompId);
            if (spaFrame) {
              const onDone = () => {
                spaFrame.removeEventListener("load", onDone);
                finishDbLoadingToast(nextComp.shortTitle);
              };
              spaFrame.addEventListener("load", onDone, { once: true });
              setTimeout(() => finishDbLoadingToast(nextComp.shortTitle), 4500);
            } else {
              finishDbLoadingToast(nextComp.shortTitle);
            }
            navigateTo(nextCompId, defaultViewOf(nextCompId));
          });
        }
      }
      document.getElementById("gmdcSidebar")?.classList.remove("mobile-open");
      document.getElementById("sidebarBackdrop")?.classList.remove("active");
    }
  });
}

function updateBrandAndMenuUI(comp) {
  const titleEl = document.getElementById("sidebarBrandTitle");
  const subEl = document.getElementById("sidebarBrandSubtitle");
  const mobileTitleEl = document.getElementById("mobileCompTitleText");
  const navEl = document.getElementById("sidebarMenuNav");

  if (titleEl) titleEl.innerHTML = `${comp.shortTitle} <span class="brand-caret">▾</span>`;
  if (subEl) subEl.textContent = comp.subtitle;
  if (mobileTitleEl) mobileTitleEl.textContent = comp.shortTitle;
  if (navEl) {
    navEl.innerHTML = buildSidebarMenuHTML(comp);
    applyCategoryCollapsedStates();
  }
  document.title = `${comp.shortTitle} - Swimmers`;
}

function highlightActiveItem(itemId) {
  document.querySelectorAll(".sidebar-item-link").forEach(l => l.classList.remove("active"));
  const activeLink = document.getElementById(`navItem-${itemId}`);
  if (activeLink) {
    activeLink.classList.add("active");
  }
}

let unsubscribeCallAlertsRef = null;
const ALERT_THROTTLE_MS = 10000;
let lastCallAlertFiredAt = 0;
let pendingCallAlerts = [];
let pendingCallAlertTimer = null;

function escapeAlertHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatAlertDetailLine(alertData) {
  const parts = [];
  if (alertData.matchNo) parts.push(`${alertData.matchNo}번`);
  if (alertData.eventLabel) parts.push(alertData.eventLabel);
  if (alertData.lane) parts.push(`(${alertData.lane}레인)`);

  let diffLabel = "";
  if (alertData.diff === 0 || alertData.diff === "0") {
    diffLabel = "현재 진행중";
  } else if (alertData.diff !== null && alertData.diff !== undefined && alertData.diff !== "" && !Number.isNaN(Number(alertData.diff))) {
    diffLabel = `${Number(alertData.diff)}경기 전`;
  }

  const base = parts.join(" ").trim() || String(alertData.message || "").trim();
  return diffLabel ? `${base} · ${diffLabel}` : base;
}

function showIncomingCallBanner(alertBatch) {
  const list = Array.isArray(alertBatch) ? alertBatch : [alertBatch];
  if (list.length === 0) return;

  const existing = document.getElementById("swimmersCallAlertBanner");
  if (existing) existing.remove();

  playAlertBeep();

  const targetName = list[list.length - 1].targetName || "";
  const isTest = list.every(a => a.isTest);
  const isVirtualAlert = list.some(a => a.isVirtual);
  const senders = Array.from(new Set(list.map(a => String(a.senderName || "동료").trim()).filter(Boolean)));
  const senderLine = senders.length > 0
    ? `${senders.join(", ")}에게서 알람이 왔습니다.`
    : "호출 알람이 왔습니다.";

  // 동일 출전종목(순번+종목+레인)은 최신 항목으로 중복 제거
  const detailMap = new Map();
  list.forEach(a => {
    const key = (a.matchNo || a.eventLabel || a.lane)
      ? `${a.matchNo || ""}|${a.eventLabel || ""}|${a.lane || ""}`
      : String(a.message || a.id);
    detailMap.set(key, formatAlertDetailLine(a));
  });
  const detailLines = Array.from(detailMap.values()).filter(Boolean);
  const notificationBody = [senderLine, ...detailLines].join("\n");
  const titleBadge = isVirtualAlert ? "[가상모드 호출]" : (isTest ? "[테스트 알람]" : "[선수 소집 호출]");

  showSystemNotification(`${isVirtualAlert ? "[가상모드 호출]" : "[Swimmers 호출]"} ${targetName}`, {
    body: notificationBody,
    tag: `swimmers-${isVirtualAlert ? "vcall" : "call"}-${activeCompId}`
  }).catch(() => {});

  const detailsHtml = detailLines
    .map(line => `<div style="font-size:13px;font-weight:700;color:#e2e8f0;line-height:1.45;">· ${escapeAlertHtml(line)}</div>`)
    .join("");

  const banner = document.createElement("div");
  banner.id = "swimmersCallAlertBanner";
  banner.style.cssText = `position:fixed;top:calc(14px + env(safe-area-inset-top, 0px));left:50%;transform:translateX(-50%);z-index:100000;width:min(460px,calc(100vw - 24px));background:#0f172a;color:#ffffff;border:2px solid ${isVirtualAlert ? "#f472b6" : "#38bdf8"};border-radius:14px;padding:14px 16px;box-shadow:0 18px 40px rgba(15,23,42,0.45);display:flex;align-items:flex-start;justify-content:space-between;gap:12px;`;
  banner.innerHTML = `
    <div style="min-width:0;">
      <div style="font-size:13px;font-weight:900;color:${isVirtualAlert ? "#f9a8d4" : "#38bdf8"};margin-bottom:4px;">${titleBadge} ${escapeAlertHtml(targetName)} 님</div>
      <div style="font-size:13.5px;font-weight:800;color:#ffffff;margin-bottom:4px;line-height:1.4;">${escapeAlertHtml(senderLine)}</div>
      ${detailsHtml}
    </div>
    <button type="button" id="btnDismissCallBanner" style="background:#0284c7;color:#ffffff;border:none;border-radius:8px;padding:6px 12px;font-size:12.5px;font-weight:800;cursor:pointer;flex-shrink:0;">확인</button>
  `;
  document.body.appendChild(banner);
  banner.querySelector("#btnDismissCallBanner")?.addEventListener("click", () => banner.remove());
}

function flushPendingCallAlerts() {
  if (pendingCallAlertTimer) {
    clearTimeout(pendingCallAlertTimer);
    pendingCallAlertTimer = null;
  }
  if (pendingCallAlerts.length === 0) return;
  const batch = pendingCallAlerts.splice(0, pendingCallAlerts.length);
  lastCallAlertFiredAt = Date.now();
  showIncomingCallBanner(batch);
}

function enqueueIncomingCallAlert(alertData) {
  pendingCallAlerts.push(alertData);
  const elapsed = Date.now() - lastCallAlertFiredAt;
  if (elapsed >= ALERT_THROTTLE_MS) {
    flushPendingCallAlerts();
  } else if (!pendingCallAlertTimer) {
    pendingCallAlertTimer = setTimeout(flushPendingCallAlerts, ALERT_THROTTLE_MS - elapsed);
  }
}

function attachCallAlertListener(compId) {
  if (unsubscribeCallAlertsRef) {
    unsubscribeCallAlertsRef();
    unsubscribeCallAlertsRef = null;
  }
  if (pendingCallAlertTimer) {
    clearTimeout(pendingCallAlertTimer);
    pendingCallAlertTimer = null;
  }
  pendingCallAlerts = [];

  const myName = getMySwimmerName(compId);
  if (!myName) return;

  // 가상 단독모드면 외부 알람 구독 생략; 가상 링크모드는 가상 전용 문서, 일반 모드는 운영 전용 문서 구독
  const virtualOn = isVirtualModeActive();
  if (virtualOn && !isVirtualLinkActive()) return;

  unsubscribeCallAlertsRef = subscribeCallAlerts(compId, myName, (alertData) => {
    console.debug(`[CallAlert] RECV (${virtualOn ? "virtual" : "live"})`, alertData);
    if (!isCallAlertReceiveEnabled()) return;
    enqueueIncomingCallAlert(alertData);
  }, { isVirtual: virtualOn });
}

const LOADED_DB_STORAGE_KEY = "swimmers_loaded_db_tags_v1";

// 대회 자료를 이미 받았는지 기억하는 열쇠: 정적 자료 파일이 있는 대회는 그 파일의 판(racesData.ver),
// 없는 대회는 앱 버전. 앱만 고쳐 배포했을 때 큰 자료 파일을 다시 받지 않는다.
function compDbCacheKey(compId) {
  const comp = getCompetitionById(compId);
  const ver = comp && comp.id === compId && comp.racesData ? comp.racesData.ver : CACHE_TAG;
  return `${compId}@${ver}`;
}

function getLoadedCompDbSet() {
  try {
    const raw = localStorage.getItem(LOADED_DB_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch (e) {}
  return new Set();
}

function isCompDbAlreadyCached(compId) {
  return getLoadedCompDbSet().has(compDbCacheKey(compId));
}

function markCompDbCached(compId) {
  const set = getLoadedCompDbSet();
  set.add(compDbCacheKey(compId));
  try {
    localStorage.setItem(LOADED_DB_STORAGE_KEY, JSON.stringify(Array.from(set).slice(-12)));
  } catch (e) {}
}

let dbToastHideTimer = null;

function showDbLoadingToast(compShortTitle, initialPct = 8) {
  clearTimeout(dbToastHideTimer);
  let toast = document.getElementById("swimmersDbLoadToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "swimmersDbLoadToast";
    toast.style.cssText = "position:fixed;bottom:22px;left:50%;transform:translateX(-50%);z-index:100020;width:min(340px,calc(100vw - 28px));background:rgba(15,23,42,0.95);color:#ffffff;border:1.5px solid #38bdf8;border-radius:14px;padding:12px 15px;box-shadow:0 14px 32px rgba(15,23,42,0.42);backdrop-filter:blur(6px);transition:opacity 0.22s ease;";
    document.body.appendChild(toast);
  }
  toast.style.opacity = "1";
  toast.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px;">
      <span id="dbLoadToastLabel" style="font-size:12.5px;font-weight:800;color:#f8fafc;">${escapeAlertHtml(compShortTitle)} DB 수신중...</span>
      <span id="dbLoadToastPct" style="font-size:12px;font-weight:900;color:#38bdf8;font-variant-numeric:tabular-nums;">${initialPct}%</span>
    </div>
    <div style="width:100%;height:6px;border-radius:999px;background:rgba(148,163,184,0.28);overflow:hidden;">
      <div id="dbLoadProgressFill" style="width:${initialPct}%;height:100%;border-radius:999px;background:linear-gradient(90deg,#0284c7,#38bdf8);transition:width 0.16s ease;"></div>
    </div>
  `;
}

function updateDbLoadingToast(pct, labelText = null) {
  const fill = document.getElementById("dbLoadProgressFill");
  const pctEl = document.getElementById("dbLoadToastPct");
  const lblEl = document.getElementById("dbLoadToastLabel");
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  if (fill) fill.style.width = `${clamped}%`;
  if (pctEl) pctEl.textContent = `${clamped}%`;
  if (labelText && lblEl) lblEl.textContent = labelText;
}

function finishDbLoadingToast(compShortTitle) {
  updateDbLoadingToast(100, `${compShortTitle} DB 수신 완료`);
  clearTimeout(dbToastHideTimer);
  dbToastHideTimer = setTimeout(() => {
    const toast = document.getElementById("swimmersDbLoadToast");
    if (toast) {
      toast.style.opacity = "0";
      setTimeout(() => toast.remove(), 240);
    }
  }, 650);
}

async function prefetchCompetitionDbWithProgress(nextCompId) {
  const comp = getCompetitionById(nextCompId);
  // 화면(races-data.js)이 가져올 주소와 똑같은 주소를 미리 받아야 두 번 받지 않는다
  const dbUrl = comp && comp.id === nextCompId ? getRacesDataUrl(comp) : null;
  showDbLoadingToast(comp.shortTitle, 10);

  if (!dbUrl) {
    updateDbLoadingToast(70);
    return;
  }

  let fakePct = 12;
  const fakeTimer = setInterval(() => {
    if (fakePct < 82) {
      fakePct += 7;
      updateDbLoadingToast(fakePct);
    }
  }, 120);

  try {
    const res = await fetch(dbUrl);
    if (res.ok && res.body && typeof res.body.getReader === "function") {
      const total = Number(res.headers.get("content-length") || 0);
      const reader = res.body.getReader();
      let loaded = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        loaded += value ? value.byteLength : 0;
        if (total > 0) {
          const pct = Math.min(90, Math.max(15, Math.round((loaded / total) * 85) + 5));
          updateDbLoadingToast(pct);
        }
      }
    } else {
      await res.text();
    }
    updateDbLoadingToast(92);
  } catch (e) {
    updateDbLoadingToast(90);
  } finally {
    clearInterval(fakeTimer);
  }
}

// ─── 마이크 자동 진행이 켜진 대진표는 메뉴를 옮겨도 닫지 않는다 ─────────────────
// 가운데 화면(spaFrame)은 메뉴마다 새 페이지로 갈아 끼우는데, 그러면 대진표 안의 마이크·녹음이 끊긴다.
// 마이크가 켜져 있으면 그 화면을 spaKeepFrame 으로 숨겨 두고 새 칸에 다른 페이지를 연다.
// 같은 대진표로 돌아오면 숨겨 둔 화면을 그대로 다시 보여 준다 (다시 불러오지 않음).
function isMicOnIn(frame) {
  try { return Boolean(frame && frame.contentWindow && frame.contentWindow.__swimmersMicOn); } catch (e) { return false; }
}

function keepAliveSwap(cur, targetHash, route) {
  const kept = document.getElementById("spaKeepFrame");
  // 1) 숨겨 둔 대진표로 돌아왔다
  if (kept && kept.getAttribute("data-current-hash") === targetHash) {
    cur.remove();
    kept.id = "spaFrame";
    kept.style.display = "";
    kept.removeAttribute("aria-hidden");
    updateKeepBadge();
    return kept;
  }
  // 다른 대진표를 열면 마이크가 둘이 되지 않게 숨겨 둔 것은 닫는다
  if (kept && String(route.url).startsWith("live-schedule.html")) { kept.remove(); updateKeepBadge(); }

  const curHash = cur.getAttribute("data-current-hash") || "";
  const curUrl = cur.getAttribute("data-current-url") || "";
  if (curHash === targetHash || !curUrl.startsWith("live-schedule.html") || !isMicOnIn(cur)) return null;
  if (String(route.url).startsWith("live-schedule.html")) return null;   // 대진표 → 다른 대진표: 그냥 갈아 끼운다
  if (document.getElementById("spaKeepFrame")) document.getElementById("spaKeepFrame").remove();

  // 2) 마이크가 켜진 대진표를 떠난다 → 숨겨 두고 새 칸을 만든다
  const fresh = document.createElement("iframe");
  fresh.className = cur.className;
  fresh.title = cur.title;
  fresh.setAttribute("allow", cur.getAttribute("allow") || "");
  fresh.src = "about:blank";
  cur.id = "spaKeepFrame";
  cur.style.display = "none";
  cur.setAttribute("aria-hidden", "true");
  cur.insertAdjacentElement("afterend", fresh);   // 숨긴 칸은 옮기지 않는다 (옮기면 다시 불러와 마이크가 끊김)
  fresh.id = "spaFrame";
  updateKeepBadge();
  return fresh;
}

/** 대진표를 뒤에 살려 둔 동안 화면 아래에 '듣는 중 · 돌아가기' 표시 */
function updateKeepBadge() {
  const kept = document.getElementById("spaKeepFrame");
  let badge = document.getElementById("spaKeepBadge");
  if (!kept) { if (badge) badge.remove(); return; }
  if (!badge) {
    badge = document.createElement("button");
    badge.type = "button";
    badge.id = "spaKeepBadge";
    badge.style.cssText = "position:fixed;right:14px;bottom:14px;max-width:calc(100vw - 28px);z-index:9500;display:inline-flex;align-items:center;gap:7px;padding:8px 14px;border-radius:999px;border:1px solid #4ade80;background:#15803d;color:#fff;font-size:13px;font-weight:800;box-shadow:0 6px 20px rgba(15,23,42,.28);cursor:pointer;";
    badge.addEventListener("click", () => {
      const k = document.getElementById("spaKeepFrame");
      const m = k && /^#\/([^/]+)\/(.+)$/.exec(k.getAttribute("data-current-hash") || "");
      if (m) navigateTo(m[1], m[2]);
    });
    document.body.appendChild(badge);
  }
  badge.innerHTML = `<span style="width:8px;height:8px;border-radius:50%;background:#4ade80;box-shadow:0 0 6px #4ade80;"></span>🎙 대진표에서 마이크 듣는 중 · 돌아가기`;
}

// 숨겨 둔 대진표에서 마이크가 꺼지면(로그아웃 등) 더 살려 둘 까닭이 없다
//   (새로고침 뒤 마이크를 이어 켜려고 막 연 대진표는 로그인·마이크가 켜질 때까지 40초 기다린다)
setInterval(() => {
  const kept = document.getElementById("spaKeepFrame");
  const born = kept ? Number(kept.getAttribute("data-keep-born") || 0) : 0;
  if (kept && !isMicOnIn(kept) && Date.now() - born > 40000) { kept.remove(); updateKeepBadge(); }
}, 3000);

/**
 * 새 버전 적용·새로고침 때 다른 화면(설정·진행요약 등)을 보고 있었으면 대진표가 열리지 않아 마이크가 꺼진 채 남았다.
 * 마이크가 켜져 있던 기록(2분 안)이 있으면 대진표를 뒤에 숨겨 열어 마이크를 이어 켠다 (live-audio-assist.js 의 이어 켜기).
 */
function resumeMicFrameAfterReload(compId, viewKey) {
  try {
    const run = JSON.parse(localStorage.getItem(`swimmers_audio_assist_run_${compId}`) || "null");
    if (!run || !run.on || Date.now() - (run.savedAt || 0) > 110000) return;
    const route = buildRouteInfo(compId, viewKey);
    if (String(route.url).startsWith("live-schedule.html")) return;   // 대진표를 보고 있으면 거기서 이어 켠다
    if (document.getElementById("spaKeepFrame")) return;
    const cur = document.getElementById("spaFrame");
    if (!cur) return;
    const bracket = buildRouteInfo(compId, "bracket");
    const kept = document.createElement("iframe");
    kept.className = cur.className;
    kept.title = "대진표 (마이크 듣는 중)";
    kept.setAttribute("allow", cur.getAttribute("allow") || "microphone");
    kept.id = "spaKeepFrame";
    kept.style.display = "none";
    kept.setAttribute("aria-hidden", "true");
    kept.setAttribute("data-current-hash", `#/${compId}/bracket`);
    kept.setAttribute("data-current-url", bracket.url);
    kept.setAttribute("data-keep-born", String(Date.now()));
    kept.src = bracket.url;
    kept.addEventListener("load", () => { try { notifySpaFrameAdminStatus(); } catch (e) {} });
    cur.insertAdjacentElement("afterend", kept);
    updateKeepBadge();
  } catch (e) {
    console.warn("[mic-resume]", e);
  }
}

// ─── 터치 화면: 오른쪽으로 밀면 사이드바 열기 · 왼쪽으로 밀면 닫기 ─────────────────
// 가운데 화면(iframe) 안에서 민 것도 잡는다 (같은 주소라 바깥에서 iframe 문서에 바로 붙인다).
// 좁은 화면(900px 이하)은 사이드바를 덮어 열고, 넓은 화면(터치 노트북)은 접어 둔 사이드바를 펼친다.
const SWIPE_MIN_X = 70, SWIPE_MAX_MS = 800;

function setupSidebarSwipe(sidebarEl, backdropEl, closeMobile) {
  const isNarrow = () => window.matchMedia("(max-width: 900px)").matches;
  const isShown = () => isNarrow() ? sidebarEl.classList.contains("mobile-open") : !document.body.classList.contains("sidebar-collapsed");
  const show = () => {
    if (isNarrow()) { sidebarEl.classList.add("mobile-open"); backdropEl.classList.add("active"); }
    else { document.body.classList.remove("sidebar-collapsed"); localStorage.setItem(SIDEBAR_COLLAPSED_KEY, "false"); }
  };
  const hide = () => {
    if (isNarrow()) closeMobile();
    else { document.body.classList.add("sidebar-collapsed"); localStorage.setItem(SIDEBAR_COLLAPSED_KEY, "true"); }
  };

  // 밀기 시작한 곳이 옆으로 스크롤되는 표 안이고 아직 왼쪽으로 더 갈 수 있으면 표 스크롤로 본다
  function blocksSwipe(target, win, dir) {
    for (let el = target; el && el.nodeType === 1; el = el.parentElement) {
      const tag = el.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "CANVAS") return true;
      if (el.scrollWidth > el.clientWidth + 2) {
        const ox = win.getComputedStyle(el).overflowX;
        if (ox === "auto" || ox === "scroll") {
          if (dir > 0 && el.scrollLeft > 0) return true;
          if (dir < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true;
        }
      }
    }
    return false;
  }

  function attach(doc, win, isTop) {
    if (!doc || doc.__swipeBound) return;
    doc.__swipeBound = true;
    let s = null;
    doc.addEventListener("touchstart", e => {
      if (e.touches.length !== 1) { s = null; return; }
      const t = e.touches[0];
      s = { x: t.clientX, y: t.clientY, at: Date.now(), target: e.target };
    }, { passive: true });
    doc.addEventListener("touchend", e => {
      if (!s) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - s.x, dy = t.clientY - s.y, ms = Date.now() - s.at;
      const start = s; s = null;
      if (ms > SWIPE_MAX_MS || Math.abs(dx) < SWIPE_MIN_X || Math.abs(dy) > Math.abs(dx) * 0.6) return;
      if (dx > 0) {
        if (isShown()) return;
        if (isTop && sidebarEl.contains(start.target)) return;
        if (blocksSwipe(start.target, win, 1)) return;
        show();
      } else {
        if (!isShown()) return;
        // 닫기는 사이드바·어두운 배경 위에서 민 것만 (넓은 화면에서 본문을 밀다 접히지 않게)
        if (!(isTop && (sidebarEl.contains(start.target) || start.target === backdropEl))) return;
        hide();
      }
    }, { passive: true });
    doc.addEventListener("touchcancel", () => { s = null; }, { passive: true });
  }

  attach(document, window, true);
  const attachFrame = f => { try { if (f && f.contentDocument && f.contentWindow) attach(f.contentDocument, f.contentWindow, false); } catch (e) {} };
  document.querySelectorAll("iframe").forEach(attachFrame);
  // iframe 이 새 페이지를 불러올 때마다 (load 는 거품이 없어 잡는 단계에서 받는다)
  document.addEventListener("load", e => { if (e.target && e.target.tagName === "IFRAME") attachFrame(e.target); }, true);
}

export function navigateTo(compId, viewKey) {
  const comp = getCompetitionById(compId);
  const compChanged = comp.id !== activeCompId;
  activeCompId = comp.id;
  activeViewKey = viewKey || defaultViewOf(activeCompId);
  setActiveCompetitionId(activeCompId);

  if (compChanged) {
    updateBrandAndMenuUI(comp);
    attachCallAlertListener(activeCompId);
    markCompDbCached(activeCompId);
    const curName = getMySwimmerName(activeCompId);
    if (curName) updateSwimmerPresence(activeCompId, curName).catch(() => {});
  }

  const route = buildRouteInfo(activeCompId, activeViewKey);
  const targetHash = `#/${activeCompId}/${activeViewKey}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  }

  let spaFrame = document.getElementById("spaFrame");
  if (spaFrame) spaFrame = keepAliveSwap(spaFrame, targetHash, route) || spaFrame;
  if (spaFrame) {
    const prevHash = spaFrame.getAttribute("data-current-hash") || "";
    const prevComp = spaFrame.getAttribute("data-current-comp") || "";
    const prevUrl = spaFrame.getAttribute("data-current-url") || "";

    const isSameCompResultPage = !compChanged &&
      prevComp === activeCompId &&
      prevUrl.startsWith("competition-result.html") &&
      route.url.startsWith("competition-result.html") &&
      spaFrame.contentWindow;

    const mobileHeaderActions = document.getElementById("spaMobileHeaderActions");
    if (mobileHeaderActions && route.tab !== "records") {
      mobileHeaderActions.classList.remove("is-visible");
    }

    if (isSameCompResultPage) {
      spaFrame.setAttribute("data-current-hash", targetHash);
      try {
        spaFrame.contentWindow.postMessage({
          type: "GMDC_COMP_RESULT_NAV",
          div: route.div || "adult",
          tab: route.tab || "records",
          hash: targetHash,
          isAdmin: authModRef ? Boolean(authModRef.isAdmin()) : false
        }, window.location.origin);
      } catch (err) {
        spaFrame.src = route.url;
      }
    } else if (prevHash !== targetHash || compChanged) {
      spaFrame.src = route.url;
      spaFrame.setAttribute("data-current-hash", targetHash);
      spaFrame.setAttribute("data-current-comp", activeCompId);
      spaFrame.setAttribute("data-current-url", route.url);
    }
  }

  highlightActiveItem(route.itemId, route.catId);
  updateAdminMenuVisibility();

  // 모바일 PWA는 새로고침이 어려우므로, 이름이 비어 있고 미해제 상태라면 다른 페이지 이동 시 웰컴 모달 표시
  if (!["settings-team", "settings-contacts", "settings-permissions", "share"].includes(activeViewKey)) {
    maybeShowFirstVisitNameModal(activeCompId);
  }
}

function openLoginProviderModal() {
  const existing = document.getElementById("loginProviderModalOverlay");
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = "loginProviderModalOverlay";
  overlay.className = "sidebar-modal-overlay comp-modal-overlay";
  overlay.innerHTML = `
    <div class="sidebar-modal-box comp-modal-box" style="max-width:380px !important;" role="dialog" aria-modal="true" aria-label="로그인 방식 선택">
      <div class="comp-modal-header">
        <div>
          <h3>로그인</h3>
          <p>사용할 로그인 계정을 선택해 주세요.</p>
        </div>
        <button type="button" class="comp-modal-close-x" id="btnCloseLoginModalX" aria-label="닫기">✕</button>
      </div>
      <div class="comp-cards-list">
        <button type="button" class="comp-select-card" id="btnLoginChoiceGoogle" style="display:flex;align-items:center;gap:12px;">
          <svg viewBox="0 0 24 24" width="20" height="20" style="flex-shrink:0;">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
          </svg>
          <div>
            <strong style="display:block;font-size:14.5px;color:#0f172a;">Google로 로그인</strong>
            <span style="font-size:12px;color:#64748b;font-weight:600;">관리자 인증 및 즉시 로그인 지원</span>
          </div>
        </button>
        <button type="button" class="comp-select-card" id="btnLoginChoiceKakao" style="display:flex;align-items:center;gap:12px;background:#fefce8;border-color:#fde047;">
          <svg viewBox="0 0 24 24" width="20" height="20" style="flex-shrink:0;" fill="#191919"><path d="M12 3C6.48 3 2 6.58 2 11c0 2.84 1.87 5.33 4.68 6.74l-1.19 4.37c-.08.3.26.54.52.37l5.19-3.44c.26.02.53.03.8.03 5.52 0 10-3.58 10-8.07S17.52 3 12 3z"/></svg>
          <div>
            <strong style="display:block;font-size:14.5px;color:#191919;">카카오로 로그인</strong>
            <span style="font-size:12px;color:#713f12;font-weight:600;">Kakao OAuth 연동</span>
          </div>
        </button>
        <button type="button" class="comp-select-card" id="btnLoginChoiceNaver" style="display:flex;align-items:center;gap:12px;background:#f0fdf4;border-color:#86efac;">
          <svg viewBox="0 0 24 24" width="20" height="20" style="flex-shrink:0;" fill="#03C75A"><path d="M16.27 12.85L7.37 2H2v20h5.73V11.15L16.63 22H22V2h-5.73v10.85z"/></svg>
          <div>
            <strong style="display:block;font-size:14.5px;color:#14532d;">네이버로 로그인</strong>
            <span style="font-size:12px;color:#15803d;font-weight:600;">Naver OAuth 연동</span>
          </div>
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector("#btnCloseLoginModalX")?.addEventListener("click", close);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });

  overlay.querySelector("#btnLoginChoiceGoogle")?.addEventListener("click", async () => {
    close();
    try {
      const mod = await loadAuthModule();
      const u = await mod.loginWithGoogle();
      if (u) {
        updateSidebarUserProfile(u);
        notifySpaFrameAdminStatus();
      }
    } catch (err) {
      console.error("Google login error:", err);
    }
  });

  overlay.querySelector("#btnLoginChoiceKakao")?.addEventListener("click", async () => {
    close();
    try {
      const mod = await loadAuthModule();
      const u = await mod.loginWithKakao();
      if (u) {
        updateSidebarUserProfile(u);
        notifySpaFrameAdminStatus();
      }
    } catch (err) {
      console.error("Kakao login error:", err);
    }
  });

  overlay.querySelector("#btnLoginChoiceNaver")?.addEventListener("click", async () => {
    close();
    try {
      const mod = await loadAuthModule();
      const u = await mod.loginWithNaver();
      if (u) {
        updateSidebarUserProfile(u);
        notifySpaFrameAdminStatus();
      }
    } catch (err) {
      console.error("Naver login error:", err);
    }
  });
}

export function updateSidebarUserProfile(user) {
  const card = document.getElementById("sidebarUserCard");
  const isUserAdmin = Boolean(user && user.email && authModRef && authModRef.isAdmin());
  if (!card) return;

  if (user && (user.email || user.displayName || user.uid)) {
    const displayName = (authModRef ? authModRef.formatUserDisplayName(user) : null) || user.displayName || (user.email ? user.email.split("@")[0] : "회원");
    const initial = displayName.charAt(0).toUpperCase();
    const avatarHtml = user.photoURL
      ? `<img src="${user.photoURL}" class="user-avatar-img" alt="${displayName}">`
      : `<div class="user-avatar-icon">${initial}</div>`;

    card.innerHTML = `
      <div class="user-info-area">
        ${avatarHtml}
        <div class="user-name-text">
          <span class="user-display-name">${displayName}</span>
          <span class="user-role-badge">${isUserAdmin ? "<svg class='ui-svg-icon' width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><path d='M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'/></svg> 관리자" : "일반 회원"}</span>
        </div>
      </div>
      <button type="button" class="btn-sidebar-logout" id="btnSidebarLogout" title="로그아웃" aria-label="로그아웃"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg></button>
    `;
  } else {
    card.innerHTML = `
      <button type="button" class="btn-sidebar-login" id="btnSidebarLogin">
        <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
        <span>로그인</span>
      </button>
    `;
  }
}

function updateAdminMenuVisibility() {
  const cat = document.getElementById("cat-admin");
  if (!cat) return;
  const isUserAdmin = authModRef ? Boolean(authModRef.isAdmin()) : false;
  cat.style.display = isUserAdmin ? "" : "none";
}

function notifySpaFrameAdminStatus() {
  updateAdminMenuVisibility();
  const spaFrame = document.getElementById("spaFrame");
  if (!spaFrame || !spaFrame.contentWindow) return;
  const isUserAdmin = authModRef ? Boolean(authModRef.isAdmin()) : false;
  try {
    spaFrame.contentWindow.postMessage({ type: "GMDC_AUTH_STATE", isAdmin: isUserAdmin }, window.location.origin);
  } catch (e) {}
  const kept = document.getElementById("spaKeepFrame");   // 뒤에 살려 둔 대진표에도 알린다
  try { if (kept && kept.contentWindow) kept.contentWindow.postMessage({ type: "GMDC_AUTH_STATE", isAdmin: isUserAdmin }, window.location.origin); } catch (e) {}
}

function updateMobileHeaderRecordsDbIcons(state) {
  const wrap = document.getElementById("spaMobileHeaderActions");
  if (!wrap) return;
  const isRecordsTab = Boolean(state && state.isRecordsTab);
  wrap.classList.toggle("is-visible", isRecordsTab);
  if (!isRecordsTab) return;

  const activePanel = state.activePanel || null;
  const isUserAdmin = Boolean(state.isAdmin) || (authModRef ? Boolean(authModRef.isAdmin()) : false);
  const canShowEdit = isUserAdmin && state.division === "adult";

  const btnCols = document.getElementById("btnMobileHdrCols");
  const btnFilter = document.getElementById("btnMobileHdrFilter");
  const btnSearch = document.getElementById("btnMobileHdrSearch");
  const btnEdit = document.getElementById("btnMobileHdrEdit");

  if (btnCols) {
    btnCols.classList.toggle("is-active", activePanel === "columns");
    btnCols.classList.toggle("has-indicator", Boolean(state.hasCustomCols));
  }
  if (btnFilter) {
    btnFilter.classList.toggle("is-active", activePanel === "filter");
    btnFilter.classList.toggle("has-indicator", Boolean(state.hasActiveFilter));
  }
  if (btnSearch) {
    btnSearch.classList.toggle("is-active", activePanel === "search");
    btnSearch.classList.toggle("has-indicator", Boolean(state.hasSearchQuery));
  }
  if (btnEdit) {
    btnEdit.style.display = canShowEdit ? "inline-flex" : "none";
    btnEdit.classList.toggle("is-edit-active", Boolean(state.isEditMode));
  }
}

export function initSidebar() {
  if (window.self !== window.top) return;
  if (document.getElementById("gmdcSidebar")) return;

  const initial = parseHash(window.location.hash);
  activeCompId = initial.compId;
  activeViewKey = initial.viewKey;
  const comp = getCompetitionById(activeCompId);

  document.body.classList.add("with-sidebar");
  if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true") {
    document.body.classList.add("sidebar-collapsed");
  }

  const sidebarEl = document.createElement("aside");
  sidebarEl.id = "gmdcSidebar";
  sidebarEl.className = "gmdc-sidebar";
  sidebarEl.innerHTML = buildSidebarHTML(comp);

  const backdropEl = document.createElement("div");
  backdropEl.id = "sidebarBackdrop";
  backdropEl.className = "sidebar-backdrop";

  const expandFloatBtn = document.createElement("button");
  expandFloatBtn.type = "button";
  expandFloatBtn.id = "btnExpandSidebarFloat";
  expandFloatBtn.className = "btn-sidebar-expand-float";
  expandFloatBtn.title = "사이드바 펼치기";
  expandFloatBtn.setAttribute("aria-label", "사이드바 펼치기");
  expandFloatBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`;
  expandFloatBtn.addEventListener("click", () => {
    document.body.classList.remove("sidebar-collapsed");
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, "false");
  });

  document.body.prepend(expandFloatBtn);
  document.body.prepend(backdropEl);
  document.body.prepend(sidebarEl);
  applyCategoryCollapsedStates();
  // 메뉴 항목을 누르면 그 항목의 NEW 배지를 지운다 (메뉴는 대회 전환 때 다시 그려지므로 사이드바에 위임)
  sidebarEl.addEventListener("click", (e) => {
    const link = e.target.closest(".sidebar-item-link[data-view]");
    if (link) markNewMenuSeen(activeCompId, link.getAttribute("data-view"));
  });

  const mobileTitleEl = document.getElementById("mobileCompTitleText");
  if (mobileTitleEl) mobileTitleEl.textContent = comp.shortTitle;

  const closeMobile = () => {
    sidebarEl.classList.remove("mobile-open");
    backdropEl.classList.remove("active");
  };

  backdropEl.addEventListener("click", closeMobile);
  setupSidebarSwipe(sidebarEl, backdropEl, closeMobile);
  document.getElementById("btnMobileCompSwitcher")?.addEventListener("click", openCompetitionModal);

  sidebarEl.addEventListener("click", async (e) => {
    if (e.target.closest("#btnOpenCompModal")) {
      e.preventDefault();
      openCompetitionModal();
      return;
    }
    if (e.target.closest("#btnToggleSidebar")) {
      const collapsed = document.body.classList.toggle("sidebar-collapsed");
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed));
      return;
    }
    if (e.target.closest("#btnMobileCloseSidebar")) {
      closeMobile();
      return;
    }
    const catHdr = e.target.closest(".sidebar-cat-header");
    if (catHdr) {
      catHdr.closest(".sidebar-category")?.classList.toggle("collapsed");
      saveCategoryCollapsedStates();
      return;
    }
    const navLink = e.target.closest(".sidebar-item-link");
    if (navLink) {
      e.preventDefault();
      const viewKey = navLink.getAttribute("data-view");
      if (viewKey) {
        navigateTo(activeCompId, viewKey);
        closeMobile();
      }
      return;
    }
    if (e.target.closest("#btnCheckAppVersion")) {
      e.preventDefault();
      checkForAppUpdate({ manual: true });
      return;
    }
    if (e.target.closest("#btnSidebarLogin")) {
      e.preventDefault();
      openLoginProviderModal();
      return;
    }
    if (e.target.closest("#btnSidebarLogout")) {
      e.preventDefault();
      const mod = await loadAuthModule();
      const curr = mod.getCurrentUser();
      const displayName = curr ? (mod.formatUserDisplayName(curr) || curr.email.split("@")[0]) : "사용자";
      if (confirm(`'${displayName}' 님, 로그아웃하시겠습니까?`)) {
        await mod.logoutUser();
        updateSidebarUserProfile(null);
        notifySpaFrameAdminStatus();
      }
      return;
    }
  });

  // Mobile records header icon commands
  document.getElementById("spaMobileHeaderActions")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-records-header-cmd]");
    if (!btn) return;
    const cmd = btn.getAttribute("data-records-header-cmd");
    const spaFrame = document.getElementById("spaFrame");
    if (spaFrame && spaFrame.contentWindow && cmd) {
      try { spaFrame.contentWindow.postMessage({ type: "GMDC_RECORDS_DB_HEADER_CMD", cmd }, window.location.origin); } catch (err) {}
    }
  });

  window.addEventListener("hashchange", () => {
    const parsed = parseHash(window.location.hash);
    navigateTo(parsed.compId, parsed.viewKey);
  });

  window.addEventListener("message", (e) => {
    if (!e.data || e.origin !== window.location.origin) return;   // 같은 출처(안쪽 화면)에서 온 메시지만 받는다
    if (e.data.type === "GMDC_COMP_RESULT_TAB_CHANGED" && e.data.hash) {
      const parsed = parseHash(e.data.hash);
      activeCompId = parsed.compId;
      activeViewKey = parsed.viewKey;
      const route = buildRouteInfo(activeCompId, activeViewKey);
      if (window.location.hash !== e.data.hash) {
        history.replaceState(null, "", e.data.hash);
      }
      const spaFrame = document.getElementById("spaFrame");
      if (spaFrame) spaFrame.setAttribute("data-current-hash", e.data.hash);
      highlightActiveItem(route.itemId, route.catId);
  updateAdminMenuVisibility();
      notifySpaFrameAdminStatus();
    } else if (e.data.type === "GMDC_RECORDS_DB_HEADER_STATE") {
      updateMobileHeaderRecordsDbIcons(e.data);
    }
  });

  // 최초 방문 시 기본 대회의 첫 화면으로 이동 + 실시간 호출 알람 구독
  markCompDbCached(activeCompId);
  navigateTo(activeCompId, activeViewKey);
  resumeMicFrameAfterReload(activeCompId, activeViewKey);
  attachCallAlertListener(activeCompId);
  startAppUpdateWatcher();

  // 가상모드 활성화 시 최상위 화면 외곽 2px 빨간 테두리 동기화
  const syncVirtualModeFrameClass = () => {
    const vOn = isVirtualModeActive();
    document.documentElement.classList.toggle("is-virtual-mode", vOn);
    document.body.classList.toggle("is-virtual-mode", vOn);
  };
  syncVirtualModeFrameClass();

  // 알림 권한이 이미 허용되어 있고 내 이름이 설정되어 있으면 백그라운드 푸시 토큰 자동 등록 + 온라인 하트비트
  const sendPresenceNow = () => {
    const curName = getMySwimmerName(activeCompId);
    if (curName) updateSwimmerPresence(activeCompId, curName).catch(() => {});
  };
  const savedMyName = getMySwimmerName(activeCompId);
  if (savedMyName) {
    sendPresenceNow();
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      registerSwimmersPushToken(activeCompId, savedMyName).catch(() => {});
    }
  }
  setInterval(() => {
    if (document.visibilityState === "visible") sendPresenceNow();
  }, 180000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") sendPresenceNow();
  });
  window.addEventListener("focus", sendPresenceNow);
  window.addEventListener("storage", (e) => {
    if (e.key && (e.key.startsWith("swimmers_my_name_v1_") || e.key === "swimmers_virtual_mode_v1" || e.key === "swimmers_virtual_link_v1")) {
      syncVirtualModeFrameClass();
      if (e.key.startsWith("swimmers_my_name_v1_") && !e.newValue) {
        onboardingClosedThisSession = false;
      }
      attachCallAlertListener(activeCompId);
      sendPresenceNow();
      const curName = getMySwimmerName(activeCompId);
      if (curName && typeof Notification !== "undefined" && Notification.permission === "granted") {
        registerSwimmersPushToken(activeCompId, curName).catch(() => {});
      }
    }
  });

  maybeShowFirstVisitNameModal(activeCompId);

  // Auth 백그라운드 초기화 + 소셜 로그인 시 저장된 내 이름·팀 설정 자동 복원
  const syncProfileFromAccount = async (user) => {
    if (!user || (!user.uid && !user.email)) return;
    const prof = await fetchUserAccountProfile(user);
    if (!prof) return;
    if (prof.swimmerName) {
      saveMySwimmerName(activeCompId, prof.swimmerName);
      attachCallAlertListener(activeCompId);
      updateSwimmerPresence(activeCompId, prof.swimmerName).catch(() => {});
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        registerSwimmersPushToken(activeCompId, prof.swimmerName).catch(() => {});
      }
      document.getElementById("swimmersFirstVisitModal")?.remove();
    }
    if (prof.teamsByComp && typeof prof.teamsByComp[activeCompId] === "string" && prof.teamsByComp[activeCompId]) {
      saveUserTeamConfig(activeCompId, prof.teamsByComp[activeCompId]);
    }
  };

  updateSidebarUserProfile(null);
  loadAuthModule().then(mod => {
    mod.initAuth({
      onAuthChange: (authInfo) => {
        const u = authInfo ? (authInfo.user || null) : null;
        updateSidebarUserProfile(u);
        notifySpaFrameAdminStatus();
        if (u) syncProfileFromAccount(u).catch(() => {});
      }
    });
    const curU = mod.getCurrentUser();
    updateSidebarUserProfile(curU);
    notifySpaFrameAdminStatus();
    if (curU) syncProfileFromAccount(curU).catch(() => {});
  }).catch(() => {});
}

const ONBOARDING_DISMISSED_KEY = "swimmers_onboarding_dismissed_v1";
let onboardingClosedThisSession = false;

function maybeShowFirstVisitNameModal(compId) {
  if (onboardingClosedThisSession) return;
  try {
    if (localStorage.getItem(ONBOARDING_DISMISSED_KEY) === "true") return;
  } catch (e) {}
  if (getMySwimmerName(compId)) return;
  if (document.getElementById("swimmersFirstVisitModal")) return;

  const overlay = document.createElement("div");
  overlay.id = "swimmersFirstVisitModal";
  overlay.style.cssText = "position:fixed;inset:0;z-index:100040;background:rgba(15,23,42,0.62);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;";
  overlay.innerHTML = `
    <div style="width:100%;max-width:410px;background:#ffffff;border-radius:18px;border:1px solid #e2e8f0;box-shadow:0 24px 52px rgba(15,23,42,0.34);overflow:hidden;font-family:'Pretendard',-apple-system,BlinkMacSystemFont,sans-serif;">
      <div style="padding:16px 18px 14px;background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);color:#ffffff;display:flex;align-items:center;justify-content:space-between;gap:10px;">
        <div style="font-size:17px;font-weight:900;letter-spacing:-0.02em;">이름을 입력해 주세요</div>
        <button type="button" id="btnOnboardCloseX" aria-label="닫기" style="width:30px;height:30px;border-radius:8px;border:none;background:rgba(255,255,255,0.14);color:#ffffff;font-size:15px;font-weight:800;cursor:pointer;flex-shrink:0;">✕</button>
      </div>
      <div style="padding:16px 20px 18px;display:flex;flex-direction:column;gap:12px;">
        <div style="font-size:13px;line-height:1.62;color:#334155;font-weight:600;">
          입력하신 이름은 <mark style="background:#fef08a;color:#0f172a;padding:1px 5px;border-radius:4px;font-weight:800;">14경기 전 대기실 이동 알림</mark>과 같은 팀원의 호출 알림을 받기 위해 사용됩니다.<br/>
          <mark style="background:#e0f2fe;color:#0369a1;padding:1px 5px;border-radius:4px;font-weight:800;">알림 설정을 허용해 두셔야</mark> 앱을 닫아 둔 상태에서도 실시간으로 대기실 이동 알림을 받으실 수 있습니다.
        </div>
        <div style="font-size:12px;line-height:1.52;color:#64748b;font-weight:600;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:9px 11px;">
          설정은 기본적으로 이 기기에 보관되며, 로그인하시면 계정에 이름과 팀 설정을 기억해 다음에도 바로 사용할 수 있습니다. 나중에 설정에서 언제든 수정할 수 있습니다.
        </div>
        <input type="text" id="onboardMyNameInput" placeholder="이름 입력 (예: 홍길동)" autocomplete="off" style="width:100%;height:42px;padding:0 12px;border-radius:10px;border:1.5px solid #cbd5e1;font-size:14px;font-weight:700;color:#0f172a;box-sizing:border-box;" />
        <div id="onboardTeamCandidatesWrap" style="display:none;flex-direction:column;gap:6px;"></div>
        <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:700;color:#0f172a;cursor:pointer;">
          <input type="checkbox" id="onboardAllowNotifChk" checked style="width:16px;height:16px;accent-color:#0284c7;cursor:pointer;" />
          <span>백그라운드 알림 수신까지 함께 허용하기 (앱 닫힘 포함)</span>
        </label>
        <div style="display:flex;gap:8px;margin-top:2px;">
          <button type="button" id="btnOnboardSkip" style="flex:1;height:40px;border-radius:10px;border:1.5px solid #cbd5e1;background:#ffffff;color:#475569;font-size:13px;font-weight:800;cursor:pointer;">아니요, 둘러볼게요</button>
          <button type="button" id="btnOnboardSave" style="flex:1;height:40px;border-radius:10px;border:none;background:#0284c7;color:#ffffff;font-size:13.5px;font-weight:800;cursor:pointer;">설정</button>
        </div>
        <label style="display:flex;align-items:center;justify-content:center;gap:6px;font-size:12px;font-weight:600;color:#64748b;cursor:pointer;margin-top:2px;">
          <input type="checkbox" id="onboardDontShowChk" style="width:14px;height:14px;accent-color:#64748b;cursor:pointer;" />
          <span>다시 띄우지 않습니다</span>
        </label>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const nameInput = overlay.querySelector("#onboardMyNameInput");
  const candWrap = overlay.querySelector("#onboardTeamCandidatesWrap");
  const notifChk = overlay.querySelector("#onboardAllowNotifChk");
  const dontShowChk = overlay.querySelector("#onboardDontShowChk");
  let selectedCandidateTeam = "";
  let cachedRacesPromise = null;

  const closeOnboarding = (forceDismiss = false) => {
    onboardingClosedThisSession = true;
    if (forceDismiss || (dontShowChk && dontShowChk.checked)) {
      try { localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true"); } catch (e) {}
    }
    overlay.remove();
  };

  const getAllCompRaces = () => {
    if (!cachedRacesPromise) {
      cachedRacesPromise = import(`./races-data.js?v=${CACHE_TAG}`)
        .then((m) => [...(m.getRacesData(compId, "student") || []), ...(m.getRacesData(compId, "adult") || [])])
        .catch(() => []);
    }
    return cachedRacesPromise;
  };

  nameInput?.addEventListener("input", async () => {
    const val = nameInput.value.trim();
    selectedCandidateTeam = "";
    if (!val || !candWrap) {
      if (candWrap) candWrap.style.display = "none";
      return;
    }
    const races = await getAllCompRaces();
    const matched = findTeamsBySwimmerName(races, val);
    if (matched.length === 1) {
      selectedCandidateTeam = matched[0].team;
      candWrap.style.display = "flex";
      candWrap.innerHTML = `<div style="font-size:12px;font-weight:800;color:#047857;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:6px 10px;">소속 팀 자동 매칭: ${escapeAlertHtml(selectedCandidateTeam)}</div>`;
    } else if (matched.length >= 2) {
      candWrap.style.display = "flex";
      candWrap.innerHTML = `
        <div style="font-size:11.5px;font-weight:800;color:#0369a1;">동명이인 후보 팀 (${matched.length}곳) — 본인 팀을 선택해 주세요</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${matched.map((t) => `<button type="button" data-onboard-team="${escapeAlertHtml(t.team)}" style="padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;">${escapeAlertHtml(t.team)} (${t.count})</button>`).join("")}
        </div>
      `;
    } else {
      candWrap.style.display = "none";
    }
  });

  candWrap?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-onboard-team]");
    if (!btn) return;
    selectedCandidateTeam = btn.getAttribute("data-onboard-team") || "";
    candWrap.querySelectorAll("[data-onboard-team]").forEach((el) => {
      const isAct = el.getAttribute("data-onboard-team") === selectedCandidateTeam;
      el.style.background = isAct ? "#0284c7" : "#f8fafc";
      el.style.color = isAct ? "#ffffff" : "#334155";
      el.style.borderColor = isAct ? "#0284c7" : "#cbd5e1";
    });
  });

  overlay.querySelector("#btnOnboardCloseX")?.addEventListener("click", () => {
    closeOnboarding(false);
  });

  overlay.querySelector("#btnOnboardSkip")?.addEventListener("click", () => {
    closeOnboarding(false);
  });

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeOnboarding(false);
  });

  const saveBtn = overlay.querySelector("#btnOnboardSave");
  saveBtn?.addEventListener("click", async () => {
    const cleanName = (nameInput?.value || "").trim();
    if (!cleanName) {
      nameInput?.focus();
      return;
    }
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "설정 중...";
    }

    saveMySwimmerName(compId, cleanName);
    if (selectedCandidateTeam) {
      saveUserTeamConfig(compId, selectedCandidateTeam);
    } else {
      const races = await getAllCompRaces();
      const matched = findTeamsBySwimmerName(races, cleanName);
      if (matched.length === 1) {
        saveUserTeamConfig(compId, matched[0].team);
      }
    }

    // 백그라운드 푸시 토큰 등록까지 완료(await)한 뒤 모달을 닫아 앱 닫힘 상태에서도 즉시 수신 가능
    if (notifChk && notifChk.checked && typeof Notification !== "undefined") {
      try {
        const perm = Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission();
        if (perm === "granted") {
          await registerSwimmersPushToken(compId, cleanName);
        }
      } catch (e) {}
    }

    attachCallAlertListener(compId);
    updateSwimmerPresence(compId, cleanName).catch(() => {});
    onboardingClosedThisSession = true;
    try { localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true"); } catch (e) {}
    overlay.remove();

    const spaFrame = document.getElementById("spaFrame");
    if (spaFrame && spaFrame.contentWindow) {
      try { spaFrame.contentWindow.location.reload(); } catch (e) {}
    }
  });
}

let dismissedUpdateTag = null;

function showAppUpdateBanner(remoteSemver, remoteTag) {
  if (dismissedUpdateTag === remoteTag) return;
  if (document.getElementById("swimmersUpdateBanner")) return;

  const banner = document.createElement("div");
  banner.id = "swimmersUpdateBanner";
  banner.style.cssText = "position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:100010;width:min(420px,calc(100vw - 24px));background:#0f172a;color:#ffffff;border:1.5px solid #38bdf8;border-radius:12px;padding:11px 14px;box-shadow:0 14px 32px rgba(15,23,42,0.42);display:flex;align-items:center;justify-content:space-between;gap:10px;";
  banner.innerHTML = `
    <div style="min-width:0;">
      <div style="font-size:13px;font-weight:900;color:#38bdf8;">새 버전이 업데이트되었습니다</div>
      <div style="font-size:11.5px;color:#cbd5e1;font-weight:600;margin-top:2px;">v${escapeAlertHtml(remoteSemver || APP_SEMVER)} · ${escapeAlertHtml(remoteTag)}</div>
    </div>
    <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
      <button type="button" id="btnApplyAppUpdate" style="background:#0284c7;color:#ffffff;border:none;border-radius:8px;padding:6px 11px;font-size:12px;font-weight:800;cursor:pointer;">지금 적용</button>
      <button type="button" id="btnDismissAppUpdate" style="background:rgba(255,255,255,0.12);color:#e2e8f0;border:none;border-radius:8px;padding:6px 9px;font-size:12px;font-weight:800;cursor:pointer;">닫기</button>
    </div>
  `;
  document.body.appendChild(banner);
  banner.querySelector("#btnApplyAppUpdate")?.addEventListener("click", () => {
    window.location.reload();
  });
  banner.querySelector("#btnDismissAppUpdate")?.addEventListener("click", () => {
    dismissedUpdateTag = remoteTag;
    banner.remove();
  });
}

function showSidebarToast(msg, { ms = 2400 } = {}) {
  let toast = document.getElementById("swimmersSidebarToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "swimmersSidebarToast";
    // 좁은 화면에서도 잘리지 않게 줄바꿈 허용 · 새 버전 배너(아래 16px)와 겹치지 않게 그 위에 띄운다
    toast.style.cssText = "position:fixed;bottom:84px;left:50%;transform:translateX(-50%);z-index:100030;max-width:calc(100vw - 32px);width:max-content;text-align:center;background:rgba(15,23,42,0.95);color:#ffffff;border:1px solid rgba(56,189,248,0.5);border-radius:16px;padding:10px 16px;font-size:13px;font-weight:800;line-height:1.4;box-shadow:0 12px 28px rgba(15,23,42,0.38);transition:opacity 0.2s ease;";
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.opacity = "1";
  clearTimeout(toast._hideTimer);
  clearTimeout(toast._removeTimer);
  toast._hideTimer = setTimeout(() => {
    toast.style.opacity = "0";
    toast._removeTimer = setTimeout(() => toast.remove(), 220);
  }, ms);
}

async function checkForAppUpdate({ manual = false } = {}) {
  // 직접 눌렀을 때는 확인 중임을 바로 보여 준다 (응답이 늦어도 눌린 줄 알게)
  if (manual) showSidebarToast("🔄 최신 버전을 확인하는 중…", { ms: 8000 });
  try {
    const res = await fetch(`./version.js?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) {
      if (manual) showSidebarToast("버전 확인에 실패했습니다. 네트워크를 확인해 주세요.");
      return;
    }
    const text = await res.text();
    const tagMatch = text.match(/CACHE_TAG\s*=\s*["']([^"']+)["']/);
    const semverMatch = text.match(/APP_SEMVER\s*=\s*["']([^"']+)["']/);
    const remoteTag = tagMatch ? tagMatch[1].trim() : "";
    const remoteSemver = semverMatch ? semverMatch[1].trim() : APP_SEMVER;
    const hasUpdate = Boolean((remoteTag && remoteTag !== CACHE_TAG) || (remoteSemver && remoteSemver !== APP_SEMVER));
    if (hasUpdate) {
      if (manual) dismissedUpdateTag = null;
      showAppUpdateBanner(remoteSemver, remoteTag || CACHE_TAG);
      if (manual) showSidebarToast(`🆕 새 버전이 있습니다 (${remoteTag || remoteSemver}). 아래 [지금 적용]을 눌러 주세요.`, { ms: 5000 });
    } else if (manual) {
      showSidebarToast(`✅ 이미 최신 버전입니다. (v${APP_SEMVER} · ${CACHE_TAG})`, { ms: 4500 });
    }
  } catch (e) {
    if (manual) showSidebarToast("버전 확인 중 오류가 발생했습니다.");
  }
}

function startAppUpdateWatcher() {
  setTimeout(() => checkForAppUpdate({ manual: false }), 15000);
  setInterval(() => {
    if (document.visibilityState === "visible") checkForAppUpdate({ manual: false });
  }, 60000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkForAppUpdate({ manual: false });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initSidebar);
} else {
  initSidebar();
}
