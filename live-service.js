// ==========================================================================
// Geoje Swimmers - Real-time Competition Live Service & Estimation Engine
// 대회 당일 실시간 경기 순서, 시간 추론, 로컬 우선(Offline-First) & 스마트 병합 서비스
// ==========================================================================

import { getRacesData, getBracketMeta } from "./races-data.js?v=20261220v54";
import { getCompetitionById, getActiveCompetitionIdFromUrlOrStorage } from "./competitions.js?v=20261220v54";

const ACTIVE_COMP_ID = getActiveCompetitionIdFromUrlOrStorage();
const ACTIVE_COMP = getCompetitionById(ACTIVE_COMP_ID);

// 거제시장배 복구 데이터는 거제시장배 선택 시에만 지연 로드
let RESTORED_STUDENT_LIVE_STATUS_2026 = null;
let RESTORED_ADULT_LIVE_STATUS_2026 = null;
if (ACTIVE_COMP_ID === "geoje-2026") {
  const [stuMod, aduMod] = await Promise.all([
    import("./student-live-restored-2026.js?v=20261129v22"),
    import("./adult-live-restored-2026.js?v=20261129v22")
  ]);
  RESTORED_STUDENT_LIVE_STATUS_2026 = stuMod.RESTORED_STUDENT_LIVE_STATUS_2026;
  RESTORED_ADULT_LIVE_STATUS_2026 = aduMod.RESTORED_ADULT_LIVE_STATUS_2026;
}

// 배포된 Firestore 보안 규칙(match /attendance/{docId})과 즉시 호환되도록 attendance 컬렉션 내 전용 문서 사용
export const LIVE_COL_NAME = "attendance";

// ─── 비동기 지연 로딩(Lazy Loading) Firebase 컨텍스트 ────────────────────────
// 느린 인터넷 환경에서도 대진표 화면 렌더링이 절대 차단되지 않도록 Firebase SDK는 백그라운드에서 비동기 로드
let firestoreDepsPromise = null;

async function getFirestoreDeps() {
  if (!firestoreDepsPromise) {
    firestoreDepsPromise = Promise.all([
      import("./firebase-config.js?v=20261129v22"),
      import("https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js")
    ]).then(([cfgMod, fsMod]) => {
      const db = fsMod.getFirestore(cfgMod.firebaseApp);
      return {
        db,
        doc: fsMod.doc,
        getDoc: fsMod.getDoc,
        setDoc: fsMod.setDoc,
        onSnapshot: fsMod.onSnapshot
      };
    }).catch((err) => {
      firestoreDepsPromise = null;
      throw err;
    });
  }
  return firestoreDepsPromise;
}

