// ==========================================================================
// Geoje Swimmers - Compact Real-time Live Schedule Controller
// 1열: [순번] [남/여] [종목] [시작시간][시작 아이콘][시작 취소 아이콘]
// 2열: [1레인선수(들)] [2레인선수(들)] [3레인선수(들)] [4레인선수(들)]
// ==========================================================================

import { getRacesData } from "./races-data.js?v=20261221v55";
import { showManagedToast } from "./toast-log.js?v=20261221v55";
import { textMatches } from "./hangul-search.js?v=20261221v55";
import { getDisplayPrefs, shortenEventTitle, shortenGender, withHeatSuffix, displayTeamName, DISPLAY_PREFS_KEY } from "./display-prefs.js?v=20261218v3";
import { getCompetitionById, getActiveCompetitionIdFromUrlOrStorage } from "./competitions.js?v=20261221v55";
import {
  getUserTeamConfig,
  saveUserTeamConfig,
  isIndividualTeam,
  getMySwimmerName,
  saveMySwimmerName,
  getAllTeamsFromRaces,
  findTeamsBySwimmerName,
  getLocalPhone,
  saveLocalPhone,
  callSwimmerByName,
  sendCallAlert,
  sendAutoRaceCallNotifications,
  playAlertBeep,
  showSystemNotification
} from "./user-team-store.js?v=20261208v2";
import { getRaceAlertPrefs, computeRaceAlerts, computePhotoAlerts, firePhotoAlerts, createAlertDrawer, fireDueAlerts, fmtHM, RACE_ALERT_PREFS_KEY } from "./race-alerts.js?v=20261221v55";

const ACTIVE_COMP_ID = getActiveCompetitionIdFromUrlOrStorage();
const ACTIVE_COMP = getCompetitionById(ACTIVE_COMP_ID);
let USER_TEAM_CFG = getUserTeamConfig(ACTIVE_COMP_ID, ACTIVE_COMP.ourTeams || []);
let ACTIVE_OUR_ENTRIES = USER_TEAM_CFG.entries.length > 0 ? USER_TEAM_CFG.entries : (ACTIVE_COMP.ourTeams || []);
// '개인'은 팀이 아니므로 팀 이름으로는 맞추지 않는다 (개인 출전 선수는 이름으로만 우리 팀에 든다)
let ACTIVE_OUR_TEAMS = new Set(ACTIVE_OUR_ENTRIES.filter(e => !isIndividualTeam(e)));

function reloadUserTeamConfig() {
  USER_TEAM_CFG = getUserTeamConfig(ACTIVE_COMP_ID, ACTIVE_COMP.ourTeams || []);
  ACTIVE_OUR_ENTRIES = USER_TEAM_CFG.entries.length > 0 ? USER_TEAM_CFG.entries : (ACTIVE_COMP.ourTeams || []);
  ACTIVE_OUR_TEAMS = new Set(ACTIVE_OUR_ENTRIES.filter(e => !isIndividualTeam(e)));
}

function hasSavedLocalTeamConfig() {
  try {
    return localStorage.getItem(`swimmers_local_team_cfg_v1_${ACTIVE_COMP_ID}`) !== null;
  } catch (e) {
    return false;
  }
}

function isOurEntry(entry) {
  if (!entry) return false;
  return (!isIndividualTeam(entry.team) && ACTIVE_OUR_TEAMS.has(entry.team)) || ACTIVE_OUR_TEAMS.has(entry.name);
}
import { 
  subscribeLiveStatus, subscribeRosterDoc, fetchLiveStatus, getDefaultLiveStatus, getInitialLiveStatus,
  startRaceAt, cancelRaceAt, scheduleBreakAfter, startBreak, endBreak, cancelBreak,
  finishAllRaces, cancelFinishAllRaces,
  calculateScheduleEstimates, formatMMSS, formatTimeHM,
  isVirtualModeEnabled, setVirtualModeEnabled, isVirtualLinkEnabled, setVirtualLinkEnabled, resetVirtualLiveStatus
} from "./live-service.js?v=20261221v55";

// 모집요강(5. 경기 일정 및 순서) 기준 부별 종목 순서 매핑
const PROSPECTUS_EVENT_ORDER = {
  student: {
    '계영 200m': 1,
    '접영 50m': 2,
    '배영 50m': 3,
    '평영 50m': 4,
    '자유형 50m': 5,
    '혼계영 200m': 6
  },
  adult: {
    '핀접영 50m': 1,
    '배영 50m': 2,
    '계영 200m': 3,
    '접영 50m': 4,
    '핀자유형 50m': 5,
    '평영 50m': 6,
    '혼계영 200m': 7,
    '자유형 50m': 8,
    '혼성핀계영 300m': 9
  }
};

// ─── 기본 명부 및 단체전 영자 데이터 (Firestore 실시간 동기화 전 즉시 사용) ───
const DEFAULT_STUDENT_ROSTER = [
  { id: 1, age: "8", group: "2그룹", gender: "남", name: "배건우", team: "거제야르" },
  { id: 2, age: "9", group: "3그룹", gender: "남", name: "김예준", team: "거제야르" },
  { id: 3, age: "9", group: "3그룹", gender: "남", name: "한고준", team: "거제야르" },
  { id: 4, age: "10", group: "4그룹", gender: "남", name: "손민재", team: "거제야르" },
  { id: 5, age: "10", group: "4그룹", gender: "여", name: "이유빈", team: "거제야르" },
  { id: 20, age: "11", group: "5그룹", gender: "남", name: "김하준", team: "거제야르" },
  { id: 6, age: "11", group: "5그룹", gender: "남", name: "양서진", team: "거제야르" },
  { id: 7, age: "11", group: "5그룹", gender: "남", name: "이우리", team: "거제야르" },
  { id: 8, age: "11", group: "5그룹", gender: "여", name: "김서윤", team: "거제야르" },
  { id: 9, age: "11", group: "5그룹", gender: "여", name: "류다윤", team: "거제야르" },
  { id: 10, age: "11", group: "5그룹", gender: "여", name: "이나라", team: "거제야르" },
  { id: 11, age: "11", group: "5그룹", gender: "여", name: "이은서", team: "거제야르" },
  { id: 12, age: "11", group: "5그룹", gender: "여", name: "지혜람", team: "거제야르" },
  { id: 13, age: "11", group: "5그룹", gender: "여", name: "한예진", team: "거제야르" },
  { id: 14, age: "12", group: "6그룹", gender: "남", name: "김루민", team: "거제야르" },
  { id: 15, age: "12", group: "6그룹", gender: "남", name: "오태훈", team: "거제야르" },
  { id: 16, age: "15", group: "7그룹", gender: "남", name: "박현민", team: "거제야르" },
  { id: 17, age: "13", group: "7그룹", gender: "남", name: "이선우", team: "거제야르" },
  { id: 18, age: "13", group: "7그룹", gender: "여", name: "안서윤", team: "거제야르" },
  { id: 19, age: "14", group: "7그룹", gender: "여", name: "정채윤", team: "거제야르" },
  { id: 21, age: "8", group: "2그룹", gender: "여", name: "이설하", team: "거제야르" },
  { id: 22, age: "8", group: "2그룹", gender: "여", name: "지상희", team: "거제야르" },
  { id: 23, age: "10", group: "4그룹", gender: "남", name: "이승후", team: "거제야르" },
  { id: 24, age: "8", group: "2그룹", gender: "남", name: "이서빈", team: "거제야르" }
];

const DEFAULT_ADULT_ROSTER = [
  { id: 1, group: "1그룹", gender: "남", name: "박슬우", team: "거제몽꾸" },
  { id: 2, group: "1그룹", gender: "남", name: "이지훈", team: "거제몽꾸" },
  { id: 4, group: "1그룹", gender: "남", name: "조성찬", team: "거제몽꾸" },
  { id: 5, group: "1그룹", gender: "여", name: "이지호", team: "거제몽꾸" },
  { id: 6, group: "2그룹", gender: "여", name: "추성비", team: "거제몽꾸" },
  { id: 7, group: "2그룹", gender: "여", name: "이영경", team: "거제몽꾸" },
  { id: 8, group: "3그룹", gender: "남", name: "안재홍", team: "거제몽꾸" },
  { id: 9, group: "3그룹", gender: "여", name: "노언영", team: "거제몽꾸" },
  { id: 10, group: "3그룹", gender: "여", name: "최이슬", team: "거제몽꾸" },
  { id: 11, group: "4그룹", gender: "남", name: "고석보", team: "거제몽꾸" },
  { id: 12, group: "4그룹", gender: "남", name: "김기용", team: "거제몽꾸" },
  { id: 13, group: "4그룹", gender: "남", name: "김준영", team: "거제몽꾸" },
  { id: 14, group: "4그룹", gender: "남", name: "손철수", team: "거제몽꾸" },
  { id: 15, group: "4그룹", gender: "남", name: "안상준", team: "거제몽꾸" },
  { id: 16, group: "4그룹", gender: "남", name: "양승진", team: "거제야르" },
  { id: 17, group: "4그룹", gender: "남", name: "이도형", team: "거제야르" },
  { id: 18, group: "4그룹", gender: "남", name: "정서현", team: "거제야르" },
  { id: 19, group: "4그룹", gender: "여", name: "김상희", team: "거제야르" },
  { id: 20, group: "4그룹", gender: "여", name: "박다유", team: "거제몽꾸" },
  { id: 21, group: "4그룹", gender: "여", name: "손혜정", team: "거제몽꾸" },
  { id: 22, group: "4그룹", gender: "여", name: "심민경", team: "거제야르" },
  { id: 23, group: "4그룹", gender: "여", name: "여수연", team: "거제야르" },
  { id: 24, group: "4그룹", gender: "여", name: "이미영", team: "거제몽꾸" },
  { id: 25, group: "4그룹", gender: "여", name: "이은희", team: "거제야르" },
  { id: 26, group: "5그룹", gender: "남", name: "박재홍", team: "거제몽꾸" },
  { id: 27, group: "5그룹", gender: "남", name: "박진홍", team: "거제몽꾸" },
  { id: 28, group: "5그룹", gender: "남", name: "서충근", team: "거제몽꾸" },
  { id: 29, group: "5그룹", gender: "남", name: "성지경", team: "거제몽꾸" },
  { id: 30, group: "5그룹", gender: "남", name: "이경열", team: "거제몽꾸" },
  { id: 31, group: "5그룹", gender: "여", name: "김애란", team: "거제야르" },
  { id: 32, group: "5그룹", gender: "여", name: "박선화", team: "거제몽꾸" },
  { id: 33, group: "5그룹", gender: "여", name: "전경미", team: "거제몽꾸" },
  { id: 34, group: "6그룹", gender: "남", name: "박봉권", team: "거제몽꾸" },
  { id: 35, group: "6그룹", gender: "남", name: "성환용", team: "거제몽꾸" },
  { id: 36, group: "6그룹", gender: "여", name: "송원자", team: "거제몽꾸" },
  { id: 37, group: "6그룹", gender: "여", name: "최지희", team: "거제몽꾸" },
  { id: 38, group: "6그룹", gender: "남", name: "권순용", team: "거제야르" },
  { id: 39, group: "2그룹", gender: "남", name: "정성민", team: "거제야르" },
  { id: 42, group: "5그룹", gender: "남", name: "서정찬", team: "거제몽꾸" },
  { id: 43, group: "4그룹", gender: "남", name: "윤주권", team: "거제야르" }
];

// 현재 DB 기준 단체전 영자 구성 기본값
let adultPinnedRelays = {
  A: {
    combo1: ['이지훈', '서충근', '박재홍', '이지호', '전경미', '박선화'],
    combo2: ['박슬우', '안상준', '김기용', '서정찬'],
    combo3: ['이영경', '손혜정', '이미영', '송원자'],
    combo4: { back: '조성찬', breast: '서정찬', fly: '안상준', free: '박재홍' },
    combo5: { back: '전경미', breast: '이미영', fly: '이지호', free: '손혜정' }
  },
  B: {
    combo1: ['정서현', '권순용', '이도형', '김애란', '여수연', '김상희'],
    combo2: ['정서현', '권순용', '양승진', '정성민'],
    combo3: ['이은희', '김애란', '김상희', '심민경'],
    combo4: { back: '정서현', breast: '권순용', fly: '윤주권', free: '정성민' },
    combo5: { back: '심민경', breast: '이은희', fly: '김애란', free: '김상희' }
  }
};

let studentPinnedRelays = {
  combo1: ['배건우', '손민재', '양서진', '김루민'],
  combo2: ['지상희', '이유빈', '지혜람', '이은서'],
  combo3: { back: '김하준', breast: '김예준', fly: '양서진', free: '이서빈' },
  combo4: { back: '김서윤', breast: '이유빈', fly: '류다윤', free: '이설하' }
};

let studentRosterMap = new Map(DEFAULT_STUDENT_ROSTER.map(s => [s.name, s]));
let adultRosterList = [...DEFAULT_ADULT_ROSTER];

// ─── Module State ──────────────────────────────────────────────────────────
let currentDivision = 'adult'; // 'adult' | 'student'
// 한 줄 순서 대회(singleSequence): 대진표 하나(대회요강 > 대진표, div=all)로 진행하고
// 보기만 '전체 / 학생부 / 성인부(일반부)'로 고른다. 고른 보기는 기기에 기억한다.
let divisionView = 'all';   // 'all' | 'student' | 'adult'
const DIVISION_VIEW_KEY = `swimmers_bracket_division_view_${ACTIVE_COMP_ID}`;
let currentRaces = getRacesData(ACTIVE_COMP_ID, "adult");
let liveStatus = null;
let calculatedSchedule = null;
let unsubscribeStatus = null;
// 학생부 다음에 이어서 치르는 성인부: 학생부 진행 상태를 함께 보고 성인부 예상 시작을 학생부 예상 종료 뒤로 맞춘다
let precedingStatus = null;
let unsubscribePreceding = null;
let unsubscribeRoster = null;

let toastTimeoutId = null;
let searchQuery = '';

// [요약] 보기: 우리 팀·내 경기만 보인다. 대회별로 이 기기에 기억한다.
const SUMMARY_VIEW_KEY = `swimmers_summary_view_v1_${ACTIVE_COMP_ID}`;
let isSummaryView = false;
try { isSummaryView = localStorage.getItem(SUMMARY_VIEW_KEY) === '1'; } catch (e) {}

// ─── DOM References ────────────────────────────────────────────────────────
const elLiveMainContainer = document.getElementById('liveMainContainer');
const elLiveControllerCard = document.getElementById('liveControllerCard');
const elCtrlCurrentNo = document.getElementById('ctrlCurrentNo');
const elCtrlCurrentEvent = document.getElementById('ctrlCurrentEvent');
const elBtnScrollCurrentRace = document.getElementById('btnScrollCurrentRace');
const elBtnToggleSummary = document.getElementById('btnToggleSummary');
const elBtnDownloadScheduleImage = document.getElementById('btnDownloadScheduleImage');
const elBtnManualRefresh = document.getElementById('btnManualRefresh');

const elCtrlSearchBox = document.getElementById('ctrlSearchBox');
const elInputSearch = document.getElementById('inputSearchSwimmer');
const elBtnClearSearch = document.getElementById('btnClearSearch');
const elSwimmerSuggestDropdown = document.getElementById('swimmerSuggestDropdown');

const elRacesContainer = document.getElementById('racesListContainer');

// Student Modal DOM
const elStudentModal = document.getElementById('studentInfoModal');
const elBtnCloseStudentModal = document.getElementById('btnCloseStudentModal');
const elModalStudentName = document.getElementById('modalStudentName');
const elModalStudentMeta = document.getElementById('modalStudentMeta');

// Toast DOM
const elLiveToastBar = document.getElementById('liveToastBar');
const elToastMessage = document.getElementById('toastMessage');

// Floating Stroke Order Bar DOM
const elFloatingStrokeBar = document.getElementById('floatingStrokeOrderBar');
const elFsbVerticalPanel = document.getElementById('fsbVerticalPanel');
const elBtnToggleFsbVertical = document.getElementById('btnToggleFsbVertical');
const elFsbStepsTrack = document.getElementById('fsbStepsTrack');
const elBtnCloseFloatingStrokeBar = document.getElementById('btnCloseFloatingStrokeBar');
let isFsbExpanded = false;
let fsbOpenDrawerKey = null; // 현재 세부 순서 서랍이 열려 있는 종목 key (재클릭 시 접힘)
let fsbForcedStepKey = null;
let fsbForcedStepUntil = 0;

const STROKE_SHORT_LABELS = {
  '핀접영': '핀접',
  '핀자유형': '핀자',
  '혼성핀계영': '혼성핀',
  '울트라핀': '핀계영',
  '계영': '계영',
  '혼계영': '혼계영',
  '자유형': '자유형',
  '배영': '배영',
  '평영': '평영',
  '접영': '접영'
};

function getStrokeDisplayName(stroke, distance) {
  if (stroke === '울트라핀') return `울트라핀(핀계영) ${distance || '200m'}`;
  return `${stroke || ''} ${distance || ''}`.trim();
}

function getShortGenderLabel(gender) {
  if (gender === '남자') return '남';
  if (gender === '여자') return '여';
  if (gender === '혼성') return '남·여';
  return gender || '';
}

function detectSubOrderPattern(subOrders) {
  if (!Array.isArray(subOrders) || subOrders.length < 3) return '';
  let genderSwitches = 0;
  let groupRepeatsAfterSwitch = 0;
  for (let i = 1; i < subOrders.length; i++) {
    if (subOrders[i].gender !== subOrders[i - 1].gender) {
      genderSwitches++;
      if (subOrders[i].group === subOrders[i - 1].group) {
        groupRepeatsAfterSwitch++;
      }
    }
  }
  if (groupRepeatsAfterSwitch >= 1 || genderSwitches >= 2) {
    return '연령별 → 성별 (남·여 교차)';
  }
  return '성별 → 연령별';
}

/**
 * 현재 대진표(currentRaces)에 실제 등장하는 순서 그대로 종목 단계 및 세부 배치 순서(연령×성별 / 성별×연령)를 동적 생성
 */
function buildDynamicStrokeSteps(races) {
  const steps = [];
  const stepMap = new Map();

  for (const r of (races || [])) {
    const strokeKey = r.stroke || '기타';
    let step = stepMap.get(strokeKey);
    if (!step) {
      step = {
        key: strokeKey,
        shortLabel: STROKE_SHORT_LABELS[strokeKey] || strokeKey,
        displayName: getStrokeDisplayName(strokeKey, r.distance),
        firstRaceIndex: r.race_index,
        lastRaceIndex: r.race_index,
        firstMatchNo: r.primary_match_no,
        lastMatchNo: r.primary_match_no,
        raceCount: 0,
        subOrders: []
      };
      stepMap.set(strokeKey, step);
      steps.push(step);
    }
    step.lastRaceIndex = r.race_index;
    step.lastMatchNo = r.primary_match_no;
    step.raceCount++;

    const gLabel = getShortGenderLabel(r.gender);
    const grpLabel = r.group || r.division || '';
    const subKey = `${r.gender || ''}|${grpLabel}`;
    const lastSub = step.subOrders[step.subOrders.length - 1];

    if (lastSub && lastSub.subKey === subKey) {
      lastSub.lastRaceIndex = r.race_index;
      lastSub.lastMatchNo = r.primary_match_no;
      lastSub.raceCount++;
      if (r.has_our_swimmer) lastSub.hasOurTeam = true;
    } else {
      step.subOrders.push({
        subKey,
        gender: r.gender || '',
        group: grpLabel,
        label: `${gLabel} ${grpLabel}`.trim(),
        firstRaceIndex: r.race_index,
        lastRaceIndex: r.race_index,
        firstMatchNo: r.primary_match_no,
        lastMatchNo: r.primary_match_no,
        raceCount: 1,
        hasOurTeam: Boolean(r.has_our_swimmer)
      });
    }
  }

  steps.forEach((st, idx) => {
    st.orderNo = idx + 1;
    st.fullLabel = `${idx + 1}. ${st.displayName} (${st.firstMatchNo}~${st.lastMatchNo}번)`;
    st.patternLabel = detectSubOrderPattern(st.subOrders);
  });

  return steps;
}

let cachedDynamicSteps = [];
let cachedDynamicStepsSource = null;

function getCurrentDivisionStrokeSteps() {
  if (cachedDynamicStepsSource !== currentRaces) {
    cachedDynamicSteps = buildDynamicStrokeSteps(currentRaces);
    cachedDynamicStepsSource = currentRaces;
  }
  return cachedDynamicSteps;
}

let fsbClosedAtScrollY = null;
let fsbLastActiveStepKey = null;
let fsbLastDivision = null;
let fsbScrollRafId = null;

// ──────────────────────────────────────────────────────────────────────────
//  Initialization
// ──────────────────────────────────────────────────────────────────────────

