// ==========================================================================
// Swimmers - Multi-Competition Collapsible Sidebar & SPA Router
// 메뉴: 1.모집요강 / 2.감독자회의 / 3.학생부 / 4.성인부 / 5.공유
// 현재 대회 이름 클릭 -> 등록된 대회 목록 모달 팝업
// 최초 방문 시: 최신 대회(부산체육회장배) 성인부 대진표 이동
// ==========================================================================

import {
  COMPETITIONS,
  DEFAULT_COMPETITION_ID,
  getCompetitionById,
  setActiveCompetitionId
} from "./competitions.js?v=20261128v1";
import { APP_SEMVER, CACHE_TAG } from "./version.js?v=20261128v1";

const SIDEBAR_COLLAPSED_KEY = "swimmers_sidebar_collapsed";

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
    "prospectus":       { url: `prospectus.html?comp=${comp.id}&v=${v}`, title: "모집요강", itemId: "prospectus", catId: null },
    "coach-meeting":    { url: `coach-meeting.html?comp=${comp.id}&v=${v}`, title: "감독자회의", itemId: "coach-meeting", catId: null },
    "student-live":     { url: `live-schedule.html?comp=${comp.id}&div=student&v=${v}`, title: `학생부 대진표`, itemId: "student-live", catId: "cat-student" },
    "student-entry":    { url: `competition-result.html?comp=${comp.id}&div=student&tab=entry&v=${v}`, title: "학생부 접수분석", itemId: "student-entry", catId: "cat-student", div: "student", tab: "entry" },
    "student-progress": { url: `competition-result.html?comp=${comp.id}&div=student&tab=progress&v=${v}`, title: "학생부 진행요약", itemId: "student-progress", catId: "cat-student", div: "student", tab: "progress" },
    "student-result":   { url: `competition-result.html?comp=${comp.id}&div=student&tab=result&v=${v}`, title: "학생부 결과분석", itemId: "student-result", catId: "cat-student", div: "student", tab: "result" },
    "student-records":  { url: `competition-result.html?comp=${comp.id}&div=student&tab=records&v=${v}`, title: "학생부 기록지DB", itemId: "student-records", catId: "cat-student", div: "student", tab: "records" },
    "adult-live":       { url: `live-schedule.html?comp=${comp.id}&div=adult&v=${v}`, title: `성인부 대진표`, itemId: "adult-live", catId: "cat-adult" },
    "adult-entry":      { url: `competition-result.html?comp=${comp.id}&div=adult&tab=entry&v=${v}`, title: "성인부 접수분석", itemId: "adult-entry", catId: "cat-adult", div: "adult", tab: "entry" },
    "adult-progress":   { url: `competition-result.html?comp=${comp.id}&div=adult&tab=progress&v=${v}`, title: "성인부 진행요약", itemId: "adult-progress", catId: "cat-adult", div: "adult", tab: "progress" },
    "adult-result":     { url: `competition-result.html?comp=${comp.id}&div=adult&tab=result&v=${v}`, title: "성인부 결과분석", itemId: "adult-result", catId: "cat-adult", div: "adult", tab: "result" },
    "adult-records":    { url: `competition-result.html?comp=${comp.id}&div=adult&tab=records&v=${v}`, title: "성인부 기록지DB", itemId: "adult-records", catId: "cat-adult", div: "adult", tab: "records" },
    "share":            { url: `share.html?comp=${comp.id}&v=${v}`, title: "공유", itemId: "share", catId: null }
  };
  return routes[viewKey] || routes["adult-live"];
}