function withTimeout(promise, ms = 4500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`FIRESTORE_TIMEOUT_${ms}MS`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export const VIRTUAL_MODE_KEY = "swimmers_virtual_mode_v1";
export const VIRTUAL_LINK_KEY = "swimmers_virtual_link_v1";

export function isVirtualModeEnabled() {
  try {
    return localStorage.getItem(VIRTUAL_MODE_KEY) === "true";
  } catch (e) {
    return false;
  }
}

export function setVirtualModeEnabled(enabled) {
  try {
    if (enabled) localStorage.setItem(VIRTUAL_MODE_KEY, "true");
    else localStorage.removeItem(VIRTUAL_MODE_KEY);
  } catch (e) {}
}

/**
 * 가상모드 내 동기화 방식 (기본값: true = 가상 링크모드, false = 단독모드)
 */
export function isVirtualLinkEnabled() {
  try {
    return localStorage.getItem(VIRTUAL_LINK_KEY) !== "false";
  } catch (e) {
    return true;
  }
}

export function setVirtualLinkEnabled(enabled) {
  try {
    localStorage.setItem(VIRTUAL_LINK_KEY, enabled ? "true" : "false");
  } catch (e) {}
}

function isVirtualSoloMode() {
  return isVirtualModeEnabled() && !isVirtualLinkEnabled();
}

function getActiveLiveColName() {
  return (isVirtualModeEnabled() && isVirtualLinkEnabled()) ? "competition_live_status" : LIVE_COL_NAME;
}

export function resetVirtualLiveStatus(division = 'adult') {
  try {
    localStorage.removeItem(getLocalCacheKey(division));
    sessionStorage.removeItem("swimmers_auto_notified_races_v1");
  } catch (e) {}
  const fresh = {
    ...getDefaultLiveStatus(division),
    last_action_type: 'reset',
    updated_at: new Date().toISOString()
  };
  writeLocalCache(division, fresh);
  notifyStatusListeners(division, fresh);
  if (isVirtualModeEnabled() && isVirtualLinkEnabled()) {
    saveLiveStatus(division, fresh).catch(() => {});
  }
  return fresh;
}

function getLiveDocId(division = 'adult') {
  if (isVirtualModeEnabled() && isVirtualLinkEnabled()) {
    return `virtual_live_status_${ACTIVE_COMP_ID}_${ACTIVE_COMP.singleSequence ? 'all' : division}`;   // 한 줄 순서 대회는 두 부가 한 문서
  }
  return (ACTIVE_COMP.liveDocIds && ACTIVE_COMP.liveDocIds[division]) || `live_status_${ACTIVE_COMP_ID}_${division}`;
}

function getLocalCacheKey(division = 'adult') {
  if (isVirtualModeEnabled()) {
    const suffix = isVirtualLinkEnabled() ? "vlink" : "vsolo";
    return `swimmers_${suffix}_live_${ACTIVE_COMP_ID}_${ACTIVE_COMP.singleSequence ? 'all' : division}`;
  }
  return (ACTIVE_COMP.localCacheKeys && ACTIVE_COMP.localCacheKeys[division]) || `swimmers_live_status_${ACTIVE_COMP_ID}_${division}`;
}

function readLocalCache(division = 'adult') {
  try {
    const raw = localStorage.getItem(getLocalCacheKey(division));
    if (raw) {
      return JSON.parse(raw);
    }
  } catch (e) {
    console.warn("[LiveStatus] localStorage read warning:", e);
  }
  return null;
}

function writeLocalCache(division = 'adult', statusObj) {
  try {
    if (statusObj) {
      localStorage.setItem(getLocalCacheKey(division), JSON.stringify(statusObj));
    }
  } catch (e) {
    console.warn("[LiveStatus] localStorage write warning:", e);
  }
}

// ─── 상태 변경 리스너 레지스트리 및 백그라운드 동기화 큐 상태 ─────────────────
const statusListeners = {
  adult: new Set(),
  student: new Set()
};

const hasEverFetchedRemote = {
  adult: false,
  student: false
};

const syncTimers = {
  adult: null,
  student: null
};

const isSyncingNow = {
  adult: false,
  student: false
};

// 실시간 구독이 오류로 끊겼음을 화면에 알린다 (부마다 한 번). 끊긴 구독은 저절로 살아나지 않으므로
// 화면은 'swimmers:live-sync-error' 이벤트를 듣고 새로고침을 안내한다.
const announcedSyncErrors = new Set();
function announceLiveSyncError(division, err) {
  if (announcedSyncErrors.has(division)) return;
  announcedSyncErrors.add(division);
  try {
    window.dispatchEvent(new CustomEvent('swimmers:live-sync-error', {
      detail: { division, message: (err && err.message) || String(err || '') }
    }));
  } catch (e) {
    console.warn("[LiveSync] 오류 알림 실패:", e);
  }
}

// 다른 기기가 경기 번호·상태를 바꾼 것을 받았을 때 화면에 알린다 (window 'swimmers:live-remote-change' 이벤트)
const lastAnnouncedAction = {};
function announceRemoteChange(division, localData, remoteData) {
  try {
    const la = remoteData && remoteData.last_action;
    if (!la || la.device_id === getDeviceId()) return;
    const key = `${la.device_id}|${la.at}`;
    if (lastAnnouncedAction[division] === key) return;
    const first = lastAnnouncedAction[division] === undefined;
    lastAnnouncedAction[division] = key;
    const prevIdx = Number(localData && localData.current_race_index) || 0;
    const detail = {
      division, lastAction: la, who: describeLastAction(la),
      fromRaceIndex: prevIdx, toRaceIndex: Number(remoteData.current_race_index) || 0,
      status: remoteData.status, initial: first
    };
    const targets = new Set([window]);
    try { if (window.top) targets.add(window.top); } catch (e) {}
    targets.forEach(w => { try { w.dispatchEvent(new CustomEvent('swimmers:live-remote-change', { detail })); } catch (e) {} });
    logLiveSync(`[LiveSync] 다른 기기 변경 ← ${detail.who}`, { from: prevIdx, to: detail.toRaceIndex, action: la.action, at: la.at });
  } catch (e) {}
}

function notifyStatusListeners(division, statusObj) {
  const set = statusListeners[division];
  if (!set) return;
  for (const cb of set) {
    try {
      cb(statusObj);
    } catch (e) {
      console.warn("[LiveStatus] listener error:", e);
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    ['adult', 'student'].forEach(div => {
      const local = readLocalCache(div);
      if (local && local.pending_sync) {
        scheduleBackgroundSync(div, 100);
      }
    });
  });
}

/**
 * 감독자 회의자료(4. 경기 스케줄) 기준 성인부(10/25 일) 공식 예정 휴식 2회:
 * 1) 접영 50m 종료 직후 (#59, 33-2번 다음 / #60 핀자유형 50m 전): 20분 휴식 (1,200초)
 * 2) 자유형 50m 종료 직후 (#139, 68번 다음 / #140 혼성 핀계영 300m 전): 10분 휴식 (600초)
 */
export const DEFAULT_ADULT_SCHEDULED_BREAKS = [
  {
    id: 'sched_brk_adult_59',
    after_race_index: 59,
    started_at: null,
    finished_at: null,
    duration_sec: 1200,
    scheduled_duration_sec: 1200,
    state: 'scheduled',
    label: '감독자회의 예정 휴식 (20분 · 접영 50m 종료 후)'
  },
  {
    id: 'sched_brk_adult_139',
    after_race_index: 139,
    started_at: null,
    finished_at: null,
    duration_sec: 600,
    scheduled_duration_sec: 600,
    state: 'scheduled',
    label: '감독자회의 예정 휴식 (10분 · 자유형 50m 종료 후)'
  }
];

function ensureAdultScheduledBreaks(statusObj) {
  if (ACTIVE_COMP_ID !== 'geoje-2026') return statusObj;
  if (!statusObj || statusObj.division !== 'adult') return statusObj;
  const existing = Array.isArray(statusObj.breaks) ? [...statusObj.breaks] : [];
  const removedIds = Array.isArray(statusObj.removed_scheduled_break_ids) ? statusObj.removed_scheduled_break_ids : [];

  for (const defBrk of DEFAULT_ADULT_SCHEDULED_BREAKS) {
    if (removedIds.includes(defBrk.id)) continue;
    const alreadyHas = existing.some(
      b => b && (b.id === defBrk.id || Number(b.after_race_index) === defBrk.after_race_index)
    );
    if (!alreadyHas) {
      existing.push({ ...defBrk });
    }
  }

  existing.sort((a, b) => (Number(a.after_race_index) || 0) - (Number(b.after_race_index) || 0));
  return {
    ...statusObj,
    breaks: existing
  };
}

/**
 * 대진표 DB 에 적힌 예정 휴식(예: 개회식)을 진행 상태에 넣는다. 지운 휴식(removed_scheduled_break_ids)은 다시 넣지 않는다.
 */
function ensureBracketScheduledBreaks(statusObj, division) {
  const meta = getBracketMeta(ACTIVE_COMP_ID, division);
  if (!statusObj || !meta) return statusObj;
  const metaBreaks = Array.isArray(meta.breaks) ? meta.breaks : [];
  const metaIds = new Set(metaBreaks.map(b => b.id || `sched_brk_${b.after}`));
  // 아직 시작하지 않은 대진표 예정 휴식은 지금 판(rev)에 맞춘다: 판에서 빠진 휴식은 지우고, 위치·시각은 새 판 값으로
  const existing = (Array.isArray(statusObj.breaks) ? statusObj.breaks : []).filter(x =>
    // (from_bracket 표시 전에 저장된 12.7 판의 개회식 휴식은 id 로 알아본다)
    !(x && (x.from_bracket || x.id === 'sched_brk_ceremony') && x.state === 'scheduled' && !metaIds.has(x.id))
  );
  const removedIds = Array.isArray(statusObj.removed_scheduled_break_ids) ? statusObj.removed_scheduled_break_ids : [];
  for (const b of metaBreaks) {
    const id = b.id || `sched_brk_${b.after}`;
    if (removedIds.includes(id)) continue;
    const idx = existing.findIndex(x => x && x.id === id);
    if (idx >= 0) {
      if (existing[idx].state === 'scheduled') {
        // 시작 전 예정 휴식은 운영자가 길이·이름을 바꿀 수 없으므로 길이·이름도 새 판 값으로 맞춘다
        existing[idx] = {
          ...existing[idx],
          after_race_index: Number(b.after),
          duration_sec: Number(b.sec) || 1200,
          scheduled_duration_sec: Number(b.sec) || 1200,
          label: b.label || existing[idx].label || '예정 휴식',
          planned_offset_sec: typeof b.o === 'number' ? b.o : null,
          from_bracket: true
        };
      }
      continue;
    }
    existing.push({
      id,
      after_race_index: Number(b.after),
      started_at: null,
      finished_at: null,
      duration_sec: Number(b.sec) || 1200,
      scheduled_duration_sec: Number(b.sec) || 1200,
      state: 'scheduled',
      label: b.label || '예정 휴식',
      planned_offset_sec: typeof b.o === 'number' ? b.o : null,  // 휴식 시작의 그 부 기준 시각
      from_bracket: true                                          // 대진표 DB 에서 온 예정 휴식 (판이 바뀌면 다시 맞춤)
    });
  }
  existing.sort((a, b) => (Number(a.after_race_index) || 0) - (Number(b.after_race_index) || 0));
  return { ...statusObj, breaks: existing };
}

function ensureScheduledBreaks(statusObj, division) {
  const withAdult = division === 'adult' ? ensureAdultScheduledBreaks(statusObj) : statusObj;
  return ensureBracketScheduledBreaks(withAdult, division);
}

/** 대회 공식 시작 시각 (대진표 DB 의 start → 대회 설정 startTime → 08:30) */
function getOfficialStartDate(division, referenceTime = new Date()) {
  const meta = getBracketMeta(ACTIVE_COMP_ID, division);
  const hm = (meta && meta.start) || ACTIVE_COMP.startTime || '08:30';
  const [h, m] = String(hm).split(':').map(Number);
  const d = new Date(referenceTime.getTime());
  d.setHours(Number.isFinite(h) ? h : 8, Number.isFinite(m) ? m : 30, 0, 0);
  return d;
}

/**
 * 이 경기에서 다음 경기 시작까지 걸리는 기준 시간(초).
 * 대진표에 그 부 시작 기준 누적 초(planned_offset_sec)가 있으면 그 차이를 쓴다.
 */
function plannedStepSec(races, i) {
  const r = races[i];
  const next = races[i + 1];
  if (r && next && typeof r.planned_offset_sec === 'number' && typeof next.planned_offset_sec === 'number') {
    return Math.max(0, next.planned_offset_sec - r.planned_offset_sec);
  }
  return (r && r.base_duration_sec) || 75;
}

/**
 * 기본 상태 객체 팩토리
 */
export function getDefaultLiveStatus(division = 'adult') {
  if (!isVirtualModeEnabled() && ACTIVE_COMP_ID === 'geoje-2026' && division === 'student') {
    return JSON.parse(JSON.stringify(RESTORED_STUDENT_LIVE_STATUS_2026));
  }
  if (!isVirtualModeEnabled() && ACTIVE_COMP_ID === 'geoje-2026' && division === 'adult') {
    return JSON.parse(JSON.stringify(RESTORED_ADULT_LIVE_STATUS_2026));
  }
  return ensureScheduledBreaks({
    division, // 'adult' | 'student'
    status: 'ready', // 'ready' | 'running' | 'paused' | 'finished'
    current_race_index: 0, // 0: 시작 전, 1: 1조 진행 중...
    started_at: null,
    current_race_started_at: null,
    is_paused: false,
    pause_started_at: null,
    total_paused_sec: 0,
    history: [],
    breaks: !isVirtualModeEnabled() && ACTIVE_COMP_ID === 'geoje-2026' && division === 'adult' ? DEFAULT_ADULT_SCHEDULED_BREAKS.map(b => ({ ...b })) : [],
    removed_scheduled_break_ids: [],
    pending_sync: false,
    updated_at: new Date().toISOString(),
    updated_by: isVirtualModeEnabled() ? '가상모드' : '현장 운영'
  }, division);
}

/**
 * 페이지 로드 직후 네트워크 대기 없이 즉시 사용할 초기 상태 반환
 * 브라우저 localStorage에 이전 시작 정보가 있으면 이를 우선 복원
 */
export function getInitialLiveStatus(division = 'adult') {
  const localData = readLocalCache(division);
  if (isVirtualModeEnabled()) {
    return (localData && typeof localData === 'object') ? localData : getDefaultLiveStatus(division);
  }
  if (ACTIVE_COMP_ID === 'geoje-2026' && division === 'student') {
    if (localData && Array.isArray(localData.history) && localData.history.length >= 232 && localData.status === 'finished') {
      return localData;
    }
    const restored = getDefaultLiveStatus('student');
    writeLocalCache('student', restored);
    return restored;
  }

  if (ACTIVE_COMP_ID === 'geoje-2026' && division === 'adult') {
    if (localData && Array.isArray(localData.history) && localData.history.length >= 141 && localData.status === 'finished') {
      return localData;
    }
    const restored = getDefaultLiveStatus('adult');
    writeLocalCache('adult', restored);
    return restored;
  }

  if (localData && typeof localData === 'object') {
    const ensured = ensureScheduledBreaks(localData, division);
    if (ensured.pending_sync) {
      scheduleBackgroundSync(division, 300);
    }
    return ensured;
  }

  return getDefaultLiveStatus(division);
}

/**
 * 초 단위 숫자를 "mm:ss" 형식으로 포맷
 */
export function formatMMSS(sec) {
  if (!sec || sec < 0) sec = 0;
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * 현재 시간을 "HH:mm:ss" 형식으로 반환
 */
export function getCurrentTimeStr(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Date 객체를 "HH:mm" 또는 "HH:mm:ss"로 포맷
 */
export function formatTimeHM(date, includeSeconds = false) {
  if (!date) return '-';
  const pad = n => String(n).padStart(2, '0');
  const h = pad(date.getHours());
  const m = pad(date.getMinutes());
  if (includeSeconds) {
    return `${h}:${m}:${pad(date.getSeconds())}`;
  }
  return `${h}:${m}`;
}

/**
 * 초 단위 숫자를 "M분 S초"로 포맷
 */
export function formatDuration(sec) {
  if (!sec || sec < 0) sec = 0;
  sec = Math.round(sec);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m === 0) return `${s}초`;
  return `${m}분 ${s}초`;
}

// ──────────────────────────────────────────────────────────────────────────
// 🔄 경기별 타임스탬프 스마트 병합 (Smart Merge Engine)
// 이전 정보가 로딩되지 않은 상태에서 다음 경기 시작을 먼저 기록했더라도,
// 추후 DB에서 도착한 이전 경기 시작 기록과 현재 로컬 기록을 경기 순번(race_index)별로 병합
// ──────────────────────────────────────────────────────────────────────────

function interpolateSpanHistory(races, startIdx, endIdx, startMs, endMs, isInterpolated = true) {
  if (startIdx > endIdx) return [];
  const totalElapsedSec = Math.max(endIdx - startIdx + 1, Math.round((endMs - startMs) / 1000));
  const spanIndices = [];
  for (let rIdx = startIdx; rIdx <= endIdx; rIdx++) spanIndices.push(rIdx);

  const weights = spanIndices.map(rIdx => {
    const rObj = races[rIdx - 1];
    return rObj ? (rObj.base_duration_sec || (rObj.is_relay ? 210 : 85)) : 85;
  });
  const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
  const allocated = weights.map(w => Math.max(1, Math.round((totalElapsedSec * w) / weightSum)));
  const diff = totalElapsedSec - allocated.reduce((a, b) => a + b, 0);
  allocated[allocated.length - 1] = Math.max(1, allocated[allocated.length - 1] + diff);

  const items = [];
  let cursorMs = startMs;
  const endIso = new Date(endMs).toISOString();
  spanIndices.forEach((rIdx, i) => {
    const dur = allocated[i];
    const sIso = new Date(cursorMs).toISOString();
    const fIso = (i === spanIndices.length - 1) ? endIso : new Date(cursorMs + dur * 1000).toISOString();
    items.push({
      race_index: rIdx,
      started_at: sIso,
      finished_at: fIso,
      duration_sec: dur,
      is_interpolated: isInterpolated
    });
    cursorMs += dur * 1000;
  });
  return items;
}

export function mergeLiveStatuses(remoteData, localData, division = 'adult') {
  if (!remoteData && !localData) return getDefaultLiveStatus(division);
  if (!remoteData) return ensureScheduledBreaks(localData, division);
  if (!localData) return ensureScheduledBreaks(remoteData, division);

  const races = getRacesData(ACTIVE_COMP_ID, division);
  const remoteTime = remoteData.updated_at ? new Date(remoteData.updated_at).getTime() : 0;
  const localTime = localData.updated_at ? new Date(localData.updated_at).getTime() : 0;

  // 로컬에 아직 DB에 반영되지 않은 조작(pending_sync)이 있거나 로컬이 더 최신이면 로컬 액션이 우선
  const localIsPrimary = Boolean(localData.pending_sync) || (localTime >= remoteTime);
  const primary = localIsPrimary ? localData : remoteData;
  const secondary = localIsPrimary ? remoteData : localData;

  // 전체 초기화(1조 취소) 액션이 로컬에서 방금 발생한 경우 그대로 반환
  if (localIsPrimary && localData.last_action_type === 'reset' && localData.status === 'ready') {
    const resetResult = {
      ...localData,
      division
    };
    return ensureScheduledBreaks(resetResult, division);
  }

  // 유효한 완료 히스토리 상한선 결정 (취소 액션인 경우 primary.current_race_index 미만까지만 허용)
  const maxCompletedIdx = primary.status === 'finished'
    ? races.length
    : Math.max(0, (primary.current_race_index || 0) - (primary.status === 'paused' ? 0 : 1));

  // 1. race_index 기준 히스토리 병합 (실측 기록 > 추정 보간 기록 우선)
  const histMap = new Map();

  const addHistoryList = (list, isFromPrimary) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item.race_index !== 'number') continue;
      if (item.race_index < 1 || item.race_index > maxCompletedIdx) continue;

      const existing = histMap.get(item.race_index);
      if (!existing) {
        histMap.set(item.race_index, { ...item });
      } else {
        // 기존 항목이 추정 보간(is_interpolated)이고 새 항목이 실측 기록이면 실측 기록으로 교체
        if (existing.is_interpolated && !item.is_interpolated) {
          histMap.set(item.race_index, { ...item });
        } else if (!existing.is_interpolated && item.is_interpolated) {
          // 실측 기록 유지
        } else if (isFromPrimary) {
          histMap.set(item.race_index, { ...item });
        }
      }
    }
  };

  addHistoryList(secondary.history, false);
  addHistoryList(primary.history, true);

  // 2. 핵심 시나리오: DB의 이전 정보(예: R조 진행 중)가 로딩되기 전에 로컬에서 다음 경기(L조, L > R) 시작을 먼저 누른 경우!
  // DB가 갖고 있던 R조의 실제 시작 시각(T_R)과 로컬에서 누른 L조의 시작 시각(T_L)을 연결하여 R~(L-1)조 소요시간을 정밀 산출
  const remIdx = Number(remoteData.current_race_index) || 0;
  const locIdx = Number(localData.current_race_index) || 0;
  if (
    localIsPrimary &&
    remIdx > 0 &&
    locIdx > remIdx &&
    remoteData.current_race_started_at &&
    localData.current_race_started_at
  ) {
    const remStartMs = new Date(remoteData.current_race_started_at).getTime();
    const locStartMs = new Date(localData.current_race_started_at).getTime();
    if (locStartMs > remStartMs) {
      const bridgedItems = interpolateSpanHistory(
        races,
        remIdx,
        locIdx - 1,
        remStartMs,
        locStartMs,
        locIdx - remIdx > 1
      );
      for (const bItem of bridgedItems) {
        const cur = histMap.get(bItem.race_index);
        if (!cur || cur.is_interpolated) {
          histMap.set(bItem.race_index, bItem);
        }
      }
    }
  }

  const mergedHistory = Array.from(histMap.values()).sort((a, b) => a.race_index - b.race_index);

  // 3. 휴게(breaks) 병합
  const breakMap = new Map();
  const removedIds = Array.from(new Set([
    ...(Array.isArray(remoteData.removed_scheduled_break_ids) ? remoteData.removed_scheduled_break_ids : []),
    ...(Array.isArray(localData.removed_scheduled_break_ids) ? localData.removed_scheduled_break_ids : [])
  ]));

  const stateRank = { scheduled: 1, running: 2, finished: 3 };
  const mergeBreakList = (list, isFromPrimary) => {
    if (!Array.isArray(list)) return;
    for (const brk of list) {
      if (!brk || !brk.id) continue;
      if (removedIds.includes(brk.id)) continue;
      const existing = breakMap.get(brk.id);
      if (!existing) {
        breakMap.set(brk.id, { ...brk });
      } else {
        const rExist = stateRank[existing.state] || 0;
        const rNew = stateRank[brk.state] || 0;
        if (isFromPrimary || rNew > rExist) {
          breakMap.set(brk.id, { ...brk });
        }
      }
    }
  };

  mergeBreakList(secondary.breaks, false);
  mergeBreakList(primary.breaks, true);

  let mergedBreaks = Array.from(breakMap.values()).sort(
    (a, b) => (Number(a.after_race_index) || 0) - (Number(b.after_race_index) || 0)
  );

  // 취소 액션이 있었던 경우 취소된 순번 이후의 비예정 휴게 정리
  if (localIsPrimary && localData.last_action_type === 'cancel') {
    const curIdx = primary.current_race_index || 1;
    mergedBreaks = mergedBreaks.filter(
      b => b.after_race_index < curIdx || b.state === 'scheduled' || String(b.id || '').startsWith('sched_brk_')
    );
  }

  const merged = {
    ...secondary,
    ...primary,
    division,
    started_at: primary.started_at || secondary.started_at || mergedHistory[0]?.started_at || null,
    history: mergedHistory,
    breaks: mergedBreaks,
    removed_scheduled_break_ids: removedIds,
    pending_sync: Boolean(localData.pending_sync),
    has_unmerged_interpolation: false,
    updated_at: primary.updated_at || new Date().toISOString()
  };

  return ensureScheduledBreaks(merged, division);
}