function init() {
  const urlParams = new URLSearchParams(window.location.search);
  const divParam = urlParams.get('div');
  if (divParam === 'student' || divParam === 'adult') {
    currentDivision = divParam;
  }
  if (ACTIVE_COMP.singleSequence) {
    // 진행 문서·경기 목록은 두 부가 같다 → 안에서는 'adult' 이름으로 쓰고, 보기만 고른다
    if (divParam === 'all' || !divParam) currentDivision = 'adult';
    let saved = null;
    try { saved = localStorage.getItem(DIVISION_VIEW_KEY); } catch (e) {}
    divisionView = ['all', 'student', 'adult'].includes(saved) ? saved
      : (divParam === 'student' || divParam === 'adult' ? divParam : 'all');
  }

  if (elInputSearch && ACTIVE_COMP.ourTeams && ACTIVE_COMP.ourTeams.length > 0) {
    elInputSearch.placeholder = `${ACTIVE_COMP.ourTeams.join('·')}·선수 이름 또는 순번·종목 검색 (클릭 시 추천)`;
  }
  const btnSource = document.getElementById('btnScheduleSourceLink');
  if (btnSource && ACTIVE_COMP.scheduleSourceUrl) {
    btnSource.href = ACTIVE_COMP.scheduleSourceUrl;
    btnSource.style.display = 'inline-flex';
  }
  renderVirtualModeBanner();
  applyLiveControlLock();
  applyDisplayPrefsToChrome();
  setupFixedControllerOffset();
  setupHeaderAutoHide();
  setupDivisionView(currentDivision);
  bindEvents();
  startCountdownTimer();

  // 느린 인터넷 환경에서도 대진표가 0ms 만에 먼저 표시되도록 인증 모듈은 백그라운드에서 비동기 초기화
  import("./auth.js?v=20261208v2")
    .then(mod => {
      liveAuthMod = mod;
      const ret = mod.initAuth({ onAuthChange: applyLiveControlLock });
      applyLiveControlLock();
      return ret;
    })
    .catch(err => console.warn("[LiveSchedule] Auth init delayed:", err));
}

let liveAuthMod = null;

// 완료 경기의 "09:12:30(1:40)" 에서 소요시간은 설정 > 기본 설정의 '경기당 소요시간 보기'(기본 꺼짐)일 때만 보인다.
function raceTimeText(race) {
  const t = race.display_time || '';
  if (getDisplayPrefs().showRaceDuration) return t;
  return race.display_time_plain || t;
}

// 다른 화면(설정)에서 표시 설정을 바꾸면 대진표를 바로 다시 그린다.
window.addEventListener('storage', (e) => {
  if (e.key === DISPLAY_PREFS_KEY) {
    try { applyDisplayPrefsToChrome(); updateUI(); } catch (err) {}
  }
  if (e.key === RACE_ALERT_PREFS_KEY) {
    try { updateUI(); } catch (err) {}
  }
  // 로그인하면 바깥 화면이 계정의 내 이름·우리 팀을 이 기기에 저장한다 → 요약·추천·호출에 바로 반영
  if (e.key === `swimmers_my_name_v1_${ACTIVE_COMP_ID}` || e.key === `swimmers_local_team_cfg_v1_${ACTIVE_COMP_ID}`) {
    try { reloadUserTeamConfig(); updateUI(); } catch (err) {}
  }
});
try {
  if (window.top && window.top !== window) {
    window.top.addEventListener('storage', (e) => {
      if (e.key === DISPLAY_PREFS_KEY) {
        try { applyDisplayPrefsToChrome(); updateUI(); } catch (err) {}
      }
      if (e.key === RACE_ALERT_PREFS_KEY) {
        try { updateUI(); } catch (err) {}
      }
    });
  }
} catch (e) {}

// 실시간 진행 상태 구독이 오류로 끊기면 알린다 (그 뒤로는 화면이 저절로 바뀌지 않는다)
window.addEventListener('swimmers:live-sync-error', () => {
  showToast('실시간 연결이 끊겼습니다. 화면을 새로고침해 주세요.');
});

// 실제 경기 진행 기록(Firestore 실시간 상태)을 바꾸는 버튼들
const LIVE_CONTROL_ACTIONS = new Set([
  'start-race', 'cancel-race', 'break-after-race',
  'start-scheduled-break', 'end-break', 'cancel-break',
  'finish-all-races', 'cancel-finish-all'
]);

// 로그인한 사용자만 경기 진행 조작(▶·휴게·취소 버튼, 마이크 자동 진행)을 볼 수 있다.
// 그 가운데 관리자이거나 가상모드(연습용 문서)일 때만 조작할 수 있다.
function canControlLive() {
  const loggedIn = Boolean(liveAuthMod && typeof liveAuthMod.isLoggedIn === 'function' && liveAuthMod.isLoggedIn());
  if (!loggedIn) return false;
  if (isVirtualModeEnabled()) return true;
  return typeof liveAuthMod.isAdmin === 'function' && liveAuthMod.isAdmin();
}

function applyLiveControlLock() {
  document.body.classList.toggle('live-control-locked', !canControlLive());
  updateAudioAssistVisibility();
  updateDataUsageVisibility();
}

// 데이터 사용량 모니터 (로그인 사용자). 마이크 자동 진행 패널 바로 위에 뜬다. 모듈은 로그인했을 때만 불러온다.
let dataUsageMonitor = null;
let dataUsageLoading = null;
function updateDataUsageVisibility() {
  const loggedIn = Boolean(liveAuthMod && typeof liveAuthMod.isLoggedIn === 'function' && liveAuthMod.isLoggedIn());
  if (!loggedIn) { if (dataUsageMonitor) dataUsageMonitor.setVisible(false); return; }
  if (dataUsageMonitor) { dataUsageMonitor.setVisible(true); return; }
  if (dataUsageLoading) return;
  dataUsageLoading = import("./data-usage-monitor.js?v=20261221v55").then(mod => {
    dataUsageMonitor = mod.createDataUsageMonitor({
      compId: ACTIVE_COMP_ID,
      miniHost: document.querySelector('.ctrl-sync-group')   // 작게 표시할 때 아이콘이 들어갈 상단 헤더
    });
    dataUsageMonitor.setVisible(Boolean(liveAuthMod && liveAuthMod.isLoggedIn && liveAuthMod.isLoggedIn()));
  }).catch(err => {
    console.warn('[DataUsage] 불러오기 실패:', err);
    dataUsageLoading = null;
  });
}

/**
 * 경기 시작 (카드의 [시작] 버튼과 마이크 자동 진행이 함께 쓴다).
 * opts.at: 실제 출발 시각(부저가 울린 때), opts.reason: 알림 글에 붙일 까닭
 */
// 마이크(부저)로 넘길 때 여러 기기가 같은 부저를 들은 경우를 막는 기준
//   한 경기는 아무리 짧아도 이보다 길다 (50m 가장 빠른 조도 25초 이상) — 이 안에 새로 시작된 경기가 있으면 같은 부저로 본다
const MIC_SAME_BUZZER_SEC = 20;

/** 서버의 최신 진행 상태 (다른 기기가 방금 넘겼는지 보려고). 못 받으면 지금 들고 있는 것 */
async function freshestLiveStatus() {
  let fresh = null;
  try { fresh = await fetchLiveStatus(currentDivision); } catch (e) {}
  const t = s => Date.parse((s && s.updated_at) || '') || 0;
  return fresh && t(fresh) >= t(liveStatus) ? fresh : liveStatus;
}

/**
 * 마이크 부저로 경기를 넘겨도 되는지 (노트북·휴대폰·도우미 폰이 함께 마이크를 켠 경우)
 *  - 다른 기기가 이미 같은 부저로 넘겼으면(지금 경기가 부저 시각 ±20초 안에 시작됨) 넘기지 않는다
 *  - 다른 기기가 이미 이 경기 또는 그 뒤까지 넘겼으면 되돌리지 않는다 (늦게 받은 상태로 덮어쓰지 않게)
 * @returns 넘기면 안 되는 이유 (괜찮으면 '')
 */
async function micStartBlockedReason(raceIdx, atMs) {
  const s = await freshestLiveStatus();
  if (s && s !== liveStatus) { liveStatus = s; }
  const cur = Number(s && s.current_race_index) || 0;
  const running = s && (s.status === 'running' || s.status === 'paused');
  const curNo = (currentRaces[cur - 1] || {}).primary_match_no || `${cur}번째`;
  if (running && cur >= raceIdx) return `이미 ${curNo} 경기가 진행 중이라 넘기지 않음 (다른 기기가 먼저 넘김)`;
  const startedMs = Date.parse((s && s.current_race_started_at) || '');
  if (running && Number.isFinite(startedMs) && Number.isFinite(atMs) && Math.abs(startedMs - atMs) < MIC_SAME_BUZZER_SEC * 1000) {
    return `${curNo} 경기가 이 부저 무렵(${Math.round(Math.abs(startedMs - atMs) / 1000)}초 차)에 이미 시작돼 같은 부저로 보고 넘기지 않음`;
  }
  return '';
}

async function startRaceFromUi(raceIdx, opts = {}) {
  const raceObj = currentRaces[raceIdx - 1];
  if (!raceObj) throw new Error(`${raceIdx}번째 경기가 없습니다`);
  // 마이크가 새 부저로 넘기는 경우만 검사한다 (사람이 누른 시작·나중에 안내로 바로잡는 보정은 그대로)
  const atMs = opts.at != null ? new Date(opts.at).getTime() : NaN;
  //   opts.source: "buzzer"(새 부저) · "correction"(같은 부저를 안내로 바로잡음 — 막지 않음). source 가 없던 예전 코드는 reason 글자로 가린다
  const isNewBuzzer = opts.source ? opts.source === 'buzzer' : !/보정/.test(String(opts.reason || ''));
  if (Number.isFinite(atMs) && isNewBuzzer) {
    const why = await micStartBlockedReason(raceIdx, atMs);
    if (why) {
      updateUI();
      throw new Error(why);
    }
  }
  const prevIdx = Number(liveStatus?.current_race_index || 0);
  liveStatus = await startRaceAt(currentDivision, raceIdx, liveStatus, {
    at: opts.at,
    source: opts.source || (opts.reason ? 'mic' : 'manual')   // 다른 기기에 "○○(마이크 부저)가 넘김"으로 보인다
  });
  updateUI();
  showToast(`[${raceObj.primary_match_no}번] 경기가 시작되었습니다.${opts.reason ? ` (마이크: ${opts.reason})` : ''}`);

  // 순번이 앞으로 진행될 때(raceIdx > prevIdx): 14경기 전 구간에 새로 진입한 경기들(건너뛴 구간 포함, 이미 지나간 경기는 제외) 자동 알림 발송
  // 가상 단독모드에서는 다른 기기로 자동 알림을 보내지 않음 (가상 링크모드에서는 가상 채널로 송수신)
  const isVirtualOn = isVirtualModeEnabled();
  const shouldSendAuto = !isVirtualOn || isVirtualLinkEnabled();
  if (shouldSendAuto && raceIdx > prevIdx) {
    const fromIdx = Math.max(raceIdx + 1, prevIdx > 0 ? prevIdx + 15 : 15);
    const toIdx = Math.min(currentRaces.length, raceIdx + 14);
    for (let tIdx = fromIdx; tIdx <= toIdx; tIdx++) {
      const targetRace = currentRaces[tIdx - 1];
      if (targetRace) {
        const remainDiff = tIdx - raceIdx;
        sendAutoRaceCallNotifications(ACTIVE_COMP_ID, currentDivision, targetRace, remainDiff, {
          isVirtual: isVirtualOn
        }).catch(() => {});
      }
    }
  }
}

// 마이크 자동 진행 (관리자만 · 노트북 크롬). 모듈은 관리자일 때만 불러온다.
let audioAssist = null;
let audioAssistLoading = null;
function updateAudioAssistVisibility() {
  const allowed = canControlLive();
  if (!allowed) { if (audioAssist) audioAssist.setVisible(false); return; }
  if (audioAssist) { audioAssist.setVisible(true); return; }
  if (audioAssistLoading) return;
  audioAssistLoading = import("./live-audio-assist.js?v=20261221v55").then(mod => {
    audioAssist = mod.createAudioAssist({
      compId: ACTIVE_COMP_ID,
      miniHost: document.querySelector('.ctrl-sync-group'),   // 작게 표시할 때 마이크 아이콘이 들어갈 상단 헤더
      getRaces: () => currentRaces,
      getStatus: () => liveStatus,
      canControl: () => canControlLive(),
      applyStart: (idx, o) => startRaceFromUi(idx, o),
      applyCancel: async (idx) => {
        liveStatus = await cancelRaceAt(currentDivision, idx, liveStatus);
        updateUI();
      }
    });
    audioAssist.setVisible(canControlLive());
  }).catch(err => {
    console.warn('[AudioAssist] 불러오기 실패:', err);
    audioAssistLoading = null;
  });
}

function getAlertSenderName() {
  const myName = getMySwimmerName(ACTIVE_COMP_ID);
  if (myName) return myName;
  if (liveAuthMod && typeof liveAuthMod.getCurrentUser === 'function') {
    const u = liveAuthMod.getCurrentUser();
    if (u) {
      const disp = typeof liveAuthMod.formatUserDisplayName === 'function'
        ? liveAuthMod.formatUserDisplayName(u)
        : (u.displayName || (u.email ? u.email.split('@')[0] : ''));
      if (disp) return disp;
    }
  }
  return '동료';
}

function renderVirtualModeBanner() {
  const isVirtual = isVirtualModeEnabled();
  document.documentElement.classList.toggle('is-virtual-mode', isVirtual);
  document.body.classList.toggle('is-virtual-mode', isVirtual);

  if (!elLiveControllerCard) return;
  let bar = document.getElementById('virtualModeHeader');
  if (!isVirtual) {
    if (bar) bar.remove();
    return;
  }
  if (!bar) {
    const linkOn = isVirtualLinkEnabled();
    bar = document.createElement('div');
    bar.id = 'virtualModeHeader';
    bar.className = 'virtual-mode-abs-header';
    bar.innerHTML = `
      <button type="button" id="btnVirtualReset" class="virtual-hdr-btn virtual-hdr-btn-reset">진행 초기화</button>
      <div class="virtual-mode-split-group">
        <button type="button" id="btnVirtualTurnOff" class="virtual-hdr-btn virtual-hdr-btn-off">가상모드 OFF</button>
        <button type="button" id="btnVirtualLinkToggle" class="virtual-hdr-btn ${linkOn ? 'virtual-hdr-btn-link-on' : 'virtual-hdr-btn-link-off'}" title="${linkOn ? '가상 링크모드 ON (클릭 시 단독모드)' : '가상 단독모드 (클릭 시 가상 링크모드)'}" aria-label="가상 링크모드 전환">
          <svg class="ui-svg-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
        </button>
      </div>
    `;
    elLiveControllerCard.appendChild(bar);
    bar.querySelector('#btnVirtualLinkToggle')?.addEventListener('click', () => {
      const nextLink = !isVirtualLinkEnabled();
      setVirtualLinkEnabled(nextLink);
      try {
        if (window.top && window.top !== window) {
          window.top.dispatchEvent(new StorageEvent('storage', { key: 'swimmers_virtual_link_v1', newValue: nextLink ? 'true' : 'false' }));
        }
      } catch (err) {}
      window.location.reload();
    });
    bar.querySelector('#btnVirtualReset')?.addEventListener('click', () => {
      liveStatus = resetVirtualLiveStatus(currentDivision);
      updateUI();
      showToast('가상모드 진행 상태를 초기화했습니다.');
    });
    bar.querySelector('#btnVirtualTurnOff')?.addEventListener('click', () => {
      setVirtualModeEnabled(false);
      try {
        if (window.top && window.top !== window) {
          window.top.dispatchEvent(new StorageEvent('storage', { key: 'swimmers_virtual_mode_v1', newValue: null }));
        }
      } catch (err) {}
      window.location.reload();
    });
  }
}

// 상단 헤더(진행률·요약·현재 경기·검색) 자동 숨김: 아래로 스크롤하면 위로 사라지고, 위로 스크롤하면 내려온다.
// 맨 위 근처, [현재 경기] 자동 이동 중, 검색창 입력 중에는 늘 보인다.
function setupHeaderAutoHide() {
  if (!elLiveControllerCard) return;
  const THRESHOLD_PX = 8;
  let lastY = window.scrollY || document.documentElement.scrollTop || 0;
  let ticking = false;
  const setHidden = (hidden) => elLiveControllerCard.classList.toggle('is-scroll-hidden', hidden);
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      const dy = y - lastY;
      const searchActive = document.activeElement === elInputSearch
        || (elSwimmerSuggestDropdown && elSwimmerSuggestDropdown.style.display !== 'none');
      if (y <= elLiveControllerCard.offsetHeight || searchActive || isProgrammaticAutoScroll) {
        setHidden(false);
        lastY = y;
        return;
      }
      if (Math.abs(dy) < THRESHOLD_PX) return;
      setHidden(dy > 0);
      lastY = y;
    });
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  if (elInputSearch) elInputSearch.addEventListener('focus', () => setHidden(false));
}

function setupFixedControllerOffset() {
  if (!elLiveControllerCard || !elLiveMainContainer) return;
  const syncOffset = () => {
    const h = elLiveControllerCard.offsetHeight;
    if (h > 0) {
      const topExtra = isVirtualModeEnabled() ? 44 : 10;
      elLiveMainContainer.style.paddingTop = `${h + topExtra}px`;
    }
  };
  syncOffset();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(syncOffset);
    ro.observe(elLiveControllerCard);
  } else {
    window.addEventListener('resize', syncOffset);
  }
}

function setupDivisionView(div) {
  currentDivision = div;
  currentRaces = getRacesData(ACTIVE_COMP_ID, div);

  // 네트워크 응답을 기다리지 않고 브라우저가 기억하는 이전 시작 상태(localStorage) + 대진표를 0ms 만에 즉시 렌더링
  liveStatus = getInitialLiveStatus(currentDivision);
  updateUI();

  // 앞 부(학생부) 진행 상태 구독 — 대진표 DB 를 쓰는 대회의 성인부만 (학생부 → 성인부 차례 진행)
  if (unsubscribePreceding) { unsubscribePreceding(); unsubscribePreceding = null; }
  precedingStatus = null;
  if (ACTIVE_COMP.bracketDb && div === 'adult' && !ACTIVE_COMP.singleSequence) {
    unsubscribePreceding = subscribeLiveStatus('student', (status) => {
      precedingStatus = status;
      updateUI();
    });
  }

  // 실시간 진행 상태 구독
  if (unsubscribeStatus) unsubscribeStatus();
  unsubscribeStatus = subscribeLiveStatus(currentDivision, (status) => {
    const prevKind = liveStatus && liveStatus.status;
    liveStatus = status;
    updateUI();
    stopRecordersIfCompetitionFinished(prevKind, status && status.status);
    if (isAutoFollowCurrentRace) {
      const nextTargetId = getCurrentRaceTargetId();
      if (nextTargetId && nextTargetId !== lastFollowedTargetId) {
        scrollToCurrentRace({ silent: true, fromAutoFollow: true });
      }
    }
  });

  // 명부(DB) 단체전 영자 및 연락처 실시간 구독 (거제시장배 전용)
  if (unsubscribeRoster) unsubscribeRoster();
  if (ACTIVE_COMP_ID === 'geoje-2026') {
  unsubscribeRoster = subscribeRosterDoc(currentDivision, (docData) => {
    if (!docData) return;
    if (currentDivision === 'student') {
      if (docData.pinnedRelays) {
        studentPinnedRelays = { ...studentPinnedRelays, ...docData.pinnedRelays };
      }
      if (Array.isArray(docData.records)) {
        docData.records.forEach(r => {
          if (r && r.name) {
            const existing = studentRosterMap.get(r.name) || {};
            studentRosterMap.set(r.name, {
              ...existing,
              id: r.id || existing.id,
              name: r.name,
              group: r.group || existing.group || '',
              age: r.age || existing.age || '',
              gender: r.gender || existing.gender || '',
              team: '거제야르'
            });
          }
        });
      }
    } else {
      if (docData.pinnedRelays) {
        adultPinnedRelays = {
          A: { ...adultPinnedRelays.A, ...(docData.pinnedRelays.A || {}) },
          B: { ...adultPinnedRelays.B, ...(docData.pinnedRelays.B || {}) }
        };
      }
      if (Array.isArray(docData.records)) {
        const activeAdults = docData.records.filter(r => r && r.name && !r.disabled);
        if (activeAdults.length > 0) {
          adultRosterList = activeAdults.map(r => ({
            id: r.id,
            name: r.name,
            group: r.group || '',
            gender: r.gender || '',
            team: r.team === 'B' ? '거제야르' : '거제몽꾸'
          }));
        }
      }
    }
    updateUI();
  });
  }
}

// ──────────────────────────────────────────────────────────────────────────
//  단체전(계영·혼계영·핀계영) 우리 팀 영자 목록 조회 (DB 연동)
// ──────────────────────────────────────────────────────────────────────────