function parseHash(rawHash) {
  const clean = String(rawHash || "").trim();
  const m = clean.match(/^#\/([^/]+)\/([a-z-]+)$/);
  if (m && COMPETITIONS.some(c => c.id === m[1])) {
    return { compId: m[1], viewKey: m[2] };
  }
  return { compId: DEFAULT_COMPETITION_ID, viewKey: "adult-live" };
}

function buildSidebarMenuHTML(comp) {
  const cid = comp.id;
  const stuDay = comp.divisionDateLabels?.student ? ` (${comp.divisionDateLabels.student})` : "";
  const aduDay = comp.divisionDateLabels?.adult ? ` (${comp.divisionDateLabels.adult})` : "";

  return `
    <div class="sidebar-top-direct-links">
      <a href="#/${cid}/prospectus" class="sidebar-item-link sidebar-top-link" id="navItem-prospectus" data-view="prospectus">
        <span class="item-icon">📄</span>
        <span class="item-title">1. 모집요강</span>
      </a>
      <a href="#/${cid}/coach-meeting" class="sidebar-item-link sidebar-top-link" id="navItem-coach-meeting" data-view="coach-meeting">
        <span class="item-icon">📋</span>
        <span class="item-title">2. 감독자회의</span>
      </a>
    </div>

    <div class="sidebar-category" id="cat-student">
      <div class="sidebar-cat-header" data-cat-id="cat-student">
        <div class="cat-title-wrap">
          <span class="cat-icon">🧒</span>
          <span>3. 학생부</span>
        </div>
        <span class="cat-arrow">▼</span>
      </div>
      <div class="sidebar-submenu">
        <a href="#/${cid}/student-live" class="sidebar-item-link" id="navItem-student-live" data-view="student-live">
          <span class="item-icon">⏱️</span>
          <span class="item-title">대진표${stuDay}</span>
        </a>
        <a href="#/${cid}/student-entry" class="sidebar-item-link" id="navItem-student-entry" data-view="student-entry">
          <span class="item-icon">📊</span>
          <span class="item-title">접수분석</span>
        </a>
        <a href="#/${cid}/student-progress" class="sidebar-item-link" id="navItem-student-progress" data-view="student-progress">
          <span class="item-icon">📈</span>
          <span class="item-title">진행요약</span>
        </a>
        <a href="#/${cid}/student-result" class="sidebar-item-link" id="navItem-student-result" data-view="student-result">
          <span class="item-icon">🏅</span>
          <span class="item-title">결과분석</span>
        </a>
        <a href="#/${cid}/student-records" class="sidebar-item-link" id="navItem-student-records" data-view="student-records">
          <span class="item-icon">🗄️</span>
          <span class="item-title">기록지DB</span>
        </a>
      </div>
    </div>

    <div class="sidebar-category" id="cat-adult">
      <div class="sidebar-cat-header" data-cat-id="cat-adult">
        <div class="cat-title-wrap">
          <span class="cat-icon">🏊</span>
          <span>4. 성인부</span>
        </div>
        <span class="cat-arrow">▼</span>
      </div>
      <div class="sidebar-submenu">
        <a href="#/${cid}/adult-live" class="sidebar-item-link" id="navItem-adult-live" data-view="adult-live">
          <span class="item-icon">⏱️</span>
          <span class="item-title">대진표${aduDay}</span>
        </a>
        <a href="#/${cid}/adult-entry" class="sidebar-item-link" id="navItem-adult-entry" data-view="adult-entry">
          <span class="item-icon">📊</span>
          <span class="item-title">접수분석</span>
        </a>
        <a href="#/${cid}/adult-progress" class="sidebar-item-link" id="navItem-adult-progress" data-view="adult-progress">
          <span class="item-icon">📈</span>
          <span class="item-title">진행요약</span>
        </a>
        <a href="#/${cid}/adult-result" class="sidebar-item-link" id="navItem-adult-result" data-view="adult-result">
          <span class="item-icon">🏅</span>
          <span class="item-title">결과분석</span>
        </a>
        <a href="#/${cid}/adult-records" class="sidebar-item-link" id="navItem-adult-records" data-view="adult-records">
          <span class="item-icon">🗄️</span>
          <span class="item-title">기록지DB</span>
        </a>
      </div>
    </div>

    <div class="sidebar-top-direct-links" style="margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(148,163,184,0.16);">
      <a href="#/${cid}/share" class="sidebar-item-link sidebar-top-link" id="navItem-share" data-view="share">
        <span class="item-icon">📤</span>
        <span class="item-title">5. 공유</span>
      </a>
    </div>
  `;
}

function buildSidebarHTML(comp) {
  return `
    <div class="sidebar-header">
      <button type="button" class="sidebar-brand sidebar-comp-switcher" id="btnOpenCompModal" title="클릭하여 등록된 대회 목록 보기">
        <span class="sidebar-logo-icon"><svg class="brand-swimmer-svg" width="28" height="28" viewBox="0 0 447 447" aria-hidden="true" style="display:block;flex-shrink:0;"><rect width="447" height="447" rx="96" fill="#b8c0c2"/><path fill="#010ca8" d="M 20.5 262.2 C 20.5 255.4 28.2 251.9 36.8 246.8 C 43.6 242.5 48.8 238.7 53.9 238.7 C 57.3 238.7 59.0 241.6 64.2 241.1 C 73.6 239.9 94.2 239.1 114.7 239.1 C 125.0 239.1 130.1 243.9 137.8 243.4 C 154.1 241.6 179.8 225.4 203.8 223.7 C 220.9 222.8 234.6 223.3 242.3 221.1 C 248.3 218.9 252.6 213.7 256.0 209.1 C 249.2 203.4 240.6 196.3 233.8 193.7 C 224.4 192.0 208.9 192.0 199.5 193.2 C 196.1 195.4 194.4 198.0 191.0 197.6 C 185.8 196.6 181.5 190.8 173.8 189.7 C 173.8 186.8 181.5 184.3 193.5 183.9 C 207.2 183.6 218.4 180.5 229.5 180.5 C 241.5 180.5 256.0 188.0 271.5 193.2 C 284.3 197.6 293.7 203.1 300.6 206.5 C 304.9 198.0 310.9 186.8 319.4 186.8 C 330.2 186.8 342.2 197.1 342.9 209.6 C 339.1 210.8 336.0 211.3 334.9 213.7 C 333.1 217.2 330.9 220.2 329.2 222.8 C 338.3 227.9 347.7 230.9 361.4 230.9 C 382.0 230.9 407.7 236.0 426.5 242.5 C 416.2 244.9 388.8 246.8 364.8 246.3 C 337.4 245.6 310.0 243.4 291.2 244.2 C 287.7 250.2 286.9 257.1 278.3 259.3 C 258.6 261.7 227.8 260.0 203.8 261.3 C 179.8 262.7 159.3 266.8 142.1 266.5 C 125.0 266.1 114.7 260.0 97.6 258.8 C 80.5 257.6 66.8 257.6 53.0 261.0 C 41.1 263.9 28.2 263.9 20.5 262.2 Z"/></svg></span>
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
      <div class="sidebar-version-meta">Swimmers v${APP_SEMVER} · ${CACHE_TAG}</div>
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
          <span>📅 ${c.dateRange}</span>
          <span>📍 ${c.venue}</span>
          ${teamsText ? `<span class="comp-team-pill">🏊 우리 팀: ${teamsText}</span>` : ""}
        </div>
      </button>
    `;
  }).join("");

  overlay.innerHTML = `
    <div class="sidebar-modal-box comp-modal-box" role="dialog" aria-modal="true" aria-label="등록된 대회 목록">
      <div class="comp-modal-header">
        <div>
          <h3>🏆 등록된 대회 목록</h3>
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
        navigateTo(nextCompId, "adult-live");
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
  if (navEl) navEl.innerHTML = buildSidebarMenuHTML(comp);
  document.title = `${comp.shortTitle} - Swimmers`;
}

function highlightActiveItem(itemId, catId) {
  document.querySelectorAll(".sidebar-item-link").forEach(l => l.classList.remove("active"));
  const activeLink = document.getElementById(`navItem-${itemId}`);
  if (activeLink) {
    activeLink.classList.add("active");
    if (catId) {
      const catBlock = document.getElementById(catId);
      if (catBlock) catBlock.classList.remove("collapsed");
    }
  }
}

export function navigateTo(compId, viewKey) {
  const comp = getCompetitionById(compId);
  const compChanged = comp.id !== activeCompId;
  activeCompId = comp.id;
  activeViewKey = viewKey || "adult-live";
  setActiveCompetitionId(activeCompId);

  if (compChanged) {
    updateBrandAndMenuUI(comp);
  }

  const route = buildRouteInfo(activeCompId, activeViewKey);
  const targetHash = `#/${activeCompId}/${activeViewKey}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  }

  const spaFrame = document.getElementById("spaFrame");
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
        }, "*");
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
}