// ──────────────────────────────────────────────────────────────────────────
// 🔁 백그라운드 자동 재시도 동기화 큐 (Non-blocking Retry Sync Queue)
// ──────────────────────────────────────────────────────────────────────────

// 미전송 조작이 오래됐고(30초+) 그 뒤 다른 기기가 서버를 바꿨으면 → 내 예전 조작은 버리고 서버를 따른다
const STALE_PENDING_MS = 30000;
function isStalePendingVsRemote(local, remote) {
  if (!local || !local.pending_sync || !remote) return false;
  const lt = local.updated_at ? new Date(local.updated_at).getTime() : 0;
  const rt = remote.updated_at ? new Date(remote.updated_at).getTime() : 0;
  if (!(Date.now() - lt > STALE_PENDING_MS) || !(rt > lt)) return false;
  const rla = remote.last_action;
  return !rla || rla.device_id !== getDeviceId();
}

export function scheduleBackgroundSync(division = 'adult', delayMs = 0) {
  if (isVirtualSoloMode()) {
    logLiveSync(`[LiveSync] SEND SKIPPED (가상 단독모드)`, { division });
    return;
  }
  if (syncTimers[division]) {
    clearTimeout(syncTimers[division]);
    syncTimers[division] = null;
  }
  syncTimers[division] = setTimeout(() => {
    syncTimers[division] = null;
    runBackgroundSync(division);
  }, delayMs);
}