function getOurRelaySwimmers(race, teamName) {
  if (!race.is_relay) return null;
  if (teamName !== '거제몽꾸' && teamName !== '거제야르') return null;

  if (race.division === '성인부') {
    const teamKey = teamName === '거제몽꾸' ? 'A' : 'B';
    const cfg = adultPinnedRelays[teamKey];
    if (!cfg) return null;

    if (race.stroke === '혼성핀계영' || race.title.includes('혼성 핀계영')) {
      return Array.isArray(cfg.combo1) ? cfg.combo1.filter(Boolean) : null;
    }
    if (race.gender === '남자' && race.stroke === '계영') {
      return Array.isArray(cfg.combo2) ? cfg.combo2.filter(Boolean) : null;
    }
    if (race.gender === '여자' && race.stroke === '계영') {
      return Array.isArray(cfg.combo3) ? cfg.combo3.filter(Boolean) : null;
    }
    if (race.gender === '남자' && race.stroke === '혼계영' && cfg.combo4) {
      return [cfg.combo4.back, cfg.combo4.breast, cfg.combo4.fly, cfg.combo4.free].filter(Boolean);
    }
    if (race.gender === '여자' && race.stroke === '혼계영' && cfg.combo5) {
      return [cfg.combo5.back, cfg.combo5.breast, cfg.combo5.fly, cfg.combo5.free].filter(Boolean);
    }
  } else if (race.division === '학생부' && teamName === '거제야르') {
    const cfg = studentPinnedRelays;
    if (!cfg) return null;

    if (race.gender === '남자' && race.stroke === '계영') {
      return Array.isArray(cfg.combo1) ? cfg.combo1.filter(Boolean) : null;
    }
    if (race.gender === '여자' && race.stroke === '계영') {
      return Array.isArray(cfg.combo2) ? cfg.combo2.filter(Boolean) : null;
    }
    if (race.gender === '남자' && race.stroke === '혼계영' && cfg.combo3) {
      return [cfg.combo3.back, cfg.combo3.breast, cfg.combo3.fly, cfg.combo3.free].filter(Boolean);
    }
    if (race.gender === '여자' && race.stroke === '혼계영' && cfg.combo4) {
      return [cfg.combo4.back, cfg.combo4.breast, cfg.combo4.fly, cfg.combo4.free].filter(Boolean);
    }
  }
  return null;
}

/**
 * 종목 표시 문자열 압축 (1열의 [종목] 영역용)
 * 예: "성인부 남자 1그룹 핀접영 50m 결승 (1번,2번 합침)" -> "1그룹 핀접영 50m (1번,2번 합침)"
 */
function formatCompactEventTitle(race) {
  // 설정 > 기본 설정의 '경기명 줄여보기'(기본 켜짐): "29세이하 자유형 50m 결승" → "29 자유"
  if (getDisplayPrefs().compactEventName) {
    const short = shortenEventTitle(race.title);
    if (short) return withHeatSuffix(short, race.primary_match_no, countSameTitleRaces(race.title));
  }
  let t = race.title || '';
  t = t.replace(/^(성인부|학생부)\s*/, '');
  t = t.replace(/^(남자|여자|혼성)\s*/, '');
  t = t.replace(/\s*결승/, '');
  return t.trim();
}

/**
 * 상단 ctrlCurrentEvent 표시 포맷:
 * [모집요강에 올라온 경기순번+경기순서] [남여] [그룹]
 * 예: "[2. 접영 50m] [남자] [3그룹]"
 */
function formatProspectusCurrentEvent(race, division) {
  if (!race) return '';
  const eventKey = `${race.stroke || ''} ${race.distance || ''}`.trim();
  const orderMap = (ACTIVE_COMP.eventOrder && ACTIVE_COMP.eventOrder[division]) || PROSPECTUS_EVENT_ORDER[division] || {};
  const orderNo = orderMap[eventKey];
  const eventLabel = orderNo ? `${orderNo}. ${eventKey}` : eventKey;
  const genderLabel = race.gender || '-';
  const groupLabel = race.group || '-';
  return `[${eventLabel}] [${genderLabel}] [${groupLabel}]`;
}

// ──────────────────────────────────────────────────────────────────────────
//  UI Rendering
// ──────────────────────────────────────────────────────────────────────────

function computeCallAndCheerLists() {
  reloadUserTeamConfig();
  const simOverrideIdx = Number(localStorage.getItem(`swimmers_sim_override_${ACTIVE_COMP_ID}_${currentDivision}`) || 0);
  const rawCurIdx = simOverrideIdx > 0
    ? simOverrideIdx
    : Number(liveStatus?.current_race_index || 0);
  const baseIdx = rawCurIdx > 0 ? rawCurIdx : 1;
  const callTargets = [];
  const cheerTargets = [];

  for (const race of (currentRaces || [])) {
    const diff = race.race_index - baseIdx;
    if (diff < 0 || diff > 15) continue;

    const matchedEntries = [];
    for (const l of (race.lanes || [])) {
      if (race.is_relay) {
        if (ACTIVE_OUR_TEAMS.has(l.team)) {
          const relaySws = getOurRelaySwimmers(race, l.team);
          if (Array.isArray(relaySws) && relaySws.length > 0) {
            relaySws.forEach(sw => matchedEntries.push({ name: sw, team: l.team, lane: l.lane }));
          } else {
            matchedEntries.push({ name: l.name || l.team, team: l.team, lane: l.lane });
          }
        }
      } else if (isOurEntry(l)) {
        matchedEntries.push({ name: l.name, team: l.team, lane: l.lane });
      }
    }

    if (matchedEntries.length === 0) continue;
    for (const me of matchedEntries) {
      const rec = {
        diff,
        raceIndex: race.race_index,
        matchNo: race.primary_match_no,
        eventLabel: `${displayGender(race.gender)} ${formatCompactEventTitle(race)}`.trim(),
        lane: me.lane,
        name: me.name,
        team: me.team
      };
      if (diff >= 7) callTargets.push(rec);
      else cheerTargets.push(rec);
    }
  }

  return { simOverrideIdx, rawCurIdx, baseIdx, callTargets, cheerTargets };
}

function updateCallListButtonVisibility() {
  const btn = document.getElementById('btnOpenCallList');
  const lbl = document.getElementById('callListBtnLabel');
  const { callTargets, cheerTargets, baseIdx } = computeCallAndCheerLists();
  const totalCount = callTargets.length + cheerTargets.length;
  if (btn) {
    if (totalCount > 0) {
      btn.style.display = 'inline-flex';
      btn.classList.add('is-alert-active');
      if (lbl) lbl.textContent = `호출 (${totalCount})`;
    } else {
      btn.style.display = 'none';
      btn.classList.remove('is-alert-active');
    }
  }

  // 등록한 내 이름이 호출 대상(0~15경기 이내)에 포함되면 화면 가장자리 붉은색 깜빡임 활성화
  const myName = getMySwimmerName(ACTIVE_COMP_ID);
  let isMyNameCalled = false;
  if (myName) {
    isMyNameCalled = [...callTargets, ...cheerTargets].some(t => String(t.name || '').trim() === myName);
    if (!isMyNameCalled) {
      for (const race of (currentRaces || [])) {
        const diff = race.race_index - baseIdx;
        if (diff < 0 || diff > 15) continue;
        if ((race.lanes || []).some(l => String(l.name || '').trim() === myName)) {
          isMyNameCalled = true;
          break;
        }
      }
    }
  }
  document.body.classList.toggle('is-my-call-alert', isMyNameCalled);
}

// 학생부·일반부 중 하나만 보는 중이면 헤더에 표시한다 (부 선택 띠는 목록 맨 위라 스크롤하면 안 보여 경기가 빠진 줄 안다)
function updateDivisionChip() {
  const chip = document.getElementById('ctrlDivisionChip');
  if (!chip) return;
  // 지금 보기가 '전체'가 아니면 % 앞에 표시: 요약 보기 → "요약", 학생부·일반부만 → 그 이름
  //   (요약 보기는 부 선택과 상관없이 요약 대상을 모두 보여 주므로 "요약"만 표시)
  // 학생부·일반부만 보는 중이면 % 앞에 그 이름 (전체면 숨김) — 대진표가 다 안 나오는 까닭을 알려 준다
  const label = (ACTIVE_COMP.singleSequence && divisionView !== 'all') ? divisionDisplayLabel(divisionView) : '';
  chip.style.display = label ? '' : 'none';
  chip.textContent = label;
  chip.classList.remove('is-summary');
  chip.title = '학생부·일반부 중 하나만 보는 중입니다. 누르면 위로 올라가 바꿀 수 있는 곳을 알려 드립니다.';
}

// 대회가 끝나면(진행 상태가 '종료'로 바뀌는 순간) 마이크 자동 진행과 데이터 사용량 측정을 끄고 알린다.
//   바뀌는 순간에만 끄므로, 그 뒤에 사용자가 다시 켜면 그대로 둔다 (처음 열 때 이미 종료면 끄지 않음)
function stopRecordersIfCompetitionFinished(prevKind, nowKind) {
  if (nowKind !== 'finished' || !prevKind || prevKind === 'finished') return;
  const off = [];
  try {
    if (audioAssist && audioAssist.state && audioAssist.state.on) { audioAssist.stop('user'); off.push('마이크'); }
  } catch (e) {}
  try {
    if (dataUsageMonitor && dataUsageMonitor.state && dataUsageMonitor.state.on) { dataUsageMonitor.stop('대회 종료'); off.push('데이터 사용량 측정'); }
  } catch (e) {}
  if (!off.length) return;
  const msg = `대회가 끝나 ${off.join('과 ')}을 껐습니다. 필요하면 다시 켤 수 있습니다.`;
  showToast(`🏁 ${msg}`);
  try { if (typeof Notification !== 'undefined' && Notification.permission === 'granted') showSystemNotification('[Swimmers] 대회 종료', { body: msg, tag: 'comp-finished-recorders' }); } catch (e) {}
}

// ── 예상 알림 서랍 (상단 패널 아래) · 알림 시각에 소리·진동·시스템 알림 ──
let raceAlertDrawer = null;
function updateRaceAlerts(schedule, now) {
  try {
    if (!elLiveControllerCard) return;
    if (!raceAlertDrawer) {
      raceAlertDrawer = createAlertDrawer({
        card: elLiveControllerCard,
        miniHost: document.querySelector('.ctrl-sync-group'),
        onOpenSettings: () => {
          const h = `#/${ACTIVE_COMP_ID}/settings-contacts`;   // 예상 알림 시각은 팀 설정에 있다
          try { if (window.top && window.top !== window) window.top.location.hash = h; } catch (e) {}
        }
      });
    }
    const prefs = getRaceAlertPrefs();
    const alerts = computeRaceAlerts({
      races: schedule.races,
      myName: getMySwimmerName(ACTIVE_COMP_ID),
      teamEntries: ACTIVE_OUR_ENTRIES,
      prefs
    });
    const photos = prefs.photo
      ? computePhotoAlerts({ races: schedule.races, tracedNames: getTraceNames(), myName: getMySwimmerName(ACTIVE_COMP_ID) })
      : [];
    raceAlertDrawer.update(alerts, prefs, photos);
    firePhotoAlerts(photos, ACTIVE_COMP_ID, (a) => {
      const who = a.who.map(x => `${x.name}${x.lane ? `(${x.lane}레인)` : ''}`).join(', ');
      const msg = `${a.prevMatchNo}번 경기 시작 — 다음 ${a.matchNo}번에 ${who} 출전. 사진 찍을 준비하세요`;
      try { playAlertBeep(); } catch (e) {}
      try { showSystemNotification('[Swimmers] 📸 사진 알림', { body: msg, tag: `photo-alert-${a.id}` }); } catch (e) {}
      showToast(`📸 ${msg}`);
    }, now);
    fireDueAlerts(alerts, ACTIVE_COMP_ID, (a) => {
      const who = [...a.mine, ...a.team].map(x => x.name).slice(0, 3).join(', ');
      const msg = `${a.matchNo}번 경기 호출 ${fmtHM(a.callAt)} 예상 — 지금 호출지로 출발하세요 (${who})`;
      try { playAlertBeep(); } catch (e) {}
      try { showSystemNotification('[Swimmers] 출발 알림', { body: msg, tag: `race-alert-${a.id}` }); } catch (e) {}
      showToast(`🔔 ${msg}`);
    }, now);
  } catch (e) {
    console.warn('[race-alerts]', e);
  }
}

function updateUI() {
  if (!liveStatus) return;

  const now = new Date();
  const estimateOpts = {};
  if (precedingStatus && currentDivision === 'adult') {
    const stuRaces = getRacesData(ACTIVE_COMP_ID, 'student');
    if (stuRaces.length) estimateOpts.notBefore = calculateScheduleEstimates(stuRaces, precedingStatus, now).estimated_end_at;
  }
  calculatedSchedule = calculateScheduleEstimates(currentRaces, liveStatus, now, estimateOpts);
  renderControllerHeader(calculatedSchedule);
  updateDivisionChip();
  updateRaceAlerts(calculatedSchedule, now);
  updateCallListButtonVisibility();
  renderRacesList(calculatedSchedule.races, calculatedSchedule.breaks || []);
  animateRaceAdvance();
}

// ── 다른 기기에서 온 경기 진행 피드백 (운영진 화면) ──
//   live-service 가 서버에서 받은 변경 중 '다른 기기'가 한 것을 'swimmers:live-remote-change' 로 알려 준다.
//   상단 패널 아래 한 줄: "📡 정서현의 안드로이드 폰(마이크 부저) → 153-4 시작 · 12초 전". 누르면 최근 10개.
const remoteFeed = [];
function remoteActionText(d) {
  const la = d.lastAction || {};
  const race = currentRaces.find(r => r.race_index === d.toRaceIndex);
  const no = race ? race.primary_match_no : (d.toRaceIndex || '');
  const verb = { advance: '시작', cancel: '시작 취소', reset: '초기화', break: '휴게', break_cancel: '휴게 취소', break_schedule: '휴게 예약', finish: '대회 종료' }[la.action] || (la.action || '변경');
  if (la.action === 'advance' || la.action === 'cancel') return `${no}번 ${verb}`;
  if (d.status === 'finished') return '대회 종료';
  return `${verb}${no ? ` (${no}번)` : ''}`;
}
function agoText(iso) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  return new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
}
function renderRemoteFeed() {
  const el = document.getElementById('ctrlRemoteFeed');
  const list = document.getElementById('ctrlRemoteList');
  if (!el) return;
  const show = remoteFeed.length && canControlLive();
  el.style.display = show ? '' : 'none';
  if (!show) { if (list) list.style.display = 'none'; return; }
  const d = remoteFeed[0];
  el.innerHTML = `<span class="crf-ic" aria-hidden="true">📡</span><span class="crf-t">${escapeHtml(d.who)} → ${escapeHtml(remoteActionText(d))}</span><span class="crf-ago">${agoText(d.lastAction.at)}</span>`;
  el.classList.toggle('is-fresh', Date.now() - new Date(d.lastAction.at).getTime() < 15000);
  if (list && list.style.display !== 'none') {
    list.innerHTML = remoteFeed.map(x => `<div class="crl-row"><span class="crl-time">${new Date(x.lastAction.at).toLocaleTimeString('ko-KR', { hour12: false })}</span><span>${escapeHtml(x.who)} → ${escapeHtml(remoteActionText(x))}</span></div>`).join('');
  }
}
window.addEventListener('swimmers:live-remote-change', (e) => {
  const d = e.detail || {};
  if (!d.lastAction || remoteFeed.some(x => x.lastAction.at === d.lastAction.at && x.lastAction.device_id === d.lastAction.device_id)) return;
  remoteFeed.unshift(d);
  remoteFeed.length = Math.min(remoteFeed.length, 10);
  renderRemoteFeed();
  try { audioAssist && typeof audioAssist.noteRemote === 'function' && audioAssist.noteRemote(d); } catch (err) {}
});
setInterval(renderRemoteFeed, 10000);
document.addEventListener('click', (e) => {
  if (!e.target.closest('#ctrlRemoteFeed')) return;
  const list = document.getElementById('ctrlRemoteList');
  if (!list) return;
  list.style.display = list.style.display === 'none' ? '' : 'none';
  renderRemoteFeed();
});

// ── 다음 경기로 넘어갈 때 애니메이션 ──
//   진행 중 경기 번호가 바뀌면(처음 그릴 때 제외): 새 진행 카드가 빛나며 떠오르고, 방금 끝난 카드는 접히듯 흐려지고,
//   상단 패널의 경기 번호·이름이 아래에서 올라온다. 휴대폰 '동작 줄이기' 설정이면 하지 않는다 (CSS 에서).
let lastAnimatedRaceIdx = null;
function animateRaceAdvance() {
  const running = liveStatus && (liveStatus.status === 'running' || liveStatus.status === 'paused');
  const cur = running ? Number(liveStatus.current_race_index) || 0 : 0;
  const prev = lastAnimatedRaceIdx;
  lastAnimatedRaceIdx = cur;
  if (prev === null || !cur || cur === prev) return;
  const forward = cur > prev;
  const replay = (el, cls, ms) => {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;   // 같은 클래스를 다시 붙여도 처음부터 돌게
    el.classList.add(cls);
    clearTimeout(el.__advT);
    el.__advT = setTimeout(() => el.classList.remove(cls), ms);
  };
  replay(document.getElementById(`race-card-${cur}`), forward ? 'is-just-started' : 'is-just-reverted', 2600);
  if (forward) replay(document.getElementById(`race-card-${prev}`), 'is-just-finished', 1200);
  replay(document.getElementById('ctrlCurrentEvent'), 'is-advance-in', 700);
  replay(document.getElementById('ctrlCurrentNo'), 'is-advance-pulse', 900);
}

/**
 * 상단 live-controller-card 1행 렌더링:
 * [현재/전체 n%] [현재 종목] [평균 경기 진행속도] [현재 경기 이동] [휴게 시작] [자동갱신여부] [갱신대기시간(초)][즉시 새로고침 아이콘]
 */
// 진행률: 기본은 %만 보이고 칸 배경이 진행 막대가 된다. 설정 > 기본 설정의 '전체 경기수 보기'를 켜면 "35/129 27%".
function setCtrlProgress(done, total, pct) {
  if (!elCtrlCurrentNo) return;
  const prefs = getDisplayPrefs();
  elCtrlCurrentNo.textContent = prefs.showTotalRaceCount ? `[${done}/${total} ${pct}%]` : `${pct}%`;
  elCtrlCurrentNo.classList.toggle('is-progress-bar', !prefs.showTotalRaceCount);
  elCtrlCurrentNo.style.setProperty('--progress', `${Math.max(0, Math.min(100, pct))}%`);
}

// 대진표 위 현재 경기: 줄여보기를 켜면 "남자 29 자유", 끄면 기존 "[2. 접영 50m] [남자] [3그룹]"
// 같은 경기명이 여러 조로 나뉜 경기 수 (줄여보기에서 "-1, -2" 조 번호를 붙일지 정함)
let sameTitleCountRaces = null;
let sameTitleCountMap = new Map();
function countSameTitleRaces(title) {
  if (sameTitleCountRaces !== currentRaces) {
    sameTitleCountRaces = currentRaces;
    sameTitleCountMap = new Map();
    for (const r of (currentRaces || [])) {
      const k = String(r.title || '').replace(/\s+/g, ' ').trim();
      sameTitleCountMap.set(k, (sameTitleCountMap.get(k) || 0) + 1);
    }
  }
  return sameTitleCountMap.get(String(title || '').replace(/\s+/g, ' ').trim()) || 1;
}

// 줄여보기일 때 성별도 남/여로 줄인다.
function displayGender(gender) {
  return getDisplayPrefs().compactEventName ? shortenGender(gender) : (gender || '');
}

function formatHeaderEvent(race) {
  if (getDisplayPrefs().compactEventName) {
    const short = shortenEventTitle(race.title);
    if (short) return `${shortenGender(race.gender)} ${withHeatSuffix(short, race.primary_match_no, countSameTitleRaces(race.title))}`.trim();
  }
  return formatProspectusCurrentEvent(race, currentDivision);
}

// 기능 아이콘 숨기기(기본 켜짐): 공식 대진표 링크 · 그림으로 저장 · 새로고침 아이콘을 숨긴다.
function applyDisplayPrefsToChrome() {
  document.body.classList.toggle('hide-function-icons', getDisplayPrefs().hideFunctionIcons);
}