export function updateSidebarUserProfile(user) {
  const card = document.getElementById("sidebarUserCard");
  if (!card) return;

  if (user && user.email) {
    const isUserAdmin = authModRef ? authModRef.isAdmin() : false;
    const displayName = (authModRef ? authModRef.formatUserDisplayName(user) : null) || user.email.split("@")[0];
    const initial = displayName.charAt(0).toUpperCase();
    const avatarHtml = user.photoURL
      ? `<img src="${user.photoURL}" class="user-avatar-img" alt="${displayName}">`
      : `<div class="user-avatar-icon">${initial}</div>`;

    card.innerHTML = `
      <div class="user-info-area">
        ${avatarHtml}
        <div class="user-name-text">
          <span class="user-display-name">${displayName}</span>
          <span class="user-role-badge">${isUserAdmin ? "🛡️ 관리자" : "일반 회원"}</span>
        </div>
      </div>
      <button type="button" class="btn-sidebar-logout" id="btnSidebarLogout" title="로그아웃" aria-label="로그아웃">🚪</button>
    `;
  } else {
    card.innerHTML = `
      <button type="button" class="btn-sidebar-login" id="btnSidebarLogin">
        <svg class="google-svg" viewBox="0 0 24 24" width="14" height="14">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
        </svg>
        <span>구글 로그인</span>
      </button>
    `;
  }
}