// 동기화 추적 기록: 평소 흐름은 개발자 도구의 '자세히(Verbose)' 단계에서만 보이고, 오류는 경고로 남긴다.
// 화면이 iframe 안에 있으므로 바깥 창의 콘솔에 찍는다.
function logLiveSync(...args) {
  const level = typeof args[0] === 'string' && args[0].includes(' ERROR ') ? 'warn' : 'debug';
  try {
    if (window.top && window.top.console && window.top.console[level]) {
      window.top.console[level](...args);
      return;
    }
  } catch (e) {}
  console[level](...args);
}

async function runBackgroundSync(division = 'adult') {
  if (isSyncingNow[division]) return;
  const localBefore = readLocalCache(division);
  if (!localBefore || !localBefore.pending_sync) return;

  isSyncingNow[division] = true;
  try {
    const { db, doc, getDoc, setDoc } = await withTimeout(getFirestoreDeps(), 5000);
    const colName = getActiveLiveColName();
    const docId = getLiveDocId(division);
    const docRef = doc(db, colName, docId);
    logLiveSync(`[LiveSync] SEND start → ${colName}/${docId}`, {
      raceIdx: localBefore.current_race_index,
      status: localBefore.status,
      virtual: isVirtualModeEnabled(),
      virtualLink: isVirtualLinkEnabled()
    });

    // 1. 서버의 이전 경기 시작 정보가 아직 로컬에 병합되지 않았다면 먼저 조회하여 스마트 병합 수행
    let remoteData = null;
    let getDocSucceeded = false;
    try {
      const snap = await withTimeout(getDoc(docRef), 4500);
      getDocSucceeded = true;
      hasEverFetchedRemote[division] = true;
      if (snap.exists()) {
        remoteData = snap.data();
      }
    } catch (readErr) {
      console.warn(`[LiveSync] getDoc delayed (${division}):`, readErr.message || readErr);
    }

    // 이미 서버에 들어간 내 조작이면 다시 쓰지 않는다
    //   (예전: 저장은 됐는데 '완료' 응답이 4.5초 안에 안 오면 실패로 보고 3.5초 뒤 또 저장 → 8초마다 같은 내용을 계속 다시 씀.
    //    그동안 이 기기의 예전 상태가 우선이라 다른 기기가 넘긴 경기 번호를 되돌릴 수도 있었다)
    const latestNow = readLocalCache(division) || localBefore;
    if (remoteData && remoteData.local_action_id && remoteData.local_action_id === latestNow.local_action_id) {
      const synced = { ...latestNow, ...remoteData, pending_sync: false, has_unmerged_interpolation: false };
      writeLocalCache(division, synced);
      notifyStatusListeners(division, synced);
      logLiveSync(`[LiveSync] SEND SKIP (이미 서버에 반영됨) → ${colName}/${docId}`, { raceIdx: synced.current_race_index });
      return;
    }
    if (remoteData && isStalePendingVsRemote(latestNow, remoteData)) {
      const adopted = { ...remoteData, pending_sync: false, has_unmerged_interpolation: false };
      writeLocalCache(division, adopted);
      notifyStatusListeners(division, adopted);
      logLiveSync(`[LiveSync] SEND DROP (오래된 미전송 조작 · 다른 기기가 그 뒤에 바꿈) → ${colName}/${docId}`, {
        localRaceIdx: latestNow.current_race_index, remoteRaceIdx: remoteData.current_race_index
      });
      return;
    }

    // 만약 브라우저를 처음 켜서 아직 DB의 이전 경기 기록을 한 번도 못 가져왔는데 중간 조를 눌러 보간된 데이터가 있다면,
    // 서버의 이전 기록을 덮어쓰지 않도록 getDoc이 성공할 때까지 재시도 대기
    const latestLocal = readLocalCache(division) || localBefore;
    if (!getDocSucceeded && !hasEverFetchedRemote[division] && latestLocal.has_unmerged_interpolation) {
      scheduleBackgroundSync(division, 3000);
      return;
    }

    // 2. 서버 데이터와 최신 로컬 데이터를 스마트 병합
    const mergedToSave = remoteData
      ? mergeLiveStatuses(remoteData, latestLocal, division)
      : { ...latestLocal };

    const syncedPayload = JSON.parse(JSON.stringify({
      ...mergedToSave,
      pending_sync: false,
      has_unmerged_interpolation: false,
      updated_at: new Date().toISOString()
    }));

    // 내 조작이면 '누가·무엇으로'도 함께 (병합 과정에서 빠지지 않게)
    if (latestLocal.last_action) syncedPayload.last_action = JSON.parse(JSON.stringify(latestLocal.last_action));

    // 3. Firestore에 병합본 저장 시도 (휴대폰 망이 느릴 때 4.5초는 짧아 저장됐는데도 실패로 보는 일이 잦았다 → 12초)
    await withTimeout(setDoc(docRef, syncedPayload, { merge: true }), 12000);
    logLiveSync(`[LiveSync] SEND OK → ${colName}/${docId}`, {
      raceIdx: syncedPayload.current_race_index,
      status: syncedPayload.status,
      updatedAt: syncedPayload.updated_at
    });

    // 4. 저장 도중 사용자가 또 다른 버튼을 누르지 않았는지 확인 후 동기화 완료(파란색 전환) 처리
    const currentLocalAfterWrite = readLocalCache(division);
    if (
      !currentLocalAfterWrite ||
      currentLocalAfterWrite.local_action_id === latestLocal.local_action_id
    ) {
      writeLocalCache(division, syncedPayload);
      notifyStatusListeners(division, syncedPayload);
    } else {
      // 저장하는 사이에 새로운 로컬 클릭이 발생했다면 즉시 다음 동기화 예약
      scheduleBackgroundSync(division, 300);
    }
  } catch (err) {
    logLiveSync(`[LiveSync] SEND ERROR (${division}):`, err.message || err);
    scheduleBackgroundSync(division, 3500);
  } finally {
    isSyncingNow[division] = false;
  }
}

/**
 * 실시간 상태 리스너 구독 (로컬 캐시 즉시 반환 + 백그라운드 Firestore 실시간 연동)
 */