function renderControllerHeader(data) {
  const { currentIndex, activeBreak } = data;
  const totalRaces = currentRaces.length || 1;
  const isStarted = liveStatus.status === 'running' || liveStatus.status === 'paused' || liveStatus.status === 'finished';

  const isPendingSync = Boolean(liveStatus.pending_sync);

  if (elCtrlCurrentNo) {
    elCtrlCurrentNo.classList.toggle('is-pending-sync', isPendingSync);
    elCtrlCurrentNo.title = isPendingSync
      ? 'DB 서버 반영 대기 중 (백그라운드 자동 재시도 중) · 클릭 시 현재 경기로 이동'
      : '클릭 시 현재 진행 순번으로 스크롤 이동';
  }

  if (elBtnManualRefresh) {
    elBtnManualRefresh.classList.toggle('is-pending-sync', isPendingSync);
    elBtnManualRefresh.title = isPendingSync
      ? 'DB 서버와 동기화 중 (클릭 시 즉시 재시도)'
      : '즉시 새로고침';
  }

  if (activeBreak) {
    const afterIdx = activeBreak.after_race_index || currentIndex || 1;
    const pct = Math.round((afterIdx / totalRaces) * 100);
    const afterRace = currentRaces[afterIdx - 1];
    if (elCtrlCurrentNo) {
      setCtrlProgress(afterIdx, totalRaces, pct);
      elCtrlCurrentNo.classList.remove('is-waiting');
      elCtrlCurrentNo.classList.add('is-break');
    }
    if (elCtrlCurrentEvent) {
      elCtrlCurrentEvent.style.display = '';
      elCtrlCurrentEvent.textContent = afterRace
        ? `${formatHeaderEvent(afterRace)} · 휴게 진행 중`
        : '휴게 진행 중';
    }
    return;
  }

  if (!isStarted || currentIndex === 0) {
    if (elCtrlCurrentNo) {
      setCtrlProgress(0, totalRaces, 0);
      elCtrlCurrentNo.classList.add('is-waiting');
      elCtrlCurrentNo.classList.remove('is-break');
    }
    if (elCtrlCurrentEvent) {
      elCtrlCurrentEvent.textContent = '';
      elCtrlCurrentEvent.style.display = 'none';
    }
    return;
  }

  const curRace = currentRaces[currentIndex - 1];
  if (curRace) {
    const pct = Math.round((curRace.race_index / totalRaces) * 100);
    if (elCtrlCurrentNo) {
      setCtrlProgress(curRace.race_index, totalRaces, pct);
      elCtrlCurrentNo.classList.remove('is-waiting', 'is-break');
    }
    if (elCtrlCurrentEvent) {
      elCtrlCurrentEvent.style.display = '';
      const baseText = formatHeaderEvent(curRace);
      if (liveStatus.status === 'finished') {
        const lastHist = Array.isArray(liveStatus.history)
          ? liveStatus.history.find(h => h.race_index === totalRaces)
          : null;
        const finIso = liveStatus.finished_at || lastHist?.finished_at;
        const finTimeLabel = finIso ? formatTimeHM(new Date(finIso)) : '17:05';
        elCtrlCurrentEvent.textContent = `${baseText} · 전 경기 종료 (${finTimeLabel})`;
      } else {
        elCtrlCurrentEvent.textContent = baseText;
      }
    }
  }
}

/**
 * 각 race-card 및 휴게(break-card) 렌더링
 * 1열: [index] [순번] [남/여] [종목] [시작시간][시작 아이콘][시작 취소 아이콘]
 * 2열: [1레인선수(들)] [2레인선수(들)] [3레인선수(들)] [4레인선수(들)]
 */
function renderRacesList(races, breaks = []) {
  if (!elRacesContainer) return;
  const traceSetForRender = new Set(getTraceNames());
  const myNameForRender = String(getMySwimmerName(ACTIVE_COMP_ID) || '').trim();
  const isMeEntry = (e) => !!myNameForRender && (String(e.name || '').trim() === myNameForRender
    || (Array.isArray(e.relaySwimmers) && e.relaySwimmers.some(sw => String(sw || '').trim() === myNameForRender)));
  const meWrap = (html) => myNameForRender ? html.split(escapeHtml(myNameForRender)).join(`<span class="rc-me">${escapeHtml(myNameForRender)}</span>`) : html;

  const q = searchQuery.toLowerCase();
  const breaksByAfterIdx = new Map();
  breaks.forEach(b => {
    const idx = Number(b.after_race_index) || 1;
    if (!breaksByAfterIdx.has(idx)) breaksByAfterIdx.set(idx, []);
    breaksByAfterIdx.get(idx).push(b);
  });

  let summaryMatchedCount = 0;
  let summarySkipped = 0;   // 요약 보기에서 바로 앞까지 연달아 숨긴 경기 수
  // 요약 보기의 '현재 경기': 진행 중(또는 마지막으로 시작한) 경기, 아직 시작 전이면 첫 경기
  const summaryNowIdx = Number(liveStatus?.current_race_index) || (races[0] ? races[0].race_index : 1);
  const html = races.map(race => {
    // 각 레인(4레인 또는 8~10레인)에 표시할 선수명(들) 및 소속팀 판별
    const laneDataByNo = {};
    (race.lanes || []).forEach(l => {
      const laneNo = Number(l.lane);
      if (!Number.isNaN(laneNo) && laneNo >= 0 && laneNo <= 10) {
        if (!laneDataByNo[laneNo]) laneDataByNo[laneNo] = [];
        const relaySwimmers = getOurRelaySwimmers(race, l.team);
        laneDataByNo[laneNo].push({
          ...l,
          relaySwimmers
        });
      }
    });

    // 해당 순번(race_index) 다음에 등록된 휴게(break-card) 렌더링 문자열 생성
    const attachedBreaks = breaksByAfterIdx.get(race.race_index) || [];
    const renderBreakHtml = brk => {
      const isBreakScheduled = brk.state === 'scheduled';
      const isBreakRunning = brk.state === 'running';

      if (isBreakScheduled) {
        const schedSec = Number(brk.duration_sec || brk.scheduled_duration_sec || 0);
        const schedMin = schedSec > 0 ? Math.round(schedSec / 60) : 0;
        const estStart = brk.estimated_started_at ? new Date(brk.estimated_started_at) : null;
        const estEnd = brk.estimated_finished_at ? new Date(brk.estimated_finished_at) : null;
        const estTimeStr = schedSec > 0
          ? (estStart
              ? (estEnd ? `예상 ${formatTimeHM(estStart)}~${formatTimeHM(estEnd)}` : `예상 ${formatTimeHM(estStart)}`)
              : `예정 ${schedMin}분`)
          : '시작 대기';
        const badgeText = schedSec > 0 ? `예정 휴식 (${schedMin}분)` : '휴게 대기';
        const descText = schedSec > 0
          ? (brk.label || `예정 휴식 (${formatMMSS(schedSec)})`)
          : '휴게 시작을 누르면 시간을 체크합니다';

        return `
          <article class="race-card break-card state-break-scheduled" id="break-card-${escapeHtml(brk.id)}" data-break-id="${escapeHtml(brk.id)}">
            <div class="rc-row-1">
              <span class="rc-break-badge"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> ${escapeHtml(badgeText)}</span>
              <span class="rc-break-title">${escapeHtml(race.primary_match_no)}번 다음 · ${escapeHtml(descText)}</span>
              <div class="rc-right-controls">
                <span class="rc-time">${escapeHtml(estTimeStr)}</span>
                <button type="button" class="rc-btn-break-start" data-action="start-scheduled-break" data-break-id="${escapeHtml(brk.id)}">▶ 휴게 시작</button>
                <button type="button" class="rc-btn-break-cancel" data-action="cancel-break" data-break-id="${escapeHtml(brk.id)}">휴게 취소</button>
              </div>
            </div>
          </article>
        `;
      }

      const bStart = brk.started_at ? new Date(brk.started_at) : new Date();
      const elapsedSec = isBreakRunning
        ? Math.max(0, Math.round((Date.now() - bStart.getTime()) / 1000))
        : (brk.duration_sec || 0);
      const startTimeStr = formatTimeHM(bStart, true);
      const breakStatusText = isBreakRunning
        ? `경과 ${formatMMSS(elapsedSec)}`
        : `소요 ${formatMMSS(elapsedSec)}`;

      const isBreakPendingSync = isBreakRunning && Boolean(liveStatus?.pending_sync);

      return `
        <article class="race-card break-card ${isBreakRunning ? 'state-break-running' : 'state-break-finished'}${isBreakPendingSync ? ' is-pending-sync' : ''}" id="break-card-${escapeHtml(brk.id)}" data-break-id="${escapeHtml(brk.id)}">
          <div class="rc-row-1">
            <span class="rc-break-badge">${isBreakRunning ? '<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게 중' : '<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게 완료'}</span>
            <span class="rc-break-title">${escapeHtml(race.primary_match_no)}번 다음 휴게 · ${breakStatusText}</span>
            <div class="rc-right-controls">
              <span class="rc-time">${escapeHtml(startTimeStr)}</span>
              <button type="button" class="rc-btn-break-end" data-action="end-break" data-break-id="${escapeHtml(brk.id)}" ${!isBreakRunning ? 'disabled' : ''}>휴게 종료</button>
              <button type="button" class="rc-btn-break-cancel" data-action="cancel-break" data-break-id="${escapeHtml(brk.id)}">휴게 취소</button>
            </div>
          </div>
        </article>
      `;
    };
    const breaksHtml = attachedBreaks.map(renderBreakHtml).join('');

    // 검색어 필터링 (index, 순번, 종목명, 개인전 선수명, 단체전 영자명, 우리 팀명)
    if (q) {
      if (!doesRaceMatchQuery(race, laneDataByNo, q)) {
        // 우리 팀 필터('거제몽꾸'/'거제야르'/'우리팀 전체') 시에도 휴식 카드는 함께 보여줌
        if (isSummaryView) summarySkipped++;
        if ((ACTIVE_OUR_TEAMS.has(q) || q === '우리팀 전체' || q === '우리팀') && breaksHtml) {
          return breaksHtml;
        }
        return '';
      }
    }

    const isRunning = race.state === 'running' || race.state === 'paused';
    const isFinished = race.state === 'finished';
    const canCancel = isRunning || isFinished;

    // 한 줄 순서 대회: 다른 부 경기는 숨긴다 (진행 중인 경기와 검색 결과는 보여 줌)
    //   요약 보기는 부 선택과 상관없이 내 경기·우리 팀 경기를 모두 찾는다 (학생부를 골라 둬도 일반부인 내 경기가 숨지 않게)
    if (ACTIVE_COMP.singleSequence && divisionView !== 'all' && !q && !isRunning && !isSummaryView
        && race.division && race.division !== divisionDataLabel(divisionView)) {
      return breaksHtml;
    }

    // 요약 보기: 우리 팀·내 경기만 남긴다. 바로 앞 1경기 ~ 현재 경기 ~ 다음 2경기, 진행 중인 휴게는 흐름을 보도록 함께 보여 준다.
    // 숨긴 경기 자리에는 물결무늬 '생략' 구분선을 넣는다.
    let skipPrefix = '';
    //   검색어를 치는 동안은 요약으로 거르지 않고 검색 결과를 그대로 보여 준다 (확정하면 트레이스+요약으로 돌아감)
    if (isSummaryView && !q) {
      const inNowWindow = race.race_index >= summaryNowIdx - SUMMARY_PREV_COUNT && race.race_index <= summaryNowIdx + SUMMARY_NEXT_COUNT;
      if (isSummaryRace(laneDataByNo)) {
        summaryMatchedCount++;
      } else if (!isRunning && !inNowWindow) {
        summarySkipped++;
        return attachedBreaks.filter(b => b.state === 'running').map(renderBreakHtml).join('');
      }
      skipPrefix = summarySkipHtml(summarySkipped);
      summarySkipped = 0;
    }
    const isCardPendingSync = isRunning && Boolean(liveStatus?.pending_sync);

    let cardClass = 'race-card';
    if (isRunning) cardClass += ' state-running';
    else if (isFinished) cardClass += ' state-finished';
    if (isCardPendingSync) cardClass += ' is-pending-sync';

    const genderKey = race.gender === '남자' ? 'male' : (race.gender === '여자' ? 'female' : 'mixed');
    const compactEvent = formatCompactEventTitle(race);

    // 2열: 1~4레인 셀 생성
    const presentLanes = Object.keys(laneDataByNo).map(Number).filter(n => !Number.isNaN(n));
    const maxLane = presentLanes.length ? Math.max(...presentLanes) : 4;
    const minLane = presentLanes.length ? Math.min(...presentLanes) : 1;
    const laneList = ACTIVE_COMP_ID === 'geoje-2026'
      ? [1, 2, 3, 4]
      : Array.from({ length: Math.max(8, maxLane) - Math.min(1, minLane) + 1 }, (_, i) => Math.min(1, minLane) + i);
    const laneCellsHtml = laneList.map(laneNo => {
      const entries = laneDataByNo[laneNo];
      if (!entries || entries.length === 0) {
        return `
          <div class="rc-lane-cell is-empty">
            <span class="rc-lane-num">${laneNo}</span>
            <span class="rc-lane-names">-</span>
          </div>
        `;
      }

      // 우리 팀 하이라이트 클래스 결정
      const hasMongkku = entries.some(e => e.team === '거제몽꾸' || (ACTIVE_COMP_ID !== 'geoje-2026' && isOurEntry(e)));
      const hasYareu = entries.some(e => e.team === '거제야르');
      let cellClass = 'rc-lane-cell';
      if (traceSetForRender.size && entries.some(e => isTracedEntry(e, traceSetForRender))) cellClass += ' is-traced';
      if (entries.some(isMeEntry)) cellClass += ' is-me';
      if (hasMongkku) cellClass += ' team-mongkku';
      else if (hasYareu) cellClass += ' team-yareu';
      if (race.is_relay) cellClass += ' is-relay-cell';

      // 선수명만 표시 (단체전은 DB 영자들만 표시)
      const namesHtml = entries.map(e => {
        if (race.is_relay) {
          if (Array.isArray(e.relaySwimmers) && e.relaySwimmers.length > 0) {
            if (currentDivision === 'student' && e.team === '거제야르') {
              return e.relaySwimmers.map(swName => formatStudentClickable(swName)).join(' ');
            }
            return escapeHtml(e.relaySwimmers.join(' '));
          }
          return ACTIVE_COMP_ID === 'geoje-2026' ? '-' : `<span title="${escapeHtml(e.team || e.name || '')}">${escapeHtml(displayTeamName(e.team || e.name) || '-')}</span>`;
        } else {
          const swName = e.name || '-';
          if (currentDivision === 'student' && e.team === '거제야르' && swName !== '-') {
            return formatStudentClickable(swName);
          }
          return escapeHtml(swName);
        }
      }).join(' / ');

      return `
        <div class="${cellClass}">
          <span class="rc-lane-num">${laneNo}</span>
          <span class="rc-lane-names">${meWrap(namesHtml)}</span>
        </div>
      `;
    }).join('');

    const raceCardHtml = `
      <article class="${cardClass}" id="race-card-${race.race_index}" data-race-index="${race.race_index}">
        <div class="rc-row-1">
          <span class="rc-no">${escapeHtml(race.primary_match_no)}</span>
          <span class="rc-gender rc-gender-${genderKey}">${escapeHtml(displayGender(race.gender))}</span>
          <span class="rc-event" title="${escapeHtml(race.title)}">${escapeHtml(compactEvent)}</span>
          <div class="rc-right-controls">
            <span class="rc-time">${escapeHtml(raceTimeText(race))}</span>
            <button type="button" class="rc-btn-icon rc-btn-start ${isRunning ? 'active' : ''}" data-action="start-race" data-index="${race.race_index}" title="${escapeHtml(race.primary_match_no)}번 경기 시작">▶</button>
            <button type="button" class="rc-btn-icon rc-btn-break-after" data-action="break-after-race" data-index="${race.race_index}" title="${escapeHtml(race.primary_match_no)}번 경기 이후 휴식">(휴)</button>
            <button type="button" class="rc-btn-icon rc-btn-cancel" data-action="cancel-race" data-index="${race.race_index}" title="${escapeHtml(race.primary_match_no)}번 시작 취소" ${!canCancel ? 'disabled' : ''}>↩</button>
          </div>
        </div>
        <div class="rc-row-2">
          ${laneCellsHtml}
        </div>
      </article>
    `;

    return skipPrefix + raceCardHtml + breaksHtml;
  }).join('') + (isSummaryView ? summarySkipHtml(summarySkipped) : '');

  // 마지막 경기 이후 [ 경기종료] 배너 카드 생성
  let finishAllCardHtml = '';
  const lastRace = races[races.length - 1];
  const lastRaceShown = lastRace && html.includes(`id="race-card-${lastRace.race_index}"`);
  if (lastRace && (isSummaryView ? lastRaceShown : (!q || ACTIVE_OUR_TEAMS.has(q) || q === '우리팀 전체' || q === '우리팀' || lastRaceShown))) {
    const isAllFinished = liveStatus?.status === 'finished';
    const lastHist = Array.isArray(liveStatus?.history)
      ? liveStatus.history.find(h => h.race_index === lastRace.race_index)
      : null;
    const finIso = liveStatus?.finished_at || lastHist?.finished_at;

    let finishTimeLabel = '';
    if (isAllFinished && finIso) {
      finishTimeLabel = `종료 ${formatTimeHM(new Date(finIso), true)}`;
    } else if (lastRace.estimated_start_time instanceof Date) {
      const estDurSec = Math.round((lastRace.base_duration_sec || (lastRace.is_relay ? 180 : 75)) * (calculatedSchedule?.paceFactor || 1));
      const estEndDate = new Date(lastRace.estimated_start_time.getTime() + estDurSec * 1000);
      finishTimeLabel = `예상 종료 ${formatTimeHM(estEndDate)}`;
    }

    const isFinishPendingSync = isAllFinished && Boolean(liveStatus?.pending_sync);
    const cardStateClass = (isAllFinished ? 'state-finish-completed' : 'state-finish-ready') + (isFinishPendingSync ? ' is-pending-sync' : '');
    const badgeLabel = isAllFinished ? '<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg> 전 경기 종료 완료' : '<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg> 대회 일정 마감';
    const titleLabel = isAllFinished
      ? `전체 ${races.length}경기 진행 완료 · 마지막 ${escapeHtml(lastRace.primary_match_no)}번 종료됨`
      : `마지막 ${escapeHtml(lastRace.primary_match_no)}번 경기 이후 전체 대회를 종료합니다`;

    finishAllCardHtml = `
      <article class="race-card finish-all-card ${cardStateClass}" id="finish-all-card">
        <div class="rc-row-1">
          <span class="rc-finish-badge">${badgeLabel}</span>
          <span class="rc-finish-title">${titleLabel}</span>
          <div class="rc-right-controls">
            ${finishTimeLabel ? `<span class="rc-time">${escapeHtml(finishTimeLabel)}</span>` : ''}
            <button type="button" class="rc-btn-finish-all ${isAllFinished ? 'active' : ''}" data-action="finish-all-races" ${isAllFinished ? 'disabled' : ''} title="마지막 경기 종료 및 전체 대회 마감"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg> 경기종료</button>
            <button type="button" class="rc-btn-finish-cancel" data-action="cancel-finish-all" ${!isAllFinished ? 'disabled' : ''} title="경기 종료 취소 (마지막 경기 진행 중 상태로 복귀)">↩ 종료 취소</button>
          </div>
        </div>
      </article>
    `;
  }

  if (!currentRaces.length) {
    // 대진표 발표 전인 대회: 자료 없음 안내
    elRacesContainer.innerHTML = `<div class="loading-placeholder" style="line-height:1.7;"><strong style="font-size:15px;color:#334155;">자료 없음</strong><br/>${escapeHtml(ACTIVE_COMP.shortTitle)} 대진표가 아직 발표되지 않았습니다. 연맹이 발표하면 여기에 올립니다.</div>`;
    return;
  }
  const emptyText = isSummaryView ? '요약 보기에 해당하는 경기가 없습니다.' : '검색 조건에 맞는 경기가 없습니다.';
  elRacesContainer.innerHTML = schedulePreviewBannerHtml() + divisionFilterBarHtml() + summaryFilterBarHtml(summaryMatchedCount) + ((html + finishAllCardHtml) || `<div class="loading-placeholder">${emptyText}</div>`);
}

// 대진표 위 안내 띠: 공식 발표 전 예상 대진표(schedulePreview, 노란 띠) 또는 일반 안내(scheduleNotice, 파란 띠)
function schedulePreviewBannerHtml() {
  const p = ACTIVE_COMP.schedulePreview || ACTIVE_COMP.scheduleNotice;
  if (!p) return '';
  const isPreview = Boolean(ACTIVE_COMP.schedulePreview);
  const c = isPreview
    ? { border: '#fcd34d', bar: '#f59e0b', bg: '#fffbeb', fg: '#78350f' }
    : { border: '#bfdbfe', bar: '#2563eb', bg: '#eff6ff', fg: '#1e3a8a' };
  return `<div class="schedule-preview-banner" role="note" style="margin:0 0 12px; padding:10px 14px; border:1px solid ${c.border}; border-left:4px solid ${c.bar}; background:${c.bg}; border-radius:10px; font-size:12.5px; line-height:1.6; color:${c.fg};">
    <strong style="display:inline-block; margin-right:6px; padding:1px 7px; border-radius:4px; background:${c.bar}; color:#fff; font-size:11.5px;">${escapeHtml(p.label || '예상 대진표')}</strong>${escapeHtml(p.text || '')}
  </div>`;
}