function notifySpaFrameAdminStatus() {
  const spaFrame = document.getElementById("spaFrame");
  if (!spaFrame || !spaFrame.contentWindow) return;
  const isUserAdmin = authModRef ? Boolean(authModRef.isAdmin()) : false;
  try {
    spaFrame.contentWindow.postMessage({ type: "GMDC_AUTH_STATE", isAdmin: isUserAdmin }, "*");
  } catch (e) {}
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

  document.body.prepend(backdropEl);
  document.body.prepend(sidebarEl);

  const mobileTitleEl = document.getElementById("mobileCompTitleText");
  if (mobileTitleEl) mobileTitleEl.textContent = comp.shortTitle;

  const closeMobile = () => {
    sidebarEl.classList.remove("mobile-open");
    backdropEl.classList.remove("active");
  };

  backdropEl.addEventListener("click", closeMobile);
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
    if (e.target.closest("#btnSidebarLogin")) {
      e.preventDefault();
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
      try { spaFrame.contentWindow.postMessage({ type: "GMDC_RECORDS_DB_HEADER_CMD", cmd }, "*"); } catch (err) {}
    }
  });

  window.addEventListener("hashchange", () => {
    const parsed = parseHash(window.location.hash);
    navigateTo(parsed.compId, parsed.viewKey);
  });

  window.addEventListener("message", (e) => {
    if (!e.data) return;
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
      notifySpaFrameAdminStatus();
    } else if (e.data.type === "GMDC_RECORDS_DB_HEADER_STATE") {
      updateMobileHeaderRecordsDbIcons(e.data);
    }
  });

  // 최초 방문 시 최신 대회(부산체육회장배) 성인부 대진표로 이동
  navigateTo(activeCompId, activeViewKey);

  // Auth 백그라운드 초기화
  updateSidebarUserProfile(null);
  loadAuthModule().then(mod => {
    mod.initAuth({
      onAuthChange: (authInfo) => {
        updateSidebarUserProfile(authInfo ? (authInfo.user || null) : null);
        notifySpaFrameAdminStatus();
      }
    });
    updateSidebarUserProfile(mod.getCurrentUser());
    notifySpaFrameAdminStatus();
  }).catch(() => {});
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initSidebar);
} else {
  initSidebar();
}