export function subscribeLiveStatus(division, callback) {
  if (!statusListeners[division]) {
    statusListeners[division] = new Set();
  }
  statusListeners[division].add(callback);

  // 1. 네트워크를 기다리지 않고 브라우저가 기억하는 최신 상태를 0ms 만에 즉시 전달
  const initialStatus = getInitialLiveStatus(division);
  callback(initialStatus);

  // 가상 단독모드 시 Firestore 구독/쓰기를 완전히 차단하고 로컬 전용으로 동작 (가상 링크모드는 전용 가상 문서로 동기화)
  if (isVirtualSoloMode()) {
    logLiveSync(`[LiveSync] SUBSCRIBE SKIPPED (가상 단독모드)`, { division });
    return () => {
      if (statusListeners[division]) statusListeners[division].delete(callback);
    };
  }

  let unsubFirestore = null;
  let isCancelled = false;

  // 2. 백그라운드에서 Firestore 실시간 구독 연결
  getFirestoreDeps()
    .then(({ db, doc, setDoc, onSnapshot }) => {
      if (isCancelled) return;
      const colName = getActiveLiveColName();
      const docId = getLiveDocId(division);
      const docRef = doc(db, colName, docId);
      logLiveSync(`[LiveSync] SUBSCRIBE → ${colName}/${docId}`, {
        virtual: isVirtualModeEnabled(),
        virtualLink: isVirtualLinkEnabled()
      });
      unsubFirestore = onSnapshot(docRef, (snap) => {
        hasEverFetchedRemote[division] = true;
        const localData = readLocalCache(division);

        if (snap.exists()) {
          const remoteData = snap.data();
          logLiveSync(`[LiveSync] RECV ← ${colName}/${docId}`, {
            remoteRaceIdx: remoteData.current_race_index,
            remoteStatus: remoteData.status,
            remoteUpdatedAt: remoteData.updated_at,
            localPendingSync: Boolean(localData && localData.pending_sync),
            fromCache: snap.metadata?.fromCache
          });
          // 로컬에 미전송 조작(pending_sync)이 없으면 서버에서 방금 도착한 remoteData를 권위 상태로 즉시 채택
          // (기기 간 시계 오차로 인해 다른 기기의 순번 업데이트가 무시되는 버그 방지)
          const echoOfMine = Boolean(localData && localData.pending_sync && remoteData.local_action_id
            && remoteData.local_action_id === localData.local_action_id);
          const stale = !echoOfMine && isStalePendingVsRemote(localData, remoteData);
          if (stale) logLiveSync(`[LiveSync] DROP 오래된 미전송 조작 (다른 기기가 그 뒤에 바꿈)`, { localRaceIdx: localData.current_race_index, remoteRaceIdx: remoteData.current_race_index });
          let merged = (localData && localData.pending_sync && !echoOfMine && !stale)
            ? mergeLiveStatuses(remoteData, localData, division)
            : { ...mergeLiveStatuses(remoteData, null, division), pending_sync: false };
          if (echoOfMine) merged.local_action_id = localData.local_action_id;
          announceRemoteChange(division, localData, remoteData);
          if (!isVirtualModeEnabled() && ACTIVE_COMP_ID === 'geoje-2026' && division === 'student' && (!Array.isArray(merged?.history) || merged.history.length < 232 || merged.status !== 'finished')) {
            merged = getDefaultLiveStatus('student');
          }
          if (!isVirtualModeEnabled() && ACTIVE_COMP_ID === 'geoje-2026' && division === 'adult' && (!Array.isArray(merged?.history) || merged.history.length < 141 || merged.status !== 'finished')) {
            merged = getDefaultLiveStatus('adult');
            if (!Array.isArray(remoteData?.history) || remoteData.history.length < 141 || remoteData.status !== 'finished') {
              setDoc(docRef, merged, { merge: true }).catch(() => {});
            }
          }
          writeLocalCache(division, merged);
          notifyStatusListeners(division, merged);

          // 로컬에 미동기화 상태가 남아 있었다면 방금 받은 서버 데이터와 합쳐 즉시 DB 반영
          if (merged.pending_sync) {
            scheduleBackgroundSync(division, 100);
          }
        } else {
          logLiveSync(`[LiveSync] RECV EMPTY (문서 없음) ← ${colName}/${docId}`);
          const fallback = getInitialLiveStatus(division);
          notifyStatusListeners(division, fallback);
          if (fallback.pending_sync) {
            scheduleBackgroundSync(division, 100);
          }
        }
      }, (err) => {
        logLiveSync(`[LiveSync] SUBSCRIBE ERROR (${division}):`, err.message || err);
        notifyStatusListeners(division, getInitialLiveStatus(division));
        announceLiveSyncError(division, err);
      });
    })
    .catch((err) => {
      logLiveSync(`[LiveSync] FIRESTORE INIT ERROR (${division}):`, err.message || err);
      announceLiveSyncError(division, err);
    });

  return () => {
    isCancelled = true;
    statusListeners[division]?.delete(callback);
    if (typeof unsubFirestore === 'function') {
      unsubFirestore();
    }
  };
}

/**
 * 명부(DB) 실시간 구독 (로컬 캐시 우선 복원 + 백그라운드 구독)
 */
export function subscribeRosterDoc(division, callback) {
  const rosterCacheKey = `gmdc_roster_cache_${division}_2026`;
  try {
    const cachedRaw = localStorage.getItem(rosterCacheKey);
    if (cachedRaw) {
      callback(JSON.parse(cachedRaw));
    }
  } catch (e) {
    // ignore localStorage error
  }

  let unsubFirestore = null;
  let isCancelled = false;

  getFirestoreDeps()
    .then(({ db, doc, onSnapshot }) => {
      if (isCancelled) return;
      const docName = division === 'student' ? 'records_student_2026_01_01' : 'records_2026_01_01';
      const docRef = doc(db, 'gmdc_swim_club', docName);
      unsubFirestore = onSnapshot(docRef, (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          try {
            localStorage.setItem(rosterCacheKey, JSON.stringify(data));
          } catch (e) {
            // ignore
          }
          callback(data);
        }
      }, (err) => {
        console.warn(`[RosterDoc] Snapshot warning (${division}):`, err);
      });
    })
    .catch((err) => {
      console.warn(`[RosterDoc] Firestore init delayed (${division}):`, err);
    });

  return () => {
    isCancelled = true;
    if (typeof unsubFirestore === 'function') {
      unsubFirestore();
    }
  };
}

/**
 * Firestore에서 1회 상태 조회 (폴링/수동 새로고침용 — 타임아웃 적용으로 블로킹 방지)
 */
export async function fetchLiveStatus(division) {
  if (isVirtualSoloMode()) {
    const vData = getInitialLiveStatus(division);
    notifyStatusListeners(division, vData);
    return vData;
  }
  const localData = readLocalCache(division);
  if (localData && localData.pending_sync) {
    scheduleBackgroundSync(division, 0);
  }

  try {
    const { db, doc, getDoc } = await withTimeout(getFirestoreDeps(), 4000);
    const docRef = doc(db, getActiveLiveColName(), getLiveDocId(division));
    const snap = await withTimeout(getDoc(docRef), 4000);
    hasEverFetchedRemote[division] = true;
    if (snap.exists()) {
      const latestLocal = readLocalCache(division) || localData;
      let merged = (latestLocal && latestLocal.pending_sync)
        ? mergeLiveStatuses(snap.data(), latestLocal, division)
        : mergeLiveStatuses(snap.data(), null, division);
      if (!isVirtualModeEnabled() && ACTIVE_COMP_ID === 'geoje-2026' && division === 'student' && (!Array.isArray(merged?.history) || merged.history.length < 232 || merged.status !== 'finished')) {
        merged = getDefaultLiveStatus('student');
      }
      if (!isVirtualModeEnabled() && ACTIVE_COMP_ID === 'geoje-2026' && division === 'adult' && (!Array.isArray(merged?.history) || merged.history.length < 141 || merged.status !== 'finished')) {
        merged = getDefaultLiveStatus('adult');
      }
      writeLocalCache(division, merged);
      notifyStatusListeners(division, merged);
      return merged;
    }
  } catch (err) {
    console.warn("[LiveStatus] fetchLiveStatus warning (using local cache):", err.message || err);
  }

  return getInitialLiveStatus(division);
}

/**
 * 로컬 캐시에 즉시 저장하고 백그라운드 DB 동기화 큐에 등록
 */
// ── 누가·무엇으로 바꿨는지 (다른 기기가 받았을 때 "📡 ○○가 153-4로 넘김" 표시용) ──
const DEVICE_ID_KEY = 'swimmers_device_id_v1';
export function getDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) { id = `dev_${Math.random().toString(36).slice(2, 10)}`; localStorage.setItem(DEVICE_ID_KEY, id); }
    return id;
  } catch (e) { return 'dev_unknown'; }
}
export function getDeviceLabel() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  let kind = 'PC';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)) kind = '아이패드';
  else if (/iPhone/i.test(ua)) kind = '아이폰';
  else if (/Android/i.test(ua)) kind = /Mobile/i.test(ua) ? '안드로이드 폰' : '안드로이드 태블릿';
  else if (/Windows/i.test(ua)) kind = '윈도 PC';
  else if (/Macintosh/i.test(ua)) kind = '맥';
  let who = '';
  try {
    who = String(localStorage.getItem(`swimmers_my_name_v1_${ACTIVE_COMP_ID}`) || '').replace(/[<>]/g, '').trim();
  } catch (e) {}
  return who ? `${who}의 ${kind}` : kind;
}
// 바뀐 방법: buzzer(마이크 부저) · correction(마이크 안내 보정) · mic(마이크) · manual(손으로) · cancel · break · finish 등
const ACTION_SOURCE_LABEL = { buzzer: '마이크 부저', correction: '마이크 안내 보정', mic: '마이크', manual: '직접 누름' };
export function describeLastAction(la) {
  if (!la) return '';
  return `${la.device || '다른 기기'}${la.source ? `(${ACTION_SOURCE_LABEL[la.source] || la.source})` : ''}`;
}