/** 경기 자료의 부 이름 (race.division 값) */
function divisionDataLabel(div) {
  return div === 'student' ? '학생부' : '성인부';
}

/** 화면에 보이는 부 이름 (대회 설정 divisionLabels: 경남은 '일반부') */
function divisionDisplayLabel(div) {
  return (ACTIVE_COMP.divisionLabels && ACTIVE_COMP.divisionLabels[div]) || divisionDataLabel(div);
}

// 한 줄 순서 대회: '전체 / 학생부 / 일반부' 보기 띠 (진행 중인 경기와 검색 결과는 늘 보인다)
function divisionFilterBarHtml() {
  if (!ACTIVE_COMP.singleSequence) return '';
  const btn = (key, label) => {
    const on = divisionView === key;
    return `<button type="button" data-division-view="${key}" aria-pressed="${on}" style="border:1px solid ${on ? '#0284c7' : '#cbd5e1'}; background:${on ? '#0284c7' : '#fff'}; color:${on ? '#fff' : '#334155'}; border-radius:8px; padding:3px 12px; font-size:12.5px; font-weight:800; cursor:pointer;">${escapeHtml(label)}</button>`;
  };
  const note = isSummaryView && divisionView !== 'all'
    ? '요약 보기 중에는 학생부·일반부를 모두 보여 줍니다'
    : divisionView === 'all'
    ? '학생부·일반부가 종목마다 번갈아 진행됩니다'
    : `${divisionDisplayLabel(divisionView)} 경기만 보는 중 (진행 중인 경기는 늘 보임)`;
  return `<div class="division-filter-bar" style="display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin:0 0 10px; padding:6px 10px; border:1px solid #e2e8f0; border-radius:10px; background:#f8fafc; font-size:12px; color:#475569;">
    ${btn('all', '전체')}${btn('student', divisionDisplayLabel('student'))}${btn('adult', divisionDisplayLabel('adult'))}
    <span style="margin-left:4px;">${escapeHtml(note)}</span>
  </div>`;
}