export async function saveLiveStatus(division, newStatus, meta = {}) {
  const actionId = `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const soloVirtual = isVirtualSoloMode();
  const nowIso = new Date().toISOString();
  const payload = {
    ...newStatus,
    pending_sync: !soloVirtual,
    local_action_id: actionId,
    last_action: {
      device_id: getDeviceId(),
      device: getDeviceLabel(),
      source: meta.source || 'manual',
      action: newStatus.last_action_type || '',
      race_index: Number(newStatus.current_race_index) || 0,
      status: newStatus.status || '',
      at: nowIso
    },
    updated_at: nowIso
  };
  writeLocalCache(division, payload);
  notifyStatusListeners(division, payload);
  if (!soloVirtual) {
    scheduleBackgroundSync(division, 0);
  }
  return payload;
}

// ──────────────────────────────────────────────────────────────────────────
// 🚀 개별 경기 카드 [시작] / [취소] / [휴게] / [경기종료] 즉시 반영(Optimistic) 함수
// DB 통신을 기다리지 않고 0ms 만에 로컬 상태를 계산·반영하며, 백그라운드에서 DB와 병합·동기화
// ──────────────────────────────────────────────────────────────────────────

/**
 * 특정 경기 카드의 [시작 아이콘] 클릭 시 해당 조 즉시 시작 처리
 */
// opts.at: 실제 출발 시각 (마이크 부저 감지처럼 누른 시각이 아니라 소리가 난 시각을 기록할 때). 미래 시각은 쓰지 않는다.
export async function startRaceAt(division, targetRaceIndex, fallbackStatus = null, opts = {}) {
  const localData = readLocalCache(division);
  const current = mergeLiveStatuses(fallbackStatus, localData, division) || getDefaultLiveStatus(division);
  const races = getRacesData(ACTIVE_COMP_ID, division);
  const validIndex = Math.max(1, Math.min(races.length, Number(targetRaceIndex)));
  const atMs = opts && opts.at ? new Date(opts.at).getTime() : NaN;
  const now = Number.isFinite(atMs) && atMs <= Date.now() ? new Date(atMs) : new Date();
  const nowStr = now.toISOString();

  let history = Array.isArray(current.history) ? [...current.history] : [];
  let hasUnmergedInterpolation = Boolean(current.has_unmerged_interpolation);

  // 직전 진행 중이던 조가 있고, 그 다음/이후 조를 시작한 경우 직전(및 건너뛴 중간) 조 소요시간을 비례 배분하여 모두 기록
  if (current.status === 'running' && current.current_race_index > 0 && current.current_race_index < validIndex) {
    const startIdx = current.current_race_index;
    const endIdx = validIndex - 1;
    const prevStart = current.current_race_started_at
      ? new Date(current.current_race_started_at)
      : new Date(now.getTime() - (endIdx - startIdx + 1) * 75000);

    history = history.filter(h => h.race_index < startIdx || h.race_index > endIdx);
    const spanItems = interpolateSpanHistory(
      races,
      startIdx,
      endIdx,
      prevStart.getTime(),
      now.getTime(),
      endIdx > startIdx
    );
    history.push(...spanItems);
  } else if (current.current_race_index === 0 && validIndex > 1) {
    // 아직 이전 경기 정보가 로딩되지 않았거나 1조가 아닌 중간 조에서 바로 시작한 경우:
    // 공식 시작(08:30)부터 건너뛴 1~(validIndex-1)조까지 임시 보간(is_interpolated: true)으로 채워두고,
    // 추후 DB에서 실제 1~(validIndex-1)조 기록이 도착하면 mergeLiveStatuses가 실제 기록으로 자동 교체!
    const officialStart = getOfficialStartDate(division, now);
    const spanCount = validIndex - 1;
    const baseStartMs = officialStart.getTime() < now.getTime() - spanCount * 30000
      ? officialStart.getTime()
      : now.getTime() - spanCount * 85000;

    history = history.filter(h => h.race_index >= validIndex);
    const spanItems = interpolateSpanHistory(
      races,
      1,
      validIndex - 1,
      baseStartMs,
      now.getTime(),
      true
    );
    history.push(...spanItems);
    if (!hasEverFetchedRemote[division]) {
      hasUnmergedInterpolation = true;
    }
  }

  // targetRaceIndex 이후의 기존 히스토리는 정리
  history = history.filter(h => h.race_index < validIndex);

  // 진행 중이던 휴게가 있으면 종료 처리하고, validIndex 이후의 비예정(running/finished) 휴게는 정리하되 예정 휴식(scheduled)은 보존
  let breaks = Array.isArray(current.breaks) ? [...current.breaks] : [];
  breaks = breaks
    .filter(b => b.after_race_index < validIndex || b.state === 'scheduled')
    .map(b => {
      if (b.state === 'running') {
        const bStart = b.started_at ? new Date(b.started_at) : now;
        return {
          ...b,
          state: 'finished',
          finished_at: nowStr,
          duration_sec: Math.max(1, Math.round((now - bStart) / 1000))
        };
      }
      return b;
    });

  const newStatus = {
    ...current,
    division,
    status: 'running',
    current_race_index: validIndex,
    started_at: current.started_at || history[0]?.started_at || nowStr,
    current_race_started_at: nowStr,
    finished_at: null,
    is_paused: false,
    pause_started_at: null,
    history,
    breaks,
    last_action_type: 'advance',
    has_unmerged_interpolation: hasUnmergedInterpolation,
    updated_at: nowStr
  };

  return saveLiveStatus(division, newStatus, { source: (opts && opts.source) || 'manual' });
}

/**
 * 특정 경기 카드의 [시작 취소 아이콘] 클릭 시 해당 조 시작 즉시 취소 처리
 */
export async function cancelRaceAt(division, targetRaceIndex, fallbackStatus = null) {
  const localData = readLocalCache(division);
  const current = mergeLiveStatuses(fallbackStatus, localData, division) || getDefaultLiveStatus(division);
  const validIndex = Number(targetRaceIndex);
  const nowStr = new Date().toISOString();

  let history = Array.isArray(current.history) ? [...current.history] : [];
  let breaks = Array.isArray(current.breaks) ? [...current.breaks] : [];

  // 1조이거나 아직 시작 전이면 전체 대기 상태(ready)로 초기화
  if (validIndex <= 1 || current.current_race_index <= 1) {
    const resetState = {
      ...getDefaultLiveStatus(division),
      last_action_type: 'reset',
      has_unmerged_interpolation: false,
      updated_at: nowStr
    };
    return saveLiveStatus(division, resetState);
  }

  // 취소한 조 이상은 히스토리에서 제거하고 직전 조(validIndex - 1)로 복귀 (예정 휴식은 유지하거나 예정 상태로 복귀)
  const prevIndex = validIndex - 1;
  const prevHistoryItem = history.find(h => h.race_index === prevIndex);
  history = history.filter(h => h.race_index < prevIndex);
  breaks = breaks
    .filter(b => b.after_race_index < prevIndex || b.state === 'scheduled' || String(b.id || '').startsWith('sched_brk_'))
    .map(b => {
      if (b.after_race_index >= prevIndex && String(b.id || '').startsWith('sched_brk_')) {
        return {
          ...b,
          state: 'scheduled',
          started_at: null,
          finished_at: null,
          duration_sec: b.scheduled_duration_sec || b.duration_sec || 600
        };
      }
      return b;
    });

  const newStatus = {
    ...current,
    division,
    status: 'running',
    current_race_index: prevIndex,
    current_race_started_at: prevHistoryItem?.started_at || current.current_race_started_at || nowStr,
    finished_at: null,
    is_paused: false,
    pause_started_at: null,
    history,
    breaks,
    last_action_type: 'cancel',
    updated_at: nowStr
  };

  return saveLiveStatus(division, newStatus);
}

/**
 * 각 경기 [(휴)] 버튼 클릭 시: 해당 경기 바로 뒤에 '휴게 대기(scheduled)' 카드를 추가
 * (실제 시간 측정은 카드의 [▶ 휴게 시작] 버튼을 눌렀을 때 시작)
 */
export async function scheduleBreakAfter(division, afterIndex, fallbackStatus = null) {
  const localData = readLocalCache(division);
  const current = mergeLiveStatuses(fallbackStatus, localData, division) || getDefaultLiveStatus(division);
  const nowStr = new Date().toISOString();
  const validAfterIdx = Math.max(1, Number(afterIndex) || 1);

  let breaks = Array.isArray(current.breaks) ? [...current.breaks] : [];

  // 이미 해당 경기 직후에 대기/진행 중인 휴게 카드가 있으면 중복 추가하지 않음
  const existing = breaks.find(
    b => Number(b.after_race_index) === validAfterIdx && (b.state === 'scheduled' || b.state === 'running')
  );
  if (existing) {
    return current;
  }

  breaks.push({
    id: `custom_brk_${Date.now()}`,
    after_race_index: validAfterIdx,
    started_at: null,
    finished_at: null,
    duration_sec: 0,
    scheduled_duration_sec: 0,
    label: '휴게 대기',
    state: 'scheduled'
  });

  const newStatus = {
    ...current,
    division,
    breaks,
    last_action_type: 'break_schedule',
    updated_at: nowStr
  };

  return saveLiveStatus(division, newStatus);
}

/**
 * [휴게 시작] 버튼 클릭 시: 지정된 경기(또는 현재 진행 순서 / 예정 휴식 카드) 다음에 녹색 휴게 즉시 시작
 */
export async function startBreak(division, fallbackStatus = null, targetBreakId = null, explicitAfterIndex = null) {
  const localData = readLocalCache(division);
  const current = mergeLiveStatuses(fallbackStatus, localData, division) || getDefaultLiveStatus(division);
  const now = new Date();
  const nowStr = now.toISOString();

  let history = Array.isArray(current.history) ? [...current.history] : [];
  let breaks = Array.isArray(current.breaks) ? [...current.breaks] : [];

  // 이미 진행 중인 휴게가 있으면 그대로 반환
  if (breaks.some(b => b.state === 'running')) {
    return current;
  }

  const explicitIdx = Number(explicitAfterIndex);
  const targetAfterIdx = (Number.isFinite(explicitIdx) && explicitIdx > 0)
    ? explicitIdx
    : (current.current_race_index > 0 ? current.current_race_index : 1);

  const scheduledMatch = targetBreakId
    ? breaks.find(b => b.id === targetBreakId)
    : breaks.find(b => b.state === 'scheduled' && Number(b.after_race_index) === targetAfterIdx);

  const afterIndex = scheduledMatch
    ? Number(scheduledMatch.after_race_index)
    : targetAfterIdx;

  // 현재 경기가 진행 중이었다면 해당 경기를 완료 처리하여 히스토리에 기록
  if (current.status === 'running' && current.current_race_index > 0) {
    let prevDuration = 75;
    if (current.current_race_started_at) {
      const prevStart = new Date(current.current_race_started_at);
      prevDuration = Math.max(1, Math.round((now - prevStart) / 1000));
    }
    history = history.filter(h => h.race_index !== current.current_race_index);
    history.push({
      race_index: current.current_race_index,
      started_at: current.current_race_started_at || nowStr,
      finished_at: nowStr,
      duration_sec: prevDuration,
      is_interpolated: false
    });
  }

  if (scheduledMatch) {
    breaks = breaks.map(b => b.id === scheduledMatch.id ? {
      ...b,
      started_at: nowStr,
      finished_at: null,
      state: 'running'
    } : b);
  } else {
    const breakItem = {
      id: `brk_${Date.now()}`,
      after_race_index: afterIndex,
      started_at: nowStr,
      finished_at: null,
      duration_sec: 0,
      state: 'running'
    };
    breaks.push(breakItem);
  }

  const newStatus = {
    ...current,
    division,
    status: 'paused',
    current_race_index: afterIndex,
    started_at: current.started_at || nowStr,
    is_paused: true,
    pause_started_at: nowStr,
    history,
    breaks,
    last_action_type: 'break',
    updated_at: nowStr
  };

  return saveLiveStatus(division, newStatus);
}

/**
 * [휴게 종료] 버튼 클릭 시: 휴게 카드를 완료 기록으로 남기고 바로 다음 순번 경기를 자동 시작
 */
export async function endBreak(division, breakId, fallbackStatus = null) {
  const localData = readLocalCache(division);
  const current = mergeLiveStatuses(fallbackStatus, localData, division) || getDefaultLiveStatus(division);
  const races = getRacesData(ACTIVE_COMP_ID, division);
  const now = new Date();
  const nowStr = now.toISOString();

  let breaks = Array.isArray(current.breaks) ? [...current.breaks] : [];
  let targetAfterIndex = current.current_race_index || 1;

  breaks = breaks.map(b => {
    if ((breakId && b.id === breakId) || (!breakId && b.state === 'running')) {
      targetAfterIndex = b.after_race_index || targetAfterIndex;
      const bStart = b.started_at ? new Date(b.started_at) : now;
      const dur = Math.max(1, Math.round((now - bStart) / 1000));
      return {
        ...b,
        state: 'finished',
        finished_at: nowStr,
        duration_sec: dur
      };
    }
    return b;
  });

  const nextRaceIndex = Math.min(races.length, targetAfterIndex + 1);

  const newStatus = {
    ...current,
    division,
    status: 'running',
    current_race_index: nextRaceIndex,
    started_at: current.started_at || nowStr,
    current_race_started_at: nowStr,
    is_paused: false,
    pause_started_at: null,
    breaks,
    last_action_type: 'advance',
    updated_at: nowStr
  };

  return saveLiveStatus(division, newStatus);
}

/**
 * [휴게 취소] 버튼 클릭 시: 해당 휴게 카드를 삭제하고 이전 상태로 복귀
 */
export async function cancelBreak(division, breakId, fallbackStatus = null) {
  const localData = readLocalCache(division);
  const current = mergeLiveStatuses(fallbackStatus, localData, division) || getDefaultLiveStatus(division);
  const nowStr = new Date().toISOString();

  let breaks = Array.isArray(current.breaks) ? [...current.breaks] : [];
  let removedScheduledIds = Array.isArray(current.removed_scheduled_break_ids)
    ? [...current.removed_scheduled_break_ids]
    : [];
  const targetBreak = breaks.find(b => (breakId && b.id === breakId) || (!breakId && b.state === 'running'));

  if (targetBreak && String(targetBreak.id || '').startsWith('sched_brk_') && targetBreak.state !== 'scheduled') {
    breaks = breaks.map(b => b === targetBreak ? {
      ...b,
      state: 'scheduled',
      started_at: null,
      finished_at: null,
      duration_sec: b.scheduled_duration_sec || b.duration_sec || 600
    } : b);
  } else {
    if (targetBreak && String(targetBreak.id || '').startsWith('sched_brk_')) {
      if (!removedScheduledIds.includes(targetBreak.id)) {
        removedScheduledIds.push(targetBreak.id);
      }
    }
    breaks = breaks.filter(b => b !== targetBreak);
  }

  const stillHasRunningBreak = breaks.some(b => b.state === 'running');
  const nextStatus = stillHasRunningBreak
    ? 'paused'
    : (current.current_race_index > 0 ? 'running' : 'ready');

  const newStatus = {
    ...current,
    division,
    status: nextStatus,
    is_paused: stillHasRunningBreak,
    pause_started_at: stillHasRunningBreak ? current.pause_started_at : null,
    breaks,
    removed_scheduled_break_ids: removedScheduledIds,
    last_action_type: 'break_cancel',
    updated_at: nowStr
  };

  return saveLiveStatus(division, newStatus);
}

/**
 * 마지막 경기 이후 [🏁 경기종료] 버튼 클릭 시:
 * 현재 진행 중인 마지막 조(또는 남은 조들)의 소요시간을 기록하고 전체 대회를 완료(finished) 상태로 전환
 */
export async function finishAllRaces(division, fallbackStatus = null) {
  const localData = readLocalCache(division);
  const current = mergeLiveStatuses(fallbackStatus, localData, division) || getDefaultLiveStatus(division);
  const races = getRacesData(ACTIVE_COMP_ID, division);
  const totalRaces = races.length;
  const now = new Date();
  const nowStr = now.toISOString();

  let history = Array.isArray(current.history) ? [...current.history] : [];
  let breaks = Array.isArray(current.breaks) ? [...current.breaks] : [];

  const startIdx = current.current_race_index > 0 ? current.current_race_index : 1;
  const endIdx = totalRaces;

  if (startIdx <= endIdx) {
    const prevStart = current.current_race_started_at
      ? new Date(current.current_race_started_at)
      : new Date(now.getTime() - (endIdx - startIdx + 1) * 75000);

    history = history.filter(h => h.race_index < startIdx || h.race_index > endIdx);
    const spanItems = interpolateSpanHistory(
      races,
      startIdx,
      endIdx,
      prevStart.getTime(),
      now.getTime(),
      endIdx > startIdx
    );
    history.push(...spanItems);
  }

  breaks = breaks.map(b => {
    if (b.state === 'running') {
      const bStart = b.started_at ? new Date(b.started_at) : now;
      return {
        ...b,
        state: 'finished',
        finished_at: nowStr,
        duration_sec: Math.max(1, Math.round((now - bStart) / 1000))
      };
    }
    return b;
  });

  const lastHistoryItem = history.find(h => h.race_index === totalRaces);

  const newStatus = {
    ...current,
    division,
    status: 'finished',
    current_race_index: totalRaces,
    started_at: current.started_at || history[0]?.started_at || nowStr,
    current_race_started_at: lastHistoryItem?.started_at || current.current_race_started_at || nowStr,
    finished_at: nowStr,
    is_paused: false,
    pause_started_at: null,
    history,
    breaks,
    last_action_type: 'finish',
    updated_at: nowStr
  };

  return saveLiveStatus(division, newStatus);
}

/**
 * [↩ 경기종료 취소] 버튼 클릭 시:
 * 전 경기 종료(finished) 상태를 해제하고 마지막 조(totalRaces) 진행 중(running) 상태로 복귀
 */
export async function cancelFinishAllRaces(division, fallbackStatus = null) {
  const localData = readLocalCache(division);
  const current = mergeLiveStatuses(fallbackStatus, localData, division) || getDefaultLiveStatus(division);
  const races = getRacesData(ACTIVE_COMP_ID, division);
  const totalRaces = races.length;
  const nowStr = new Date().toISOString();

  let history = Array.isArray(current.history) ? [...current.history] : [];
  const lastHistoryItem = history.find(h => h.race_index === totalRaces);
  history = history.filter(h => h.race_index < totalRaces);

  const newStatus = {
    ...current,
    division,
    status: 'running',
    current_race_index: totalRaces,
    current_race_started_at: lastHistoryItem?.started_at || current.current_race_started_at || nowStr,
    finished_at: null,
    is_paused: false,
    pause_started_at: null,
    history,
    last_action_type: 'cancel',
    updated_at: nowStr
  };

  return saveLiveStatus(division, newStatus);
}

// ──────────────────────────────────────────────────────────────────────────
// 🧠 실시간 시간 추론 엔진 (Pace-Adaptive Real-time Estimation)
// ──────────────────────────────────────────────────────────────────────────

/**
 * opts.notBefore: 이 부가 시작 전일 때 첫 경기를 이 시각보다 앞당기지 않는다
 *   (예: 학생부 다음에 치르는 성인부 — 학생부 예상 종료 시각을 넘긴다)
 */
export function calculateScheduleEstimates(races, status, referenceTime = new Date(), opts = {}) {
  const currentIndex = status.current_race_index || 0;
  const isStarted = status.status === 'running' || status.status === 'paused' || status.status === 'finished';
  const history = status.history || [];
  const breaks = Array.isArray(status.breaks) ? status.breaks : [];
  const activeBreak = breaks.find(b => b.state === 'running') || null;

  // 1. 히스토리 매핑: race_index -> history item
  const historyMap = new Map();
  for (const h of history) {
    historyMap.set(h.race_index, h);
  }

  // 2. 개인전 / 단체전 평균 경기 진행속도 계산 (완료 기록 없을 시 기본 예상치: 개인 75초=01:15, 단체 180초=03:00)
  const indivDurations = [];
  const relayDurations = [];
  for (const h of history) {
    if (!h || typeof h.duration_sec !== 'number' || h.duration_sec <= 0) continue;
    const r = races[h.race_index - 1];
    if (r && r.is_relay) {
      relayDurations.push(h.duration_sec);
    } else {
      indivDurations.push(h.duration_sec);
    }
  }

  const avgIndivSec = indivDurations.length > 0
    ? Math.round(indivDurations.reduce((a, b) => a + b, 0) / indivDurations.length)
    : 75;
  const avgRelaySec = relayDurations.length > 0
    ? Math.round(relayDurations.reduce((a, b) => a + b, 0) / relayDurations.length)
    : 180;

  // 3. 동적 속도 계수(Pace Factor) 계산 (최근 5개 완료 조 기준)
  let paceFactor = 1.0;
  if (history.length > 0) {
    const recentHistory = history.slice(-5);
    let actualSum = 0;
    let baseSum = 0;

    for (const h of recentHistory) {
      actualSum += h.duration_sec;
      const race = races[h.race_index - 1];
      baseSum += (race ? race.base_duration_sec : 75);
    }

    if (baseSum > 0 && actualSum > 0) {
      paceFactor = actualSum / baseSum;
      paceFactor = Math.min(2.0, Math.max(0.6, paceFactor));
    }
  }

  // 4. 현재 조 경과 시간 및 남은 예상 시간 계산
  let currentRaceElapsed = 0;
  let currentRaceRemaining = 0;
  if (!activeBreak && isStarted && currentIndex > 0 && currentIndex <= races.length && status.current_race_started_at) {
    const curStart = new Date(status.current_race_started_at);
    currentRaceElapsed = Math.max(0, Math.round((referenceTime - curStart) / 1000));
    const currentBase = plannedStepSec(races, currentIndex - 1) * paceFactor;
    currentRaceRemaining = Math.max(10, Math.round(currentBase - currentRaceElapsed));
  }

  // 5. 미래 예상 누적 시각 초기화 (대회 시작 전에는 공식 시작 시각 기준)
  //    planned_offset_sec 는 그 부 시작(meta.start)부터의 누적 초 — 첫 경기 값(보통 0)만큼 더한다
  const officialStartDate = getOfficialStartDate(status.division || (races[0]?.division === '학생부' ? 'student' : 'adult'), referenceTime);

  let futureAccumDate;
  if (!isStarted || currentIndex === 0) {
    futureAccumDate = new Date(officialStartDate.getTime());
    const firstOffset = races[0] && typeof races[0].planned_offset_sec === 'number' ? races[0].planned_offset_sec : 0;
    futureAccumDate.setSeconds(futureAccumDate.getSeconds() + firstOffset);
    if (opts.notBefore instanceof Date && !isNaN(opts.notBefore) && opts.notBefore > futureAccumDate) {
      futureAccumDate = new Date(opts.notBefore.getTime());
    }
  } else {
    futureAccumDate = new Date(referenceTime.getTime());
    if (currentRaceRemaining > 0) {
      futureAccumDate.setSeconds(futureAccumDate.getSeconds() + currentRaceRemaining);
    }
  }

  const breaksByAfterMap = new Map();
  const computedBreaks = breaks.map(b => ({ ...b }));
  for (const b of computedBreaks) {
    const aIdx = Number(b.after_race_index) || 1;
    if (!breaksByAfterMap.has(aIdx)) breaksByAfterMap.set(aIdx, []);
    breaksByAfterMap.get(aIdx).push(b);
  }

  const advanceForAttachedBreaks = (raceIdx, isFutureOrCurrent) => {
    const list = breaksByAfterMap.get(raceIdx);
    if (!list || list.length === 0) return;
    for (const b of list) {
      if (b.state === 'scheduled') {
        if (isFutureOrCurrent) {
          const estStart = new Date(futureAccumDate.getTime());
          // 휴식이 이 부의 다음 경기보다 앞서 (다른 부 경기 사이에서) 시작하면 그만큼 앞당겨 표시
          const nextRace = races[raceIdx];
          if (typeof b.planned_offset_sec === 'number' && nextRace && typeof nextRace.planned_offset_sec === 'number') {
            const earlySec = Math.max(0, nextRace.planned_offset_sec - b.planned_offset_sec) * paceFactor;
            estStart.setSeconds(estStart.getSeconds() - Math.round(earlySec));
          }
          b.estimated_started_at = estStart.toISOString();
          const dur = Number(b.duration_sec || b.scheduled_duration_sec || 600);
          futureAccumDate.setSeconds(futureAccumDate.getSeconds() + dur);
          b.estimated_finished_at = new Date(estStart.getTime() + dur * 1000).toISOString();
        } else {
          const h = historyMap.get(raceIdx);
          if (h && h.finished_at) {
            b.estimated_started_at = h.finished_at;
          }
        }
      } else if (b.state === 'running' && isFutureOrCurrent) {
        const bStart = b.started_at ? new Date(b.started_at) : referenceTime;
        const elapsed = Math.max(0, Math.round((referenceTime - bStart) / 1000));
        const expectedTotal = Number(b.scheduled_duration_sec || b.duration_sec || 0);
        const remain = Math.max(0, expectedTotal - elapsed);
        if (remain > 0) {
          futureAccumDate.setSeconds(futureAccumDate.getSeconds() + remain);
        }
      }
    }
  };

  const result = [];
  for (let i = 0; i < races.length; i++) {
    const race = races[i];
    const raceIdx = race.race_index;

    if (!isStarted || currentIndex === 0) {
      const thisEstimatedStart = new Date(futureAccumDate.getTime());
      result.push({
        ...race,
        state: 'waiting',
        actual_started_at: null,
        estimated_start_time: thisEstimatedStart,
        display_time: `예상 ${formatTimeHM(thisEstimatedStart)}`,
        is_current: false
      });

      const thisBaseDuration = plannedStepSec(races, i) * paceFactor;
      futureAccumDate.setSeconds(futureAccumDate.getSeconds() + Math.round(thisBaseDuration));
      advanceForAttachedBreaks(raceIdx, true);
    } else if (
      raceIdx < currentIndex ||
      (status.status === 'finished' && raceIdx <= currentIndex) ||
      (activeBreak && raceIdx <= activeBreak.after_race_index)
    ) {
      const h = historyMap.get(raceIdx);
      const startD = h && h.started_at ? new Date(h.started_at) : null;
      const durSec = h && typeof h.duration_sec === 'number' ? h.duration_sec : null;
      const timeWithDur = startD
        ? (durSec !== null ? `${formatTimeHM(startD, true)}(${formatMMSS(durSec)})` : formatTimeHM(startD, true))
        : '완료';
      result.push({
        ...race,
        state: 'finished',
        actual_started_at: h ? h.started_at : null,
        estimated_start_time: startD,
        display_time: timeWithDur,
        display_time_plain: startD ? formatTimeHM(startD, true) : '완료',
        is_current: false
      });
      advanceForAttachedBreaks(raceIdx, activeBreak && raceIdx === activeBreak.after_race_index);
    } else if (raceIdx === currentIndex && !activeBreak) {
      const startD = status.current_race_started_at ? new Date(status.current_race_started_at) : referenceTime;
      result.push({
        ...race,
        state: status.is_paused ? 'paused' : 'running',
        actual_started_at: status.current_race_started_at,
        estimated_start_time: startD,
        display_time: formatTimeHM(startD, true),
        elapsed_sec: currentRaceElapsed,
        is_current: true
      });
      advanceForAttachedBreaks(raceIdx, true);
    } else {
      const thisEstimatedStart = new Date(futureAccumDate.getTime());
      result.push({
        ...race,
        state: 'waiting',
        actual_started_at: null,
        estimated_start_time: thisEstimatedStart,
        display_time: `예상 ${formatTimeHM(thisEstimatedStart)}`,
        is_current: false
      });

      const thisBaseDuration = plannedStepSec(races, i) * paceFactor;
      futureAccumDate.setSeconds(futureAccumDate.getSeconds() + Math.round(thisBaseDuration));
      advanceForAttachedBreaks(raceIdx, true);
    }
  }

  // 이 부의 예상 종료 시각: 끝났으면 실제 종료 시각, 진행 중이면 지금보다 이르지 않게,
  // 아직 시작 전이면 계획 그대로 (대회 전날 오후에 열어도 다음 부 예상이 '지금'으로 밀리지 않게)
  const notStartedYet = !isStarted || currentIndex === 0;
  const estimatedEndAt = status.status === 'finished'
    ? new Date(status.finished_at || referenceTime)
    : notStartedYet
      ? new Date(futureAccumDate.getTime())
      : new Date(Math.max(futureAccumDate.getTime(), referenceTime.getTime()));

  return {
    races: result,
    currentIndex,
    estimated_end_at: estimatedEndAt,
    paceFactor,
    currentRaceElapsed,
    avgIndivSec,
    avgRelaySec,
    breaks: computedBreaks,
    activeBreak
  };
}