function formatStudentClickable(name) {
  const safe = escapeHtml(name);
  return `<span class="student-clickable" data-student-name="${safe}" title="클릭하여 ${safe} 학생 사진 및 전화번호 보기">${safe}</span>`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ──────────────────────────────────────────────────────────────────────────
//  검색창 우리 팀("거제몽꾸", "거제야르") 및 선수 이름 추천 (Autocomplete Chips)
// ──────────────────────────────────────────────────────────────────────────

function doesRaceMatchQuery(race, laneDataByNo, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return true;
  if (q === '우리팀 전체' || q === '우리팀') {
    return Object.values(laneDataByNo).flat().some(
      item => isOurEntry(item)
    );
  }
  const cleanQ = q.replace(/^#/, '');
  const matchIdx = String(race.race_index) === cleanQ;
  const matchNo = String(race.primary_match_no || '').toLowerCase().includes(q) ||
    (race.merged_match_nos || []).some(n => String(n).toLowerCase().includes(q));
  const matchTitle = (race.title || '').toLowerCase().includes(q);
  // 선수·팀 이름은 초성으로도 찾는다 (ㄱㅈㅎ → 김주현)
  const matchLane = Object.values(laneDataByNo).flat().some(item => {
    const nameMatch = item.name && textMatches(item.name, q);
    const teamMatch = item.team && textMatches(item.team, q);
    const relayMatch = Array.isArray(item.relaySwimmers) && item.relaySwimmers.some(sw => textMatches(sw, q));
    return nameMatch || teamMatch || relayMatch;
  });
  return matchIdx || matchNo || matchTitle || matchLane;
}

function renderSwimmerSuggestions(filterText = '') {
  if (!elSwimmerSuggestDropdown) return;
  const q = filterText.trim().toLowerCase();

  const teamPresets = ACTIVE_COMP_ID === 'geoje-2026'
    ? (currentDivision === 'adult'
      ? [
          { name: '우리팀 전체', team: '우리팀', isTeam: true },
          { name: '거제몽꾸', team: '거제몽꾸', isTeam: true },
          { name: '거제야르', team: '거제야르', isTeam: true }
        ]
      : [
          { name: '거제야르', team: '거제야르', isTeam: true }
        ])
    : (ACTIVE_COMP.ourTeams || []).filter(t => !isIndividualTeam(t)).map(t => ({ name: t, team: t, isTeam: true }));
  const matchedTeams = teamPresets.filter(t => !q || textMatches(t.name, q));

  let swimmers;
  if (ACTIVE_COMP_ID === 'geoje-2026') {
    swimmers = currentDivision === 'student'
      ? Array.from(studentRosterMap.values())
      : adultRosterList;
  } else {
    const swMap = new Map();
    for (const r of (currentRaces || [])) {
      if (r.is_relay) continue;
      for (const l of (r.lanes || [])) {
        if (isOurEntry(l) && l.name && !swMap.has(l.name)) {
          swMap.set(l.name, { name: l.name, team: l.team });
        }
      }
    }
    swimmers = Array.from(swMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }

  let filteredSwimmers = swimmers.filter(s => !q || textMatches(s.name, q));
  // 우리 팀이 없는 대회(개인 출전 등): 글자를 치면 대회 전체 선수·팀에서 찾는다
  if (ACTIVE_COMP_ID !== 'geoje-2026' && swimmers.length === 0 && q) {
    const all = new Map();
    const teams = new Set();
    for (const r of (currentRaces || [])) {
      for (const l of (r.lanes || [])) {
        if (l.name && !r.is_relay && textMatches(l.name, q) && !all.has(l.name)) all.set(l.name, { name: l.name, team: l.team });
        if (l.team && !isIndividualTeam(l.team) && textMatches(l.team, q)) teams.add(l.team);
      }
    }
    filteredSwimmers = Array.from(all.values()).sort((a, b) => a.name.localeCompare(b.name, 'ko')).slice(0, 30);
    for (const t of [...teams].slice(0, 10)) {
      if (!matchedTeams.some(m => m.name === t)) matchedTeams.push({ name: t, team: t, isTeam: true });
    }
  }
  // 내 이름은 늘 맨 앞에
  const myName = String(getMySwimmerName(ACTIVE_COMP_ID) || '').trim();
  const showMine = myName && (!q || textMatches(myName, q));
  filteredSwimmers = filteredSwimmers.filter(s => s.name !== myName);
  const myChipHtml = showMine
    ? `<button type="button" class="suggest-chip chip-mongkku" data-suggest-name="${escapeHtml(myName)}" style="font-weight:900;">⭐ ${escapeHtml(myName)} (내 이름)</button>`
    : '';
  // 아무것도 없으면: 내 이름 등록 안내 (이름을 등록하면 요약·호출 알림에 쓰인다)
  const registerHtml = !myName
    ? `<div class="suggest-register" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px;font-size:12px;color:#475569;">
        <span>내 이름을 등록하면 요약·호출 알림에 내 경기가 잡힙니다.</span>
        <input type="text" data-role="register-name" placeholder="내 이름" maxlength="20" style="height:30px;border:1px solid #cbd5e1;border-radius:7px;padding:0 8px;font-size:13px;width:110px;">
        <button type="button" data-action="register-name" style="height:30px;border:0;border-radius:7px;background:#0284c7;color:#fff;font-weight:800;padding:0 10px;cursor:pointer;">등록</button>
      </div>`
    : '';
  // 트레이스 중인 선수: 검색칸을 누르면 맨 위에 보이고 ✕ 로 뺀다
  const traces = getTraceNames();
  const traceHtml = traces.length ? `
    <div class="suggest-trace" style="margin-bottom:6px;padding-bottom:6px;border-bottom:1px dashed #cbd5e1;">
      <div style="font-size:11.5px;font-weight:900;color:#6d28d9;margin-bottom:4px;">🔎 트레이스 중 (${traces.length}) · 요약 보기에 함께 나옵니다</div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;">
        ${traces.map(n => `<span style="display:inline-flex;align-items:center;border:1px solid #c4b5fd;background:#f5f3ff;border-radius:999px;overflow:hidden;">
          <button type="button" data-suggest-name="${escapeHtml(n)}" style="border:0;background:transparent;color:#5b21b6;font-weight:800;font-size:12.5px;padding:4px 4px 4px 10px;cursor:pointer;">${escapeHtml(n)}</button>
          <button type="button" data-trace-remove="${escapeHtml(n)}" aria-label="${escapeHtml(n)} 트레이스에서 빼기" title="트레이스에서 빼기" style="border:0;background:transparent;color:#7c3aed;font-weight:900;font-size:13px;padding:4px 9px 4px 5px;cursor:pointer;">✕</button>
        </span>`).join('')}
      </div>
    </div>` : '';
  if (matchedTeams.length === 0 && filteredSwimmers.length === 0 && !showMine && !registerHtml && !traceHtml) {
    elSwimmerSuggestDropdown.style.display = 'none';
    return;
  }

  const teamChipsHtml = matchedTeams.map(t => {
    const chipTeamClass = (t.team === '거제몽꾸' || ACTIVE_COMP_ID !== 'geoje-2026') ? 'chip-mongkku' : 'chip-yareu';
    return `<button type="button" class="suggest-chip ${chipTeamClass}" data-suggest-name="${escapeHtml(t.name)}"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> ${escapeHtml(t.name)}</button>`;
  }).join('');

  const swimmerChipsHtml = filteredSwimmers.map(s => {
    const chipTeamClass = (s.team === '거제몽꾸' || ACTIVE_COMP_ID !== 'geoje-2026') ? 'chip-mongkku' : 'chip-yareu';
    return `<button type="button" class="suggest-chip ${chipTeamClass}" data-suggest-name="${escapeHtml(s.name)}">${escapeHtml(s.name)}</button>`;
  }).join('');

  elSwimmerSuggestDropdown.innerHTML = `
    <div class="suggest-header">
      <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> ${(ACTIVE_COMP.ourTeams || []).length ? `우리 팀(${ACTIVE_COMP.ourTeams.join('·')}) 및 ` : '내 '}선수 추천 (${filteredSwimmers.length}명)</span>
      <div class="suggest-header-right">
        <span style="font-weight:600; font-size:10.5px;">클릭 시 해당 팀·선수 필터</span>
        <button type="button" class="btn-close-suggest" data-action="close-suggest" title="추천 창 닫기">✕ 닫기</button>
      </div>
    </div>
    ${traceHtml}
    <div class="suggest-chips-wrap">
      ${myChipHtml}
      ${teamChipsHtml}
      ${swimmerChipsHtml}
    </div>
    ${(!q && !teamChipsHtml && !swimmerChipsHtml) ? '<div style="font-size:11.5px;color:#64748b;margin-top:4px;">선수·팀 이름을 치면 대회 전체에서 찾아 드립니다.</div>' : ''}
    ${registerHtml}
  `;
  elSwimmerSuggestDropdown.style.display = 'block';
}

// ──────────────────────────────────────────────────────────────────────────
//  학생 정보 모달 팝업 (이름·그룹·나이만 표시. 사진·연락처는 보관하지 않음)
// ──────────────────────────────────────────────────────────────────────────

function openStudentModal(studentName) {
  const info = studentRosterMap.get(studentName);
  if (!info || !elStudentModal) return;

  if (elModalStudentName) elModalStudentName.textContent = info.name;
  if (elModalStudentMeta) elModalStudentMeta.textContent = `${info.group} · ${info.age}세(${info.gender})`;
  elStudentModal.style.display = 'flex';
}

function closeStudentModal() {
  if (elStudentModal) elStudentModal.style.display = 'none';
}

// ──────────────────────────────────────────────────────────────────────────
//  Event Handlers
// ──────────────────────────────────────────────────────────────────────────

let isAutoFollowCurrentRace = false;
let lastFollowedTargetId = '';
let isProgrammaticAutoScroll = false;
// 요약 보기 대상: 우리 팀 선수·팀이 있거나, 내 이름(개인전 선수 또는 계영 영자)이 있는 경기
let traceTypeTimer = null;
// ── 트레이스: 검색한 선수 이름을 기억해 두고 요약 보기·강조에 함께 쓴다 (이 기기에만 저장) ──
const TRACE_KEY = `swimmers_trace_names_v1_${ACTIVE_COMP_ID}`;
function getTraceNames() {
  try {
    const v = JSON.parse(localStorage.getItem(TRACE_KEY) || '[]');
    return Array.isArray(v) ? v.map(x => String(x || '').trim()).filter(Boolean) : [];
  } catch (e) { return []; }
}
function saveTraceNames(list) {
  try { localStorage.setItem(TRACE_KEY, JSON.stringify([...new Set(list)].slice(0, 30))); } catch (e) {}
}
let swimmerNameSetCache = null, swimmerNameSetFor = null;
/** 대진표에 나오는 선수 이름 전체 (단체전 영자 포함) */
function swimmerNameSet() {
  if (swimmerNameSetFor === currentRaces && swimmerNameSetCache) return swimmerNameSetCache;
  const set = new Set();
  for (const r of (currentRaces || [])) {
    for (const l of (r.lanes || [])) {
      if (l.name && !r.is_relay) set.add(String(l.name).trim());
      for (const sw of (Array.isArray(l.relaySwimmers) ? l.relaySwimmers : [])) if (sw) set.add(String(sw).trim());
    }
  }
  swimmerNameSetCache = set; swimmerNameSetFor = currentRaces;
  return set;
}
/**
 * 선수 이름 검색을 확정했을 때 (Enter · 추천 칩 · 이름을 다 치고 잠시 멈춤):
 * 그 선수만 걸러 보이는 대신 트레이스에 더하고, 검색을 비운 뒤 요약 보기로 바꾼다.
 * → 내 경기·우리 팀·트레이스한 선수 전체 + 이전 1경기~다음 2경기가 함께 보인다.
 * @returns 선수 이름이라 처리했으면 true (팀 이름·종목 검색 등은 false → 기존처럼 걸러 보기)
 */
function commitSwimmerSearch(name) {
  const nm = String(name || '').trim();
  if (!nm || !swimmerNameSet().has(nm)) return false;
  const isMe = nm === String(getMySwimmerName(ACTIVE_COMP_ID) || '').trim();
  const list = getTraceNames();
  const added = !isMe && !list.includes(nm);
  if (added) saveTraceNames([nm, ...list]);
  clearTimeout(traceTypeTimer);
  if (elInputSearch) { elInputSearch.value = ''; elInputSearch.blur(); }
  if (elBtnClearSearch) elBtnClearSearch.style.display = 'none';
  if (elSwimmerSuggestDropdown) elSwimmerSuggestDropdown.style.display = 'none';
  searchQuery = '';
  isSummaryView = true;
  try { localStorage.setItem(SUMMARY_VIEW_KEY, '1'); } catch (e) {}
  applySummaryButtonState();
  updateUI();
  const n = getTraceNames().length;
  showToast(isMe
    ? `요약 보기: 내 경기(${nm})와 이전 1경기~다음 2경기를 보여 줍니다.`
    : `🔎 '${nm}' ${added ? '트레이스에 추가' : '트레이스 중'} · 요약 보기에 트레이스 ${n}명과 이전 1경기~다음 2경기를 함께 보여 줍니다. 검색칸을 누르면 ✕로 뺄 수 있습니다.`);
  return true;
}
function removeTrace(name) {
  saveTraceNames(getTraceNames().filter(n => n !== name));
}
function isTracedEntry(item, traceSet) {
  if (!traceSet.size) return false;
  if (traceSet.has(String(item.name || '').trim())) return true;
  return Array.isArray(item.relaySwimmers) && item.relaySwimmers.some(sw => traceSet.has(String(sw || '').trim()));
}

function isSummaryRace(laneDataByNo) {
  const myName = String(getMySwimmerName(ACTIVE_COMP_ID) || '').trim();
  const traceSet = new Set(getTraceNames());
  return Object.values(laneDataByNo).flat().some(item => {
    if (isOurEntry(item)) return true;
    if (isTracedEntry(item, traceSet)) return true;
    if (!myName) return false;
    if (String(item.name || '').trim() === myName) return true;
    return Array.isArray(item.relaySwimmers) && item.relaySwimmers.some(sw => String(sw || '').trim() === myName);
  });
}

// 요약 보기에서 현재 경기 뒤로 함께 보여 줄 경기 수
const SUMMARY_NEXT_COUNT = 2;
const SUMMARY_PREV_COUNT = 1;   // 요약에서 현재 경기 앞에 함께 보여 줄 경기 수 (방금 끝난 경기)

function summarySkipHtml(count) {
  if (!count) return '';
  return `<div class="summary-skip" role="separator" aria-label="${count}경기 생략"><span>${count}경기 생략</span></div>`;
}

function summaryTargetLabel() {
  const myName = String(getMySwimmerName(ACTIVE_COMP_ID) || '').trim();
  const parts = [];
  if (ACTIVE_OUR_TEAMS.size) parts.push(`우리 팀(${[...ACTIVE_OUR_TEAMS].map(displayTeamName).join('·')})`);
  if (myName) parts.push(`내 경기(${myName})`);
  const tr = getTraceNames();
  if (tr.length) parts.push(`트레이스(${tr.slice(0, 3).join('·')}${tr.length > 3 ? ` 외 ${tr.length - 3}명` : ''})`);
  return parts.join(' · ');
}

function summaryFilterBarHtml(matchedCount) {
  if (!isSummaryView || searchQuery) return '';
  const label = summaryTargetLabel();
  const offBtn = '<button type="button" class="sfb-off" data-action="summary-off">전체 보기</button>';
  if (!label) {
    return `<div class="summary-filter-bar is-empty"><span>요약 보기 · 우리 팀이나 내 이름이 설정되어 있지 않습니다. [호출] 단추 또는 설정 &gt; 우리팀 설정에서 등록해 주세요.</span>${offBtn}</div>`;
  }
  return `<div class="summary-filter-bar"><span>요약 보기 · ${escapeHtml(label)} ${matchedCount}경기</span>${offBtn}</div>`;
}

function applySummaryButtonState() {
  if (!elBtnToggleSummary) return;
  elBtnToggleSummary.classList.toggle('is-active', isSummaryView);
  elBtnToggleSummary.setAttribute('aria-pressed', isSummaryView ? 'true' : 'false');
  elBtnToggleSummary.title = isSummaryView
    ? '요약 보기 ON · 우리 팀과 내 경기만 표시 중 (누르면 전체 보기)'
    : '우리 팀과 내 경기만 모아 보기 (다시 누르면 전체 보기)';
}

function setSummaryView(enabled) {
  isSummaryView = Boolean(enabled);
  try { localStorage.setItem(SUMMARY_VIEW_KEY, isSummaryView ? '1' : '0'); } catch (e) {}
  applySummaryButtonState();
  updateUI();
  showToast(isSummaryView ? '요약 보기: 우리 팀·내 경기와 이전 1경기~다음 2경기만 표시합니다.' : '전체 대진표를 표시합니다.');
}

let programmaticScrollResetTimer = null;

function getCurrentRaceTargetId() {
  if (!liveStatus) return '';
  const activeBreak = Array.isArray(liveStatus.breaks)
    ? liveStatus.breaks.find(b => b.state === 'running')
    : null;
  return activeBreak
    ? `break-card-${activeBreak.id}`
    : `race-card-${liveStatus.current_race_index || 1}`;
}

function setAutoFollowCurrentRace(enabled) {
  const next = Boolean(enabled);
  if (isAutoFollowCurrentRace === next) return;
  isAutoFollowCurrentRace = next;
  if (!next) {
    lastFollowedTargetId = '';
  }
  if (elBtnScrollCurrentRace) {
    elBtnScrollCurrentRace.classList.toggle('is-following', next);
    elBtnScrollCurrentRace.setAttribute('aria-pressed', next ? 'true' : 'false');
    elBtnScrollCurrentRace.title = next
      ? '현재 경기 실시간 따라가기 ON (스크롤하거나 다시 누르면 해제)'
      : '현재 진행 중인 경기로 스크롤 이동 및 실시간 따라가기';
  }
}

function markProgrammaticScrollWindow(durationMs = 950) {
  isProgrammaticAutoScroll = true;
  if (programmaticScrollResetTimer) {
    clearTimeout(programmaticScrollResetTimer);
  }
  programmaticScrollResetTimer = setTimeout(() => {
    isProgrammaticAutoScroll = false;
    programmaticScrollResetTimer = null;
  }, durationMs);
}

function scrollToCurrentRace(options = {}) {
  if (!liveStatus) return;
  const { silent = false, fromAutoFollow = false } = options;

  // 검색 필터로 인해 현재 경기 카드가 숨겨져 있다면 필터 해제 후 스크롤
  const activeBreak = Array.isArray(liveStatus.breaks)
    ? liveStatus.breaks.find(b => b.state === 'running')
    : null;

  const targetId = getCurrentRaceTargetId();
  if (!targetId) return;

  let targetEl = document.getElementById(targetId);
  // 요약 보기에서 대상 카드가 숨어 있으면(아직 시작 전 등) 그 뒤 첫 우리 경기로 간다
  if (!targetEl && isSummaryView && elRacesContainer) {
    const baseIdx = Number(liveStatus.current_race_index) || 1;
    targetEl = [...elRacesContainer.querySelectorAll('.race-card[data-race-index]')]
      .find(el => Number(el.dataset.raceIndex) >= baseIdx) || null;
  }
  if (!targetEl && searchQuery) {
    if (elInputSearch) elInputSearch.value = '';
    if (elBtnClearSearch) elBtnClearSearch.style.display = 'none';
    searchQuery = '';
    updateUI();
    targetEl = document.getElementById(targetId);
  }

  if (targetEl) {
    lastFollowedTargetId = targetId;
    markProgrammaticScrollWindow(950);
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (!silent && !fromAutoFollow && !liveStatus.current_race_index && !activeBreak) {
      showToast('아직 시작된 경기가 없어 1번째 경기로 이동했습니다.');
    }
  }
}

function handleClickCurrentRaceFollow() {
  if (isAutoFollowCurrentRace) {
    setAutoFollowCurrentRace(false);
    showToast('현재 경기 실시간 따라가기가 해제되었습니다.');
    return;
  }
  setAutoFollowCurrentRace(true);
  scrollToCurrentRace();
  if (liveStatus && (liveStatus.current_race_index || (Array.isArray(liveStatus.breaks) && liveStatus.breaks.some(b => b.state === 'running')))) {
    showToast('현재 경기 실시간 따라가기 ON (스크롤하면 해제됩니다)');
  }
}

// ──────────────────────────────────────────────────────────────────────────
//  우리팀(거제몽꾸·거제야르) 전체 대진표 고화질 이미지(PNG) 생성 및 다운로드
// ──────────────────────────────────────────────────────────────────────────

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateCanvasText(ctx, text, maxWidth) {
  const str = String(text || '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let len = str.length;
  while (len > 0 && ctx.measureText(str.slice(0, len) + '…').width > maxWidth) {
    len--;
  }
  return str.slice(0, Math.max(1, len)) + '…';
}

async function downloadScheduleImage() {
  if (!calculatedSchedule || !Array.isArray(calculatedSchedule.races)) {
    showToast('대진표 데이터가 아직 준비되지 않았습니다.');
    return;
  }

  const rawQ = (searchQuery || '').trim();
  const q = rawQ.toLowerCase();
  const isTeamFilter = !isSummaryView && (!q || ACTIVE_OUR_TEAMS.has(q) || q === '우리팀 전체' || q === '우리팀');
  const modeLabel = isSummaryView
    ? `요약${rawQ ? ` ${rawQ}` : ''} 대진표`
    : (rawQ ? `${rawQ} 대진표` : '전체 대진표');
  showToast(`${modeLabel} 이미지를 생성하고 있습니다...`);

  const allRaces = calculatedSchedule.races;
  const allBreaks = Array.isArray(calculatedSchedule.breaks) ? calculatedSchedule.breaks : [];

  const breaksByAfterIdx = new Map();
  allBreaks.forEach(b => {
    const idx = Number(b.after_race_index) || 1;
    if (!breaksByAfterIdx.has(idx)) breaksByAfterIdx.set(idx, []);
    breaksByAfterIdx.get(idx).push(b);
  });

  // 현재 화면 필터(searchQuery)와 동일하게 경기 + 휴식 항목 구성
  const renderItems = [];
  let targetRaceCount = 0;

  for (const race of allRaces) {
    const laneDataByNo = {};
    (race.lanes || []).forEach(l => {
      const ln = Number(l.lane);
      if (!Number.isNaN(ln) && ln >= 0 && ln <= 10) {
        if (!laneDataByNo[ln]) laneDataByNo[ln] = [];
        laneDataByNo[ln].push({
          ...l,
          relaySwimmers: getOurRelaySwimmers(race, l.team)
        });
      }
    });

    const isMatched = doesRaceMatchQuery(race, laneDataByNo, q) && (!isSummaryView || isSummaryRace(laneDataByNo));
    if (isMatched) {
      renderItems.push({ type: 'race', race });
      targetRaceCount++;
    }
    const attachedBreaks = breaksByAfterIdx.get(race.race_index) || [];
    if (isMatched || isTeamFilter) {
      for (const brk of attachedBreaks) {
        renderItems.push({ type: 'break', brk, afterRace: race });
      }
    }
  }

  if (targetRaceCount === 0) {
    showToast('저장할 출전 경기가 없습니다.');
    return;
  }

  // PC와 모바일 어디서든 동일한 최적 비율(480px)로 렌더링하여 글자 크기와 여백을 일관되게 유지
  const canvasW = 480;
  const fontStack = '"Pretendard", -apple-system, BlinkMacSystemFont, "Malgun Gothic", sans-serif';
  const padX = 6;
  const headerH = 62;
  const footerH = 24;
  const gapY = 4;

  const itemHeights = renderItems.map(item => {
    if (item.type === 'break') return 34;
    if (item.race.is_relay) {
      const hasMultiSwimmers = (item.race.lanes || []).some(l => {
        const sw = getOurRelaySwimmers(item.race, l.team);
        return Array.isArray(sw) && sw.length > 2;
      });
      return hasMultiSwimmers ? 68 : (ACTIVE_COMP_ID === 'geoje-2026' ? 56 : 86);
    }
    return ACTIVE_COMP_ID === 'geoje-2026' ? 56 : 86;
  });

  const contentH = itemHeights.reduce((sum, h) => sum + h, 0) + Math.max(0, renderItems.length - 1) * gapY;
  const canvasH = headerH + contentH + footerH;

  // 모바일/데스크톱 최대 캔버스 높이(16,384px) 및 면적(1,600만px) 한계 안에서 고해상도 배율 결정
  const maxByHeight = Math.floor((16000 / canvasH) * 100) / 100;
  const maxByArea = Math.floor(Math.sqrt(16000000 / (canvasW * canvasH)) * 100) / 100;
  const scale = Math.max(1, Math.min(2.5, maxByHeight, maxByArea));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(canvasW * scale);
  canvas.height = Math.round(canvasH * scale);

  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // 1. 전체 배경
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // 2. 상단 콤팩트 헤더 배너
  const cardW = canvasW - padX * 2;
  drawRoundedRect(ctx, padX, 6, cardW, 50, 9);
  ctx.fillStyle = '#0f172a';
  ctx.fill();

  const dayLbl = (ACTIVE_COMP.divisionDateLabels && ACTIVE_COMP.divisionDateLabels[currentDivision]) || '';
  const divTitle = currentDivision === 'student' ? `학생부(${dayLbl})` : `성인부(${dayLbl})`;
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 15.5px ${fontStack}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(`${ACTIVE_COMP.shortTitle} ${divTitle} ${modeLabel} (${targetRaceCount}경기)`, padX + 10, 22);

  // 2행: 시작 시각 안내 + 우측 컬러 범례 배지
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `700 11.5px ${fontStack}`;
  ctx.fillText(`${ACTIVE_COMP.startTime ||'08:30'} 시작 · 예정휴식 반영`, padX + 10, 42);

  const legendItems = ACTIVE_COMP_ID === 'geoje-2026'
    ? [
        { label: '거제몽꾸', bg: '#ffedd5', border: '#f97316', text: '#9a3412' },
        { label: '거제야르', bg: '#dbeafe', border: '#3b82f6', text: '#1e40af' },
        { label: '휴식', bg: '#dcfce7', border: '#10b981', text: '#065f46' }
      ]
    : [
        ...(ACTIVE_COMP.ourTeams || []).filter(t => !isIndividualTeam(t)).map(t => ({ label: t, bg: '#ffedd5', border: '#f97316', text: '#9a3412' })),
        { label: '휴식', bg: '#dcfce7', border: '#10b981', text: '#065f46' }
      ];
  let legX = padX + cardW - 8;
  for (let i = legendItems.length - 1; i >= 0; i--) {
    const lg = legendItems[i];
    ctx.font = `800 11px ${fontStack}`;
    const tw = ctx.measureText(lg.label).width + 12;
    legX -= tw;
    drawRoundedRect(ctx, legX, 33, tw, 18, 4);
    ctx.fillStyle = lg.bg;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = lg.border;
    ctx.stroke();
    ctx.fillStyle = lg.text;
    ctx.fillText(lg.label, legX + 6, 42);
    legX -= 5;
  }

  // 3. 각 경기 카드 및 휴식 카드 렌더링 (여백 최소화 & 글자 크기 확대)
  let curY = headerH;

  for (let idx = 0; idx < renderItems.length; idx++) {
    const item = renderItems[idx];
    const cardH = itemHeights[idx];

    if (item.type === 'break') {
      const brk = item.brk;
      const afterRace = item.afterRace;
      drawRoundedRect(ctx, padX, curY, cardW, cardH, 7);
      ctx.fillStyle = '#ecfdf5';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#10b981';
      ctx.stroke();

      const schedSec = brk.duration_sec || brk.scheduled_duration_sec || 600;
      const schedMin = Math.round(schedSec / 60);
      const badgeText = brk.state === 'scheduled'
        ? `<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴식 ${schedMin}분`
        : (brk.state === 'running' ? '<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게 중' : `<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게 ${formatMMSS(schedSec)}`);

      const midY = curY + cardH / 2;
      ctx.font = `900 12px ${fontStack}`;
      const bdgW = ctx.measureText(badgeText).width + 12;
      drawRoundedRect(ctx, padX + 6, curY + 5, bdgW, cardH - 10, 5);
      ctx.fillStyle = '#0d9488';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(badgeText, padX + 12, midY);

      let timeRightStr = '';
      if (brk.state === 'scheduled') {
        const estS = brk.estimated_started_at ? new Date(brk.estimated_started_at) : null;
        const estE = brk.estimated_finished_at ? new Date(brk.estimated_finished_at) : null;
        timeRightStr = estS ? (estE ? `${formatTimeHM(estS)}~${formatTimeHM(estE)}` : formatTimeHM(estS)) : `${schedMin}분`;
      } else if (brk.started_at) {
        timeRightStr = formatTimeHM(new Date(brk.started_at), true);
      }

      let trW = 0;
      if (timeRightStr) {
        ctx.font = `800 12px monospace`;
        trW = ctx.measureText(timeRightStr).width + 10;
        drawRoundedRect(ctx, padX + cardW - trW - 6, curY + 5, trW, cardH - 10, 4);
        ctx.fillStyle = '#d1fae5';
        ctx.fill();
        ctx.fillStyle = '#047857';
        ctx.fillText(timeRightStr, padX + cardW - trW - 1, midY);
      }

      const titleStr = `${afterRace.primary_match_no}번 다음 · ${brk.label || `휴식 ${schedMin}분`}`;
      ctx.fillStyle = '#065f46';
      ctx.font = `800 12.5px ${fontStack}`;
      const maxBreakTitleW = cardW - bdgW - trW - 26;
      ctx.fillText(truncateCanvasText(ctx, titleStr, maxBreakTitleW), padX + 12 + bdgW, midY);

      curY += cardH + gapY;
      continue;
    }

    const race = item.race;
    drawRoundedRect(ctx, padX, curY, cardW, cardH, 7);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();

    // 1열: [경기번호] [성별] [종목명] ... [예상/실제 시간]
    const row1Y = curY + 14;
    let cursorX = padX + 6;

    // 경기번호
    const noText = String(race.primary_match_no || '');
    ctx.font = `900 12.5px ${fontStack}`;
    const noW = Math.max(28, ctx.measureText(noText).width + 10);
    drawRoundedRect(ctx, cursorX, curY + 4, noW, 20, 4);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(noText, cursorX + 5, row1Y);
    cursorX += noW + 4;

    // 성별 배지
    const genText = displayGender(race.gender) || '-';
    ctx.font = `800 12px ${fontStack}`;
    const genW = ctx.measureText(genText).width + 10;
    drawRoundedRect(ctx, cursorX, curY + 4, genW, 20, 4);
    if (genText === '남자') {
      ctx.fillStyle = '#eff6ff';
      ctx.fill();
      ctx.fillStyle = '#2563eb';
    } else if (genText === '여자') {
      ctx.fillStyle = '#fff1f2';
      ctx.fill();
      ctx.fillStyle = '#e11d48';
    } else {
      ctx.fillStyle = '#f3e8ff';
      ctx.fill();
      ctx.fillStyle = '#7c3aed';
    }
    ctx.fillText(genText, cursorX + 5, row1Y);
    cursorX += genW + 5;

    // 우측 예상/실제 시작 시각 먼저 계산하여 종목명 최대 폭 확보
    const timeStr = raceTimeText(race);
    let timeW = 0;
    if (timeStr) {
      ctx.font = `800 12px monospace`;
      timeW = ctx.measureText(timeStr).width + 10;
      drawRoundedRect(ctx, padX + cardW - timeW - 6, curY + 4, timeW, 20, 4);
      ctx.fillStyle = '#f1f5f9';
      ctx.fill();
      ctx.fillStyle = '#0284c7';
      ctx.fillText(timeStr, padX + cardW - timeW - 1, row1Y);
    }

    // 종목명 (큰 글씨 + 여백 없이 꽉 차게 표시)
    const compactEvent = formatCompactEventTitle(race);
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 13.5px ${fontStack}`;
    const maxEventW = Math.max(60, (padX + cardW - timeW - 10) - cursorX);
    ctx.fillText(truncateCanvasText(ctx, compactEvent, maxEventW), cursorX, row1Y);

    // 2열: 1~4레인 (거제) 또는 1~8레인 2행×4열 (부산)
    const laneDataByNo = {};
    (race.lanes || []).forEach(l => {
      const ln = Number(l.lane);
      if (!Number.isNaN(ln) && ln >= 0 && ln <= 10) {
        if (!laneDataByNo[ln]) laneDataByNo[ln] = [];
        laneDataByNo[ln].push({
          ...l,
          relaySwimmers: getOurRelaySwimmers(race, l.team)
        });
      }
    });

    const maxLanes = ACTIVE_COMP_ID === 'geoje-2026' ? 4 : 8;
    const laneRows = Math.ceil(maxLanes / 4);
    const laneGap = 4;
    const totalLaneW = cardW - 12;
    const singleLaneW = (totalLaneW - laneGap * 3) / 4;
    const lanesAreaTop = curY + 27;
    const lanesAreaH = cardH - 31;
    const singleLaneH = (lanesAreaH - laneGap * (laneRows - 1)) / laneRows;

    for (let laneNo = 1; laneNo <= maxLanes; laneNo++) {
      const rowIdx = Math.floor((laneNo - 1) / 4);
      const colIdx = (laneNo - 1) % 4;
      const lx = padX + 6 + colIdx * (singleLaneW + laneGap);
      const laneY = lanesAreaTop + rowIdx * (singleLaneH + laneGap);
      const laneH = singleLaneH;
      const entries = laneDataByNo[laneNo] || [];
      const hasMongkku = entries.some(e => e.team === '거제몽꾸' || (ACTIVE_COMP_ID !== 'geoje-2026' && isOurEntry(e)));
      const hasYareu = entries.some(e => e.team === '거제야르');

      drawRoundedRect(ctx, lx, laneY, singleLaneW, laneH, 5);
      if (hasMongkku) {
        ctx.fillStyle = '#ffedd5';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#f97316';
        ctx.stroke();
      } else if (hasYareu) {
        ctx.fillStyle = '#dbeafe';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#3b82f6';
        ctx.stroke();
      } else {
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#e2e8f0';
        ctx.stroke();
      }

      // 레인 번호
      ctx.font = `800 11.5px ${fontStack}`;
      ctx.fillStyle = hasMongkku ? '#ea580c' : (hasYareu ? '#2563eb' : '#94a3b8');
      ctx.fillText(String(laneNo), lx + 4, laneY + laneH / 2);

      const textStartX = lx + 14;
      const maxTextW = singleLaneW - 17;
      ctx.fillStyle = hasMongkku ? '#9a3412' : (hasYareu ? '#1e40af' : (entries.length > 0 ? '#334155' : '#cbd5e1'));

      // 단체전이고 우리팀 영자 명단이 있는 경우 2줄로 나누어 또렷하게 표시 (팀명 제외)
      const relayEntryWithSwimmers = race.is_relay
        ? entries.find(e => Array.isArray(e.relaySwimmers) && e.relaySwimmers.length > 0)
        : null;

      if (relayEntryWithSwimmers) {
        const swList = relayEntryWithSwimmers.relaySwimmers;
        const half = Math.ceil(swList.length / 2);
        const line1 = swList.slice(0, half).join(' ');
        const line2 = swList.slice(half).join(' ');
        ctx.font = `800 12px ${fontStack}`;
        if (line2) {
          ctx.fillText(truncateCanvasText(ctx, line1, maxTextW), textStartX, laneY + laneH * 0.32);
          ctx.fillText(truncateCanvasText(ctx, line2, maxTextW), textStartX, laneY + laneH * 0.72);
        } else {
          ctx.fillText(truncateCanvasText(ctx, line1, maxTextW), textStartX, laneY + laneH / 2);
        }
      } else {
        // 개인전은 선수 이름만 표시하고, 타팀 단체전은 화면과 동일하게 '-' 표시
        let displayNames = '-';
        if (entries.length > 0 && !race.is_relay) {
          displayNames = entries.map(e => e.name || '-').join('/');
        }
        ctx.font = (hasMongkku || hasYareu)
          ? `800 14px ${fontStack}`
          : `700 13.5px ${fontStack}`;
        ctx.fillText(truncateCanvasText(ctx, displayNames, maxTextW), textStartX, laneY + laneH / 2);
      }
    }

    curY += cardH + gapY;
  }

  // 4. 하단 푸터
  ctx.fillStyle = '#64748b';
  ctx.font = `700 10.5px ${fontStack}`;
  ctx.fillText(
    `저장: ${new Date().toLocaleString('ko-KR')} · 거제몽꾸 & 거제야르`,
    padX + 2,
    canvasH - 11
  );

  // 5. PNG 파일 다운로드 실행
  const safeComp = String(ACTIVE_COMP.shortTitle || 'Swimmers').replace(/[\\/:*?"<>|\s]+/g, '_');
  const safeSuffix = rawQ ? rawQ.replace(/[\\/:*?"<>|\s]+/g, '_') + '_대진표' : '전체대진표';
  const divName = ACTIVE_COMP.singleSequence
    ? (divisionView === 'all' ? '전체' : divisionDisplayLabel(divisionView))
    : (currentDivision === 'student' ? '학생부' : '성인부');
  const fileName = `${safeComp}_${divName}_${safeSuffix}.png`;
  const triggerDownload = (url) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  if (canvas.toBlob) {
    canvas.toBlob((blob) => {
      if (!blob) {
        triggerDownload(canvas.toDataURL('image/png'));
        return;
      }
      const blobUrl = URL.createObjectURL(blob);
      triggerDownload(blobUrl);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
      showToast(`${modeLabel} 이미지(${targetRaceCount}경기) 다운로드가 완료되었습니다.`);
    }, 'image/png');
  } else {
    triggerDownload(canvas.toDataURL('image/png'));
    showToast(`${modeLabel} 이미지(${targetRaceCount}경기) 다운로드가 완료되었습니다.`);
  }
}

function bindEvents() {
  // 상단 [ 대진표 저장] 버튼 클릭 (현재 검색·필터 상태 기준으로 저장)
  if (elBtnDownloadScheduleImage) {
    elBtnDownloadScheduleImage.addEventListener('click', () => downloadScheduleImage());
  }

  // 상단 [현재순번] 및 [현재 경기] 버튼 클릭 시 현재 진행 중인 카드로 스크롤 + 실시간 따라가기 ON/OFF
  if (elCtrlCurrentNo) {
    elCtrlCurrentNo.addEventListener('click', handleClickCurrentRaceFollow);
  }
  if (elBtnScrollCurrentRace) {
    elBtnScrollCurrentRace.addEventListener('click', handleClickCurrentRaceFollow);
  }

  // [요약] 토글: 우리 팀·내 경기만 보기 ↔ 전체 보기
  applySummaryButtonState();
  if (elBtnToggleSummary) {
    elBtnToggleSummary.addEventListener('click', () => setSummaryView(!isSummaryView));
  }
  if (elRacesContainer) {
    // 헤더의 '학생부'/'일반부' 표시: 누르면 목록 맨 위 부 선택 띠로 올라가 깜빡이고 바꾸는 법을 알려 준다
    document.getElementById('ctrlDivisionChip')?.addEventListener('click', () => {
      const bar = elRacesContainer.querySelector('.division-filter-bar');
      if (!bar) return;
      const top = bar.getBoundingClientRect().top + window.scrollY - (elLiveControllerCard ? elLiveControllerCard.offsetHeight + 16 : 0);
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      bar.classList.remove('is-guide');
      void bar.offsetWidth;
      bar.classList.add('is-guide');
      setTimeout(() => bar.classList.remove('is-guide'), 2000);
      showToast(`지금 ${divisionDisplayLabel(divisionView)} 경기만 보고 있습니다. 여기서 [전체]를 누르면 모든 경기가 보입니다.`);
    });
    elRacesContainer.addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('[data-action="summary-off"]')) {
        // 요약의 [전체 보기]는 학생부·일반부 선택도 '전체'로 돌린다 (모든 경기가 다시 보이게)
        if (divisionView !== 'all') {
          divisionView = 'all';
          try { localStorage.setItem(DIVISION_VIEW_KEY, divisionView); } catch (err) {}
        }
        setSummaryView(false);
      }
    });
  }

  // 사용자가 직접 스크롤(휠·터치·스크롤바 드래그·방향키)하면 현재 경기 자동 따라가기 즉시 해제
  const cancelAutoFollowOnUserScroll = (e) => {
    if (!isAutoFollowCurrentRace) return;
    const target = e?.target;
    if (target && target.closest && target.closest('.call-list-modal-overlay, .student-modal-overlay, .swimmer-suggest-dropdown, .fsb-steps-track')) {
      return;
    }
    if (e.type === 'scroll' && isProgrammaticAutoScroll) return;
    isProgrammaticAutoScroll = false;
    setAutoFollowCurrentRace(false);
  };
  window.addEventListener('wheel', cancelAutoFollowOnUserScroll, { passive: true });
  window.addEventListener('touchmove', cancelAutoFollowOnUserScroll, { passive: true });
  window.addEventListener('scroll', cancelAutoFollowOnUserScroll, { passive: true });
  document.documentElement.addEventListener('scroll', cancelAutoFollowOnUserScroll, { passive: true });
  window.addEventListener('keydown', (e) => {
    if (!isAutoFollowCurrentRace) return;
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) {
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      isProgrammaticAutoScroll = false;
      setAutoFollowCurrentRace(false);
    }
  });

  // [호출 선수 단추] -> 호출 대상(7~15경기 전) & 응원 목록(7경기 이내) 모달 열기
  const elBtnOpenCallList = document.getElementById('btnOpenCallList');
  const elCallListModal = document.getElementById('callListModalOverlay');
  const elBtnCloseCallList = document.getElementById('btnCloseCallListModal');
  const elCallListBody = document.getElementById('callListModalBody');
  const elCallListBaseInfo = document.getElementById('callListBaseInfo');

  function renderCallListModal() {
    if (!elCallListBody) return;
    reloadUserTeamConfig();
    const myName = getMySwimmerName(ACTIVE_COMP_ID);
    const hasTeamSaved = hasSavedLocalTeamConfig();
    const needsQuickSetup = !myName || !hasTeamSaved;

    const simOverrideIdx = Number(localStorage.getItem(`swimmers_sim_override_${ACTIVE_COMP_ID}_${currentDivision}`) || 0);
    const rawCurIdx = simOverrideIdx > 0
      ? simOverrideIdx
      : Number(liveStatus?.current_race_index || 0);
    const baseIdx = rawCurIdx > 0 ? rawCurIdx : 1;
    const baseRace = (currentRaces || [])[baseIdx - 1];
    if (elCallListBaseInfo) {
      const simTag = simOverrideIdx > 0 ? '[가상 테스트] ' : '';
      elCallListBaseInfo.textContent = rawCurIdx > 0 && baseRace
        ? `${simTag}현재 진행: ${baseRace.primary_match_no}번 ${formatCompactEventTitle(baseRace)} 기준`
        : `경기 대기 중 (첫 경기 기준) · 우리팀: ${ACTIVE_OUR_ENTRIES.join(', ') || '미설정'}`;
    }

    let quickSetupHtml = '';
    if (needsQuickSetup) {
      const topTeams = getAllTeamsFromRaces(currentRaces || []).slice(0, 16);
      const curEntries = USER_TEAM_CFG.entries || [];
      const teamChips = topTeams.map(t => {
        const isSel = curEntries.includes(t.team);
        return `<button type="button" data-quick-pick-team="${escapeHtml(t.team)}" style="padding:3px 8px;border-radius:999px;font-size:11px;font-weight:700;cursor:pointer;border:1px solid ${isSel ? '#0284c7' : '#cbd5e1'};background:${isSel ? '#0284c7' : '#ffffff'};color:${isSel ? '#ffffff' : '#334155'};">${escapeHtml(t.team)}</button>`;
      }).join('');

      quickSetupHtml = `
        <section style="background:#fff7ed;border:1px solid #fdba74;border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:13.5px;color:#9a3412;">내 이름과 우리팀을 설정해 주세요</strong>
            <button type="button" id="btnGoTeamSettingsFromCall" style="border:1px solid #0284c7;background:#ffffff;color:#0284c7;border-radius:8px;padding:4px 9px;font-size:11.5px;font-weight:800;cursor:pointer;">설정판으로 이동</button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <input type="text" id="quickInputMyName" value="${escapeHtml(myName)}" placeholder="내 이름 (예: 장정은)" style="flex:1;min-width:120px;height:34px;padding:0 10px;border-radius:8px;border:1px solid #cbd5e1;font-size:12.5px;font-weight:700;" />
            <input type="text" id="quickInputMyTeam" value="${escapeHtml(USER_TEAM_CFG.rawInput)}" placeholder="팀 이름 (예: 파닥)" style="flex:1;min-width:120px;height:34px;padding:0 10px;border-radius:8px;border:1px solid #cbd5e1;font-size:12.5px;font-weight:700;" />
            <button type="button" id="btnQuickSaveNameTeam" style="height:34px;padding:0 12px;border-radius:8px;border:none;background:#0284c7;color:#ffffff;font-size:12.5px;font-weight:800;cursor:pointer;">저장</button>
          </div>
          ${teamChips ? `<div style="display:flex;flex-wrap:wrap;gap:4px;">${teamChips}</div>` : ''}
        </section>
      `;
    } else {
      quickSetupHtml = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:8px 12px;font-size:12px;">
          <span style="color:#334155;font-weight:700;">내 이름: <strong>${escapeHtml(myName)}</strong> · 우리팀: <strong>${escapeHtml(ACTIVE_OUR_ENTRIES.join(', '))}</strong></span>
          <button type="button" id="btnGoTeamSettingsFromCall" style="border:1px solid #cbd5e1;background:#ffffff;color:#334155;border-radius:7px;padding:3px 8px;font-size:11.5px;font-weight:800;cursor:pointer;">설정판으로 이동</button>
        </div>
      `;
    }

    const callTargets = [];  // 7경기 ~ 15경기 전 (7 <= diff <= 15)
    const cheerTargets = []; // 현재 ~ 7경기 이내 (0 <= diff < 7)

    for (const race of (currentRaces || [])) {
      const diff = race.race_index - baseIdx;
      if (diff < 0 || diff > 15) continue;

      const matchedEntries = [];
      for (const l of (race.lanes || [])) {
        if (race.is_relay) {
          if (ACTIVE_OUR_TEAMS.has(l.team)) {
            const relaySws = getOurRelaySwimmers(race, l.team);
            if (Array.isArray(relaySws) && relaySws.length > 0) {
              relaySws.forEach(sw => matchedEntries.push({ name: sw, team: l.team, lane: l.lane }));
            } else {
              matchedEntries.push({ name: l.name || l.team, team: l.team, lane: l.lane });
            }
          }
        } else if (isOurEntry(l)) {
          matchedEntries.push({ name: l.name, team: l.team, lane: l.lane });
        }
      }

      if (matchedEntries.length === 0) continue;
      for (const me of matchedEntries) {
        const rec = {
          diff,
          raceIndex: race.race_index,
          matchNo: race.primary_match_no,
          eventLabel: `${displayGender(race.gender)} ${formatCompactEventTitle(race)}`.trim(),
          lane: me.lane,
          name: me.name,
          team: me.team
        };
        if (diff >= 7) {
          callTargets.push(rec);
        } else {
          cheerTargets.push(rec);
        }
      }
    }

    const renderGroupHtml = (title, sub, list, emptyText, badgeCls) => {
      const rows = list.length > 0
        ? list.map(item => {
            const phone = getLocalPhone(item.name);
            const diffBadge = item.diff === 0 ? '진행중' : `${item.diff}경기 전`;
            return `
              <div class="call-swimmer-row" style="cursor:default;">
                <span class="call-diff-badge ${badgeCls}">${diffBadge}</span>
                <div class="call-swimmer-info" data-call-swimmer="${escapeHtml(item.name)}" style="cursor:pointer;" title="${escapeHtml(item.name)} 전화 연결">
                  <div class="call-swimmer-top">
                    <strong>${escapeHtml(item.name)}</strong>
                    <span class="call-swimmer-team" title="${escapeHtml(item.team)}">${escapeHtml(displayTeamName(item.team))} · ${item.lane}레인</span>
                  </div>
                  <div class="call-swimmer-event">${escapeHtml(item.matchNo)}번 ${escapeHtml(item.eventLabel)}</div>
                </div>
                <button type="button" class="call-phone-pill" data-alert-swimmer="${escapeHtml(item.name)}" data-alert-match="${escapeHtml(item.matchNo)}" data-alert-event="${escapeHtml(item.eventLabel)}" data-alert-lane="${item.lane}" data-alert-diff="${item.diff}" style="border:1px solid #0284c7;background:#eff6ff;color:#0284c7;cursor:pointer;" title="${escapeHtml(item.name)} 님에게 실시간 호출 알람 보내기">알람</button>
                <button type="button" class="call-phone-pill ${phone ? 'has-phone' : ''}" data-call-swimmer="${escapeHtml(item.name)}" style="border:none;cursor:pointer;" title="${escapeHtml(item.name)} 전화 연결">${phone ? '전화' : '번호연결'}</button>
                ${phone ? `<button type="button" class="call-phone-unlink-btn" data-unlink-phone="${escapeHtml(item.name)}" title="${escapeHtml(item.name)} 연결된 전화번호 해제" aria-label="전화번호 연결 해제">✕</button>` : ''}
              </div>
            `;
          }).join('')
        : `<div class="call-empty-msg">${escapeHtml(emptyText)}</div>`;

      return `
        <section class="call-group-sec">
          <div class="call-group-hdr">
            <h4>${title} <span class="call-count-badge">${list.length}명</span></h4>
            <span>${sub}</span>
          </div>
          <div class="call-group-list">${rows}</div>
        </section>
      `;
    };

    elCallListBody.innerHTML =
      quickSetupHtml +
      renderGroupHtml('<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg> 호출 대상 (7~15경기 전)', '1차 소집 준비 · 클릭 시 전화/알람', callTargets, '현재 7~15경기 이내 호출 대상 선수가 없습니다.', 'is-call') +
      renderGroupHtml('<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg> 응원 목록 (7경기 이내)', '곧 출발/진행 중 · 클릭 시 전화/알람', cheerTargets, '현재 7경기 이내 출전 예정 선수가 없습니다.', 'is-cheer');
  }

  if (elBtnOpenCallList && elCallListModal) {
    elBtnOpenCallList.addEventListener('click', () => {
      renderCallListModal();
      elCallListModal.style.display = 'flex';
    });
  }
  if (elBtnCloseCallList && elCallListModal) {
    elBtnCloseCallList.addEventListener('click', () => {
      elCallListModal.style.display = 'none';
    });
  }
  if (elCallListModal) {
    elCallListModal.addEventListener('click', async (e) => {
      if (e.target === elCallListModal) {
        elCallListModal.style.display = 'none';
        return;
      }
      if (e.target.closest('#btnGoTeamSettingsFromCall')) {
        elCallListModal.style.display = 'none';
        const targetHash = `#/${ACTIVE_COMP_ID}/settings-team`;
        try {
          if (window.top && window.top !== window) window.top.location.hash = targetHash;
          else window.location.href = `index.html${targetHash}`;
        } catch (err) {
          window.location.href = `index.html${targetHash}`;
        }
        return;
      }
      const quickTeamChip = e.target.closest('[data-quick-pick-team]');
      if (quickTeamChip) {
        const tName = quickTeamChip.getAttribute('data-quick-pick-team');
        const inpTeam = document.getElementById('quickInputMyTeam');
        if (inpTeam && tName) {
          const cur = inpTeam.value.split(/[,\n]+/).map(s => s.trim()).filter(Boolean);
          const idx = cur.indexOf(tName);
          if (idx >= 0) cur.splice(idx, 1);
          else cur.push(tName);
          inpTeam.value = cur.join(', ');
        }
        return;
      }
      if (e.target.closest('#btnQuickSaveNameTeam')) {
        const nVal = (document.getElementById('quickInputMyName')?.value || '').trim();
        let tVal = (document.getElementById('quickInputMyTeam')?.value || '').trim();
        if (nVal) {
          const matchedTeams = findTeamsBySwimmerName(currentRaces || [], nVal);
          if (matchedTeams.length === 1) {
            tVal = matchedTeams[0].team;
          }
        }
        saveMySwimmerName(ACTIVE_COMP_ID, nVal);
        saveUserTeamConfig(ACTIVE_COMP_ID, tVal);
        try {
          if (window.top && window.top !== window) {
            window.top.dispatchEvent(new StorageEvent('storage', {
              key: `swimmers_my_name_v1_${ACTIVE_COMP_ID}`,
              newValue: nVal || null
            }));
          }
        } catch (err) {}
        reloadUserTeamConfig();
        updateUI();
        renderCallListModal();
        showToast(tVal ? `내 이름과 팀('${tVal}') 설정이 저장되었습니다.` : '내 이름과 우리팀 설정이 저장되었습니다.');
        return;
      }
      const alertBtn = e.target.closest('[data-alert-swimmer]');
      if (alertBtn) {
        const swName = alertBtn.getAttribute('data-alert-swimmer');
        const matchNo = alertBtn.getAttribute('data-alert-match') || '';
        const eventLabel = alertBtn.getAttribute('data-alert-event') || '';
        const lane = alertBtn.getAttribute('data-alert-lane') || '';
        const diffRaw = alertBtn.getAttribute('data-alert-diff');
        const diff = (diffRaw !== null && diffRaw !== '' && !Number.isNaN(Number(diffRaw))) ? Number(diffRaw) : null;
        const diffText = diff === 0 ? '현재 진행중' : (diff !== null ? `${diff}경기 전` : '');
        const senderName = getAlertSenderName();
        try {
          const res = await sendCallAlert(ACTIVE_COMP_ID, {
            targetName: swName,
            matchNo,
            eventLabel,
            lane,
            diff,
            senderName,
            message: `${matchNo}번 ${eventLabel} (${lane}레인)${diffText ? ` · ${diffText}` : ''} 소집 호출입니다.`
          });
          if (res && !res.delivered) {
            showToast(`'${swName}' 사용자가 온라인이 아닙니다.`);
          } else {
            showToast(`'${swName}' 님에게 호출 알람을 보냈습니다.`);
          }
        } catch (err) {
          console.error('sendCallAlert error:', err);
          showToast('알람 발송 중 오류가 발생했습니다.');
        }
        return;
      }
      const unlinkBtn = e.target.closest('[data-unlink-phone]');
      if (unlinkBtn) {
        const swName = unlinkBtn.getAttribute('data-unlink-phone');
        if (swName) {
          saveLocalPhone(swName, '');
          renderCallListModal();
          showToast(`'${swName}' 님의 연결된 전화번호를 해제했습니다.`);
        }
        return;
      }
      const rowBtn = e.target.closest('[data-call-swimmer]');
      if (rowBtn) {
        const swName = rowBtn.getAttribute('data-call-swimmer');
        const res = await callSwimmerByName(swName);
        if (res && (res.status === 'picked_and_called' || res.status === 'saved_and_called')) {
          renderCallListModal();
        }
      }
    });
  }

  // [즉시 새로고침 아이콘]
  if (elBtnManualRefresh) {
    elBtnManualRefresh.addEventListener('click', async () => {
      liveStatus = await fetchLiveStatus(currentDivision);
      updateUI();
      showToast('최신 진행 상태를 새로고침했습니다.');
    });
  }

  // 검색창 포커스 / 클릭 / 입력 / 추천 선수 클릭 / 닫기
  if (elInputSearch) {
    elInputSearch.addEventListener('focus', () => {
      renderSwimmerSuggestions(elInputSearch.value);
    });

    elInputSearch.addEventListener('click', () => {
      if (elSwimmerSuggestDropdown && elSwimmerSuggestDropdown.style.display === 'none') {
        renderSwimmerSuggestions(elInputSearch.value);
      }
    });

    // 휴대폰 자판의 [완료]·다른 곳 누름으로 검색칸을 떠나면: 선수 이름과 똑같을 때 트레이스+요약으로 확정
    elInputSearch.addEventListener('blur', () => {
      const v = searchQuery;
      setTimeout(() => {
        if (searchQuery === v && document.activeElement !== elInputSearch) commitSwimmerSearch(v);
      }, 250);
    });

    elInputSearch.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        if (elSwimmerSuggestDropdown) elSwimmerSuggestDropdown.style.display = 'none';
        elInputSearch.blur();
        if (e.key === 'Enter') commitSwimmerSearch(searchQuery);
      }
    });

    elInputSearch.addEventListener('input', (e) => {
      const val = e.target.value.trim();
      if (elBtnClearSearch) elBtnClearSearch.style.display = val ? 'block' : 'none';
      searchQuery = val;
      renderSwimmerSuggestions(val);
      updateUI();
      clearTimeout(traceTypeTimer);
      traceTypeTimer = setTimeout(() => {
        // 입력 중(포커스 있음)이면 칸을 비우지 않는다 — 이름을 다 치고 칸을 떠났을 때만 확정
        if (searchQuery === val && document.activeElement !== elInputSearch) commitSwimmerSearch(val);
      }, 1500);
    });
  }

  if (elBtnClearSearch) {
    elBtnClearSearch.addEventListener('click', () => {
      if (elInputSearch) elInputSearch.value = '';
      elBtnClearSearch.style.display = 'none';
      searchQuery = '';
      if (elSwimmerSuggestDropdown) elSwimmerSuggestDropdown.style.display = 'none';
      updateUI();
    });
  }

  if (elSwimmerSuggestDropdown) {
    elSwimmerSuggestDropdown.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('[data-action="close-suggest"]');
      if (closeBtn) {
        e.stopPropagation();
        elSwimmerSuggestDropdown.style.display = 'none';
        if (elInputSearch) elInputSearch.blur();
        return;
      }

      const trBtn = e.target.closest('[data-trace-remove]');
      if (trBtn) {
        e.stopPropagation();
        const nm = trBtn.getAttribute('data-trace-remove');
        removeTrace(nm);
        showToast(`'${nm}' 선수를 트레이스에서 뺐습니다.`);
        renderSwimmerSuggestions(elInputSearch ? elInputSearch.value : '');
        updateUI();
        return;
      }
      const regBtn = e.target.closest('[data-action="register-name"]');
      if (regBtn) {
        e.stopPropagation();
        const inp = elSwimmerSuggestDropdown.querySelector('[data-role="register-name"]');
        const nm = String(inp && inp.value || '').trim();
        if (!nm) { if (inp) inp.focus(); return; }
        saveMySwimmerName(ACTIVE_COMP_ID, nm);
        showToast(`내 이름을 '${nm}'(으)로 등록했습니다. 요약 보기에 내 경기가 함께 나옵니다.`);
        renderSwimmerSuggestions(elInputSearch ? elInputSearch.value : '');
        updateUI();
        return;
      }
      const chip = e.target.closest('[data-suggest-name]');
      if (!chip) return;
      const name = chip.getAttribute('data-suggest-name');
      if (elInputSearch) elInputSearch.value = name;
      if (elBtnClearSearch) elBtnClearSearch.style.display = 'block';
      searchQuery = name;
      elSwimmerSuggestDropdown.style.display = 'none';
      if (commitSwimmerSearch(name)) return;
      updateUI();
    });
  }

  // 검색창 외부 클릭 시 추천 드롭다운 닫기
  document.addEventListener('click', (e) => {
    // 추천 목록은 검색 줄 전체 폭으로 검색창 밖(같은 줄)에 있으므로 함께 안쪽으로 본다
    if (elCtrlSearchBox && !elCtrlSearchBox.contains(e.target)
        && !(elSwimmerSuggestDropdown && elSwimmerSuggestDropdown.contains(e.target))) {
      if (elSwimmerSuggestDropdown) elSwimmerSuggestDropdown.style.display = 'none';
    }
  });

  // race-card 내부 클릭 위임: [시작 아이콘], [시작 취소 아이콘], 학생 이름 클릭
  if (elRacesContainer) {
    elRacesContainer.addEventListener('click', async (e) => {
      // 1. 학생 이름 클릭 -> 사진 & 전화번호 모달
      const studentEl = e.target.closest('.student-clickable');
      if (studentEl) {
        const studentName = studentEl.getAttribute('data-student-name');
        if (studentName) openStudentModal(studentName);
        return;
      }

      // 0. 한 줄 순서 대회의 '전체 / 학생부 / 일반부' 보기 (누구나)
      const viewBtn = e.target.closest('[data-division-view]');
      if (viewBtn) {
        divisionView = viewBtn.getAttribute('data-division-view');
        try { localStorage.setItem(DIVISION_VIEW_KEY, divisionView); } catch (err) {}
        updateUI();
        return;
      }

      // 1-1. 경기 진행 조작(시작·취소·휴게·종료)은 관리자만. 버튼은 숨겨 두지만 클릭도 한 번 더 막는다.
      const controlBtn = e.target.closest('[data-action]');
      if (controlBtn && LIVE_CONTROL_ACTIONS.has(controlBtn.getAttribute('data-action')) && !canControlLive()) {
        showToast('경기 진행 조작은 관리자만 할 수 있습니다. 관리자 계정으로 로그인해 주세요.');
        return;
      }

      // 2. [시작 아이콘] 클릭 (DB 통신 대기 없이 0초 즉시 반영 + 주황색 미동기화 힌트 표시)
      const startBtn = e.target.closest('[data-action="start-race"]');
      if (startBtn) {
        const raceIdx = Number(startBtn.getAttribute('data-index'));
        if (!currentRaces[raceIdx - 1]) return;

        // 클릭한 race-card 높이(+간격 6px) 측정 후 시작 처리 시 그 높이만큼 자동 스크롤
        const clickedCard = startBtn.closest('.race-card');
        const scrollStep = clickedCard ? clickedCard.offsetHeight + 6 : 66;

        try {
          await startRaceFromUi(raceIdx);
          window.scrollBy({ top: scrollStep, behavior: 'smooth' });
        } catch (err) {
          console.error('startRaceAt error:', err);
          showToast('경기 시작 처리 중 오류가 발생했습니다.');
        }
        return;
      }

      // 2-2. 각 경기 [(휴)] 버튼 클릭 -> 확인 후 해당 경기 바로 뒤에 휴게 대기 카드 삽입 (시간 측정은 [▶ 휴게 시작] 클릭 시 시작)
      const breakAfterBtn = e.target.closest('[data-action="break-after-race"]');
      if (breakAfterBtn) {
        const raceIdx = Number(breakAfterBtn.getAttribute('data-index'));
        const raceObj = currentRaces[raceIdx - 1];
        if (!raceObj) return;

        if (!window.confirm('이 경기 이후로 휴식 시간을 가집니까?')) {
          return;
        }

        try {
          liveStatus = await scheduleBreakAfter(currentDivision, raceIdx, liveStatus);
          updateUI();
          showToast(`[${raceObj.primary_match_no}번] 경기 이후 휴게가 추가되었습니다. '▶ 휴게 시작'을 누르면 시간을 체크합니다.`);
        } catch (err) {
          console.error('scheduleBreakAfter error:', err);
          showToast('휴게 추가 처리 중 오류가 발생했습니다.');
        }
        return;
      }

      // 3. [시작 취소 아이콘] 클릭
      const cancelBtn = e.target.closest('[data-action="cancel-race"]');
      if (cancelBtn && !cancelBtn.disabled) {
        const raceIdx = Number(cancelBtn.getAttribute('data-index'));
        const raceObj = currentRaces[raceIdx - 1];
        if (!raceObj) return;

        try {
          liveStatus = await cancelRaceAt(currentDivision, raceIdx, liveStatus);
          updateUI();
          showToast(`[${raceObj.primary_match_no}번] 경기 시작이 취소되었습니다.`);
        } catch (err) {
          console.error('cancelRaceAt error:', err);
          showToast('시작 취소 처리 중 오류가 발생했습니다.');
        }
        return;
      }

      // 3-2. 예정 휴식 카드의 [▶ 휴게 시작] 버튼 클릭
      const startSchedBreakBtn = e.target.closest('[data-action="start-scheduled-break"]');
      if (startSchedBreakBtn) {
        const breakId = startSchedBreakBtn.getAttribute('data-break-id');

        try {
          liveStatus = await startBreak(currentDivision, liveStatus, breakId);
          updateUI();
          scrollToCurrentRace();
          showToast('예정된 휴식이 시작되었습니다.');
        } catch (err) {
          console.error('startScheduledBreak error:', err);
          showToast('예정 휴식 시작 처리 중 오류가 발생했습니다.');
        }
        return;
      }

      // 4. [휴게 종료] 버튼 클릭
      const endBreakBtn = e.target.closest('[data-action="end-break"]');
      if (endBreakBtn && !endBreakBtn.disabled) {
        const breakId = endBreakBtn.getAttribute('data-break-id');

        try {
          liveStatus = await endBreak(currentDivision, breakId, liveStatus);
          updateUI();
          const nextRace = currentRaces[(liveStatus.current_race_index || 1) - 1];
          showToast(
            nextRace
              ? `<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게가 종료되고 [${nextRace.primary_match_no}번] 경기가 시작되었습니다.`
              : '<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게가 종료되었습니다.'
          );
        } catch (err) {
          console.error('endBreak error:', err);
          showToast('휴게 종료 처리 중 오류가 발생했습니다.');
        }
        return;
      }

      // 5. [휴게 취소] 버튼 클릭
      const cancelBreakBtn = e.target.closest('[data-action="cancel-break"]');
      if (cancelBreakBtn) {
        const breakId = cancelBreakBtn.getAttribute('data-break-id');

        try {
          liveStatus = await cancelBreak(currentDivision, breakId, liveStatus);
          updateUI();
          showToast('휴게 카드가 삭제되었습니다.');
        } catch (err) {
          console.error('cancelBreak error:', err);
          showToast('휴게 취소 처리 중 오류가 발생했습니다.');
        }
        return;
      }

      // 6. 마지막 경기 이후 [ 경기종료] 버튼 클릭
      const finishAllBtn = e.target.closest('[data-action="finish-all-races"]');
      if (finishAllBtn && !finishAllBtn.disabled) {
        try {
          liveStatus = await finishAllRaces(currentDivision, liveStatus);
          updateUI();
          showToast('모든 경기가 종료 처리되었습니다. 수고하셨습니다!');
        } catch (err) {
          console.error('finishAllRaces error:', err);
          showToast('경기 종료 처리 중 오류가 발생했습니다.');
        }
        return;
      }

      // 7. 마지막 경기 이후 [↩ 종료 취소] 버튼 클릭
      const cancelFinishAllBtn = e.target.closest('[data-action="cancel-finish-all"]');
      if (cancelFinishAllBtn && !cancelFinishAllBtn.disabled) {
        try {
          liveStatus = await cancelFinishAllRaces(currentDivision, liveStatus);
          updateUI();
          showToast('↩ 경기 종료 처리가 취소되어 마지막 경기 진행 중 상태로 복귀했습니다.');
        } catch (err) {
          console.error('cancelFinishAllRaces error:', err);
          showToast('경기 종료 취소 처리 중 오류가 발생했습니다.');
        }
      }
    });
  }

  // 학생 모달 이벤트
  if (elBtnCloseStudentModal) {
    elBtnCloseStudentModal.addEventListener('click', closeStudentModal);
  }
  if (elStudentModal) {
    elStudentModal.addEventListener('click', (e) => {
      if (e.target === elStudentModal) closeStudentModal();
    });
  }

  // 스크롤 시 하단 플로팅 전체 종목 순서 바 표시 및 업데이트 (모바일 터치 스크롤 포함)
  const handleScheduleScroll = () => {
    const curY = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    if (fsbClosedAtScrollY !== null && Math.abs(curY - fsbClosedAtScrollY) < 24) {
      return;
    }
    fsbClosedAtScrollY = null;
    if (fsbScrollRafId) return;
    fsbScrollRafId = requestAnimationFrame(() => {
      fsbScrollRafId = null;
      updateFloatingStrokeOrderBar(true);
    });
  };
  window.addEventListener('scroll', handleScheduleScroll, { passive: true });
  document.addEventListener('scroll', handleScheduleScroll, { passive: true, capture: true });
  window.addEventListener('touchmove', handleScheduleScroll, { passive: true });

  if (elBtnToggleFsbVertical) {
    elBtnToggleFsbVertical.addEventListener('click', () => {
      isFsbExpanded = !isFsbExpanded;
      if (!isFsbExpanded) fsbOpenDrawerKey = null;
      fsbLastActiveStepKey = null;
      updateFloatingStrokeOrderBar(false);
    });
  }

  if (elBtnCloseFloatingStrokeBar) {
    elBtnCloseFloatingStrokeBar.addEventListener('click', () => {
      fsbClosedAtScrollY = window.scrollY || document.documentElement.scrollTop || 0;
      isFsbExpanded = false;
      fsbOpenDrawerKey = null;
      if (elFloatingStrokeBar) {
        elFloatingStrokeBar.classList.remove('is-expanded', 'has-drawer');
        elFloatingStrokeBar.style.display = 'none';
      }
    });
  }

  function scrollToRaceIndex(targetRaceIdx) {
    let targetEl = document.getElementById(`race-card-${targetRaceIdx}`);
    if (!targetEl && searchQuery) {
      if (elInputSearch) elInputSearch.value = '';
      if (elBtnClearSearch) elBtnClearSearch.style.display = 'none';
      searchQuery = '';
      updateUI();
      targetEl = document.getElementById(`race-card-${targetRaceIdx}`);
    }
    if (targetEl) {
      const ctrlBottom = elLiveControllerCard ? elLiveControllerCard.getBoundingClientRect().bottom : 80;
      const rect = targetEl.getBoundingClientRect();
      const targetY = Math.max(0, (window.scrollY || document.documentElement.scrollTop || 0) + rect.top - ctrlBottom - 12);
      window.scrollTo({ top: targetY, behavior: 'smooth' });
    }
  }

  if (elFloatingStrokeBar) {
    elFloatingStrokeBar.addEventListener('click', (e) => {
      // 1. 세부 순서 서랍 안의 개별 그룹/성별 항목 클릭 -> 해당 경기로 바로 이동
      const subBtn = e.target.closest('[data-fsb-sub-race]');
      if (subBtn) {
        const targetRaceIdx = Number(subBtn.getAttribute('data-fsb-sub-race')) || 1;
        const stepKey = subBtn.getAttribute('data-fsb-parent-step');
        if (stepKey) {
          fsbForcedStepKey = stepKey;
          fsbForcedStepUntil = Date.now() + 900;
          fsbLastActiveStepKey = null;
        }
        scrollToRaceIndex(targetRaceIdx);
        return;
      }

      // 2. 서랍 닫기 버튼
      if (e.target.closest('[data-fsb-close-drawer]')) {
        fsbOpenDrawerKey = null;
        updateFloatingStrokeOrderBar(false);
        return;
      }

      // 2-2. 세로 패널의 [▼ 세부순서] 버튼 클릭 시에만 세부 순서 서랍 토글
      const toggleDetailBtn = e.target.closest('[data-fsb-toggle-detail]');
      if (toggleDetailBtn) {
        e.stopPropagation();
        const detailKey = toggleDetailBtn.getAttribute('data-fsb-toggle-detail');
        if (detailKey) {
          fsbOpenDrawerKey = (fsbOpenDrawerKey === detailKey) ? null : detailKey;
          updateFloatingStrokeOrderBar(false);
        }
        return;
      }

      // 3. 하단 네비게이션 칩 / 세로 패널 종목 행 클릭 -> 세부사항을 열지 않고 해당 종목 첫 경기로 바로 이동
      const chip = e.target.closest('[data-fsb-first-race]');
      if (!chip) return;
      const targetRaceIdx = Number(chip.getAttribute('data-fsb-first-race')) || 1;
      const stepKey = chip.getAttribute('data-fsb-step-key');
      if (stepKey) {
        fsbOpenDrawerKey = null;
        fsbForcedStepKey = stepKey;
        fsbForcedStepUntil = Date.now() + 900;
        fsbLastActiveStepKey = null;
        updateFloatingStrokeOrderBar(false);
      }
      scrollToRaceIndex(targetRaceIdx);
    });
  }
}

function buildSubOrdersDrawerHtml(step) {
  if (!step || !Array.isArray(step.subOrders) || step.subOrders.length === 0) return '';
  const itemsHtml = step.subOrders.map((sub, idx) => {
    const rangeText = sub.firstMatchNo === sub.lastMatchNo
      ? `${sub.firstMatchNo}`
      : `${sub.firstMatchNo}~${sub.lastMatchNo}`;
    const ourCls = sub.hasOurTeam ? ' is-our-sub' : '';
    return `
      <button type="button" class="fsb-sub-chip${ourCls}" data-fsb-sub-race="${sub.firstRaceIndex}" data-fsb-parent-step="${escapeHtml(step.key)}" title="${escapeHtml(sub.label)} (${rangeText}, ${sub.raceCount}경기)로 이동">
        <span class="fsb-sub-seq">${idx + 1}.</span>
        <span class="fsb-sub-label">${escapeHtml(sub.label)}</span>
        <span class="fsb-sub-range">${rangeText}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="fsb-sub-drawer" role="region" aria-label="${escapeHtml(step.displayName)} 세부 배치 순서">
      <div class="fsb-sub-drawer-hdr">
        <span class="fsb-sub-drawer-title">
          <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg> ${step.orderNo}. ${escapeHtml(step.displayName)} 세부 순서
          ${step.patternLabel ? `<span class="fsb-pattern-badge">${escapeHtml(step.patternLabel)}</span>` : ''}
        </span>
        <button type="button" class="fsb-sub-drawer-close" data-fsb-close-drawer="1" title="세부 순서 접기">접기 ▲</button>
      </div>
      <div class="fsb-sub-chips-wrap">
        ${itemsHtml}
      </div>
    </div>
  `;
}

function getViewportFocusedRace() {
  if (!elRacesContainer || !Array.isArray(currentRaces) || currentRaces.length === 0) {
    return currentRaces[0] || null;
  }
  const cards = elRacesContainer.querySelectorAll('.race-card[data-race-index]');
  if (!cards.length) return currentRaces[0] || null;

  const ctrlBottom = elLiveControllerCard ? elLiveControllerCard.getBoundingClientRect().bottom : 80;
  const focalY = ctrlBottom + 36;

  let bestCard = cards[0];
  let bestDist = Infinity;
  for (const card of cards) {
    const rect = card.getBoundingClientRect();
    const centerY = (rect.top + rect.bottom) * 0.5;
    const dist = Math.abs(centerY - focalY);
    if (dist < bestDist) {
      bestDist = dist;
      bestCard = card;
    }
  }
  const rIdx = Number(bestCard.getAttribute('data-race-index')) || 1;
  return currentRaces[rIdx - 1] || currentRaces[0] || null;
}

function updateFloatingStrokeOrderBar(showIfHidden = false) {
  if (!elFloatingStrokeBar || !elFsbStepsTrack) return;
  if (showIfHidden && elFloatingStrokeBar.style.display === 'none') {
    elFloatingStrokeBar.style.display = 'block';
  }
  if (elFloatingStrokeBar.style.display === 'none') return;

  const steps = getCurrentDivisionStrokeSteps();
  if (!steps.length) return;
  const focusedRace = getViewportFocusedRace();
  if (!focusedRace) return;

  const currentStrokeKey = (fsbForcedStepKey && Date.now() < fsbForcedStepUntil)
    ? fsbForcedStepKey
    : focusedRace.stroke;
  const activeIdx = Math.max(0, steps.findIndex(s => s.key === currentStrokeKey));
  const activeStep = steps[activeIdx] || steps[0];

  const openDrawerStep = fsbOpenDrawerKey ? steps.find(s => s.key === fsbOpenDrawerKey) : null;
  const shouldShowPanel = isFsbExpanded || Boolean(openDrawerStep);

  elFloatingStrokeBar.classList.toggle('is-expanded', shouldShowPanel);
  elFloatingStrokeBar.classList.toggle('has-drawer', Boolean(openDrawerStep));
  if (elBtnToggleFsbVertical) {
    elBtnToggleFsbVertical.classList.toggle('is-open', isFsbExpanded);
    elBtnToggleFsbVertical.setAttribute('aria-expanded', String(isFsbExpanded));
    elBtnToggleFsbVertical.textContent = isFsbExpanded ? '전체순서접기 ▼' : '전체순서보기 ▲';
  }

  const divCacheKey = `${ACTIVE_COMP_ID}|${currentDivision}`;
  if (fsbLastDivision !== divCacheKey) {
    fsbLastDivision = divCacheKey;
    fsbLastActiveStepKey = null;
    elFsbStepsTrack.innerHTML = steps.map((st, idx) => {
      const sep = idx > 0 ? `<span class="fsb-step-sep">-</span>` : '';
      return `${sep}<button type="button" class="fsb-step-chip" data-fsb-step-key="${escapeHtml(st.key)}" data-fsb-first-race="${st.firstRaceIndex}" title="${escapeHtml(st.fullLabel)} — 클릭하여 해당 종목으로 이동">${idx + 1}.${escapeHtml(st.shortLabel)}</button>`;
    }).join('');
  }

  if (elFsbVerticalPanel) {
    const divTitle = currentDivision === 'adult'
      ? `${ACTIVE_COMP.shortTitle} 성인부 전체 경기 순서`
      : `${ACTIVE_COMP.shortTitle} 학생부 전체 경기 순서`;

    if (isFsbExpanded) {
      elFsbVerticalPanel.innerHTML = `
        <div class="fsb-vert-header">
          <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg> ${escapeHtml(divTitle)} (${steps.length}종목)</span>
          <span style="font-size:11px; color:#94a3b8; font-weight:700;">종목 클릭: 이동 · 세부순서 클릭: 펼치기</span>
        </div>
        ${steps.map((st, idx) => {
          const isAct = idx === activeIdx;
          const isDrawerOpen = fsbOpenDrawerKey === st.key;
          return `
            <div class="fsb-vert-item-wrap">
              <div class="fsb-vert-step ${isAct ? 'is-active' : ''} ${isDrawerOpen ? 'is-drawer-open' : ''}" data-fsb-step-key="${escapeHtml(st.key)}" data-fsb-first-race="${st.firstRaceIndex}" role="button" tabindex="0">
                <span class="fsb-vert-step-left">
                  <span class="fsb-vert-num">${idx + 1}</span>
                  <span class="fsb-vert-title">${escapeHtml(st.fullLabel.replace(/^\d+\.\s*/, ''))}</span>
                </span>
                <button type="button" class="fsb-vert-caret" data-fsb-toggle-detail="${escapeHtml(st.key)}" style="background:rgba(15,23,42,0.35);border:1px solid rgba(148,163,184,0.35);border-radius:6px;padding:3px 7px;cursor:pointer;">${isDrawerOpen ? '▲ 접기' : '▼ 세부순서'}</button>
              </div>
              ${isDrawerOpen ? buildSubOrdersDrawerHtml(st) : ''}
            </div>
          `;
        }).join('')}
      `;
    } else if (openDrawerStep) {
      elFsbVerticalPanel.innerHTML = buildSubOrdersDrawerHtml(openDrawerStep);
    } else {
      elFsbVerticalPanel.innerHTML = '';
    }
  }

  const chips = elFsbStepsTrack.querySelectorAll('.fsb-step-chip');
  chips.forEach((chip, idx) => {
    const st = steps[idx];
    const isAct = idx === activeIdx;
    const isPassed = idx < activeIdx;
    const isDrawerOpen = st && fsbOpenDrawerKey === st.key;
    chip.classList.toggle('is-active', isAct);
    chip.classList.toggle('is-passed', isPassed);
    chip.classList.toggle('is-drawer-open', Boolean(isDrawerOpen));
    chip.setAttribute('aria-expanded', String(Boolean(isDrawerOpen)));
  });

  if (fsbLastActiveStepKey !== activeStep.key) {
    fsbLastActiveStepKey = activeStep.key;
    const activeChip = chips[activeIdx];
    if (activeChip && typeof activeChip.scrollIntoView === 'function') {
      activeChip.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }
}

/**
 * 휴게 진행 중일 때만 1초마다 경과 시간 UI 갱신 (대진표 상태는 onSnapshot 실시간 구독으로 변경 시에만 수신하여 Firestore 읽기 94% 절감)
 */
function startCountdownTimer() {
  setInterval(() => {
    if (calculatedSchedule?.activeBreak) {
      updateUI();
    }
  }, 1000);
  // 예상 알림: 경기 상태가 안 바뀌어도 30초마다 '몇 분 뒤'를 고치고, 알림 시각이 되면 울린다
  setInterval(() => {
    if (calculatedSchedule && !calculatedSchedule.activeBreak) updateRaceAlerts(calculatedSchedule, new Date());
  }, 30000);
}

function showToast(msg) {
  if (!elLiveToastBar || !elToastMessage) return;
  // 글 길이에 맞춰 6~15초. 누르면 고정되고, 설정 > 로그 확인 에 기록된다 (toast-log.js)
  showManagedToast(elLiveToastBar, msg, { textEl: elToastMessage });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
