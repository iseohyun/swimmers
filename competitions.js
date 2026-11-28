// ==========================================================================
// Swimmers - Multi-Competition Registry (Single Source of Truth)
// 등록된 대회 메타데이터, 메뉴 구성, 팀 정보, DB 문서 경로 관리
// ==========================================================================

export const DEFAULT_COMPETITION_ID = "busan-2026";
export const ACTIVE_COMPETITION_STORAGE_KEY = "swimmers_active_competition_id";

export const COMPETITIONS = [
  {
    id: "busan-2026",
    shortTitle: "부산체육회장배 2026",
    subtitle: "제4회 전국 생활체육 수영대회",
    fullTitle: "제4회 부산광역시체육회장배 전국 생활체육 수영대회",
    subNote: "2027 전국생활체육 대축전 부산대표 선발전",
    dateRange: "2026. 11. 29(일)",
    sortDate: "2026-11-29",
    venue: "부산사직실내수영장",
    host: "부산광역시체육회",
    organizer: "부산광역시수영연맹",
    ourTeams: ["파닥"],
    teamBadgeColors: {
      "파닥": "primary"
    },
    divisionDateLabels: {
      student: "",
      adult: ""
    },
    startTime: "08:30",
    scheduleSourceUrl: "http://www.busanswimming.kr/BoardView.asp?idx=873&gubun=notice&page=1&searchCode=&searchStr=",
    scheduleSourceLabel: "부산광역시수영연맹 공식 대진표 공지",
    hasProspectus: true,
    hasCoachMeeting: true,
    hasLiveSchedule: {
      student: true,
      adult: true
    },
    hasEntryAnalysis: {
      student: true,
      adult: true
    },
    hasProgressSummary: {
      student: true,
      adult: true
    },
    hasResultAnalysis: {
      student: false,
      adult: false
    },
    hasRecordsDb: {
      student: false,
      adult: false
    },
    liveDocIds: {
      student: "live_status_busan_2026_student",
      adult: "live_status_busan_2026_adult"
    },
    localCacheKeys: {
      student: "swimmers_live_status_busan_2026_student",
      adult: "swimmers_live_status_busan_2026_adult"
    },
    eventOrder: {
      student: {
        "계영 200m": 1,
        "자유형 50m": 2,
        "평영 50m": 3,
        "배영 50m": 4,
        "접영 50m": 5,
        "혼계영 200m": 6
      },
      adult: {
        "계영 200m": 1,
        "자유형 50m": 2,
        "평영 50m": 3,
        "배영 50m": 4,
        "접영 50m": 5,
        "혼계영 200m": 6,
        "울트라핀 200m": 7
      }
    },
    groups: {
      student: ["유아부", "1~2학년", "3~4학년", "5~6학년", "중등부"],
      adult: ["29세이하", "30~39세", "40~49세", "50~59세", "60세이상"]
    },
    strokes: {
      student: [
        { key: "자유형", label: "자유형 50m", shortLabel: "자유형", cls: "seg-free", swatchCls: "swatch-free" },
        { key: "평영", label: "평영 50m", shortLabel: "평영", cls: "seg-breast", swatchCls: "swatch-breast" },
        { key: "배영", label: "배영 50m", shortLabel: "배영", cls: "seg-back", swatchCls: "swatch-back" },
        { key: "접영", label: "접영 50m", shortLabel: "접영", cls: "seg-fly", swatchCls: "swatch-fly" }
      ],
      adult: [
        { key: "자유형", label: "자유형 50m", shortLabel: "자유형", cls: "seg-free", swatchCls: "swatch-free" },
        { key: "평영", label: "평영 50m", shortLabel: "평영", cls: "seg-breast", swatchCls: "swatch-breast" },
        { key: "배영", label: "배영 50m", shortLabel: "배영", cls: "seg-back", swatchCls: "swatch-back" },
        { key: "접영", label: "접영 50m", shortLabel: "접영", cls: "seg-fly", swatchCls: "swatch-fly" }
      ]
    },
    registrationFields: {
      birthDate: { required: true, needed: true },
      gender: { required: true, needed: true },
      name: { required: true, needed: true },
      event1: { required: true, needed: true },
      event2: { required: false, needed: true },
      phone: { required: false, needed: true, note: "팀 연락용 (선택)" },
      address: { required: false, needed: false, note: "모집요강상 필요없음" }
    },
    photoShare: null
  },
  {
    id: "geoje-2026",
    shortTitle: "거제시장배 2026",
    subtitle: "제19회 전국마스터즈 수영대회",
    fullTitle: "2026년 제19회 거제시장배 전국 마스터즈 수영대회",
    subNote: "거제시체육회 주최 · 거제시수영연맹 주관",
    dateRange: "2026. 10. 24(토) ~ 10. 25(일)",
    sortDate: "2026-10-24",
    venue: "거제 동부학생수영장",
    host: "거제시체육회",
    organizer: "거제시수영연맹",
    ourTeams: ["거제몽꾸", "거제야르"],
    teamBadgeColors: {
      "거제몽꾸": "mongkku",
      "거제야르": "yareu"
    },
    divisionDateLabels: {
      student: "24일",
      adult: "25일"
    },
    startTime: "08:30",
    scheduleSourceUrl: null,
    scheduleSourceLabel: null,
    hasProspectus: true,
    hasCoachMeeting: true,
    hasLiveSchedule: {
      student: true,
      adult: true
    },
    hasEntryAnalysis: {
      student: true,
      adult: true
    },
    hasProgressSummary: {
      student: true,
      adult: true
    },
    hasResultAnalysis: {
      student: true,
      adult: true
    },
    hasRecordsDb: {
      student: true,
      adult: true
    },
    liveDocIds: {
      student: "live_status_student_2026",
      adult: "live_status_adult_2026"
    },
    localCacheKeys: {
      student: "gmdc_live_status_student_2026",
      adult: "gmdc_live_status_adult_2026"
    },
    eventOrder: {
      student: {
        "계영 200m": 1,
        "접영 50m": 2,
        "배영 50m": 3,
        "평영 50m": 4,
        "자유형 50m": 5,
        "혼계영 200m": 6
      },
      adult: {
        "핀접영 50m": 1,
        "배영 50m": 2,
        "계영 200m": 3,
        "접영 50m": 4,
        "핀자유형 50m": 5,
        "평영 50m": 6,
        "혼계영 200m": 7,
        "자유형 50m": 8,
        "혼성핀계영 300m": 9
      }
    },
    groups: {
      student: ["1그룹", "2그룹", "3그룹", "4그룹", "5그룹", "6그룹", "7그룹"],
      adult: ["1그룹", "2그룹", "3그룹", "4그룹", "5그룹", "6그룹"]
    },
    strokes: {
      student: [
        { key: "접영", label: "접영 50m", shortLabel: "접영", cls: "seg-fly", swatchCls: "swatch-fly" },
        { key: "배영", label: "배영 50m", shortLabel: "배영", cls: "seg-back", swatchCls: "swatch-back" },
        { key: "평영", label: "평영 50m", shortLabel: "평영", cls: "seg-breast", swatchCls: "swatch-breast" },
        { key: "자유형", label: "자유형 50m", shortLabel: "자유형", cls: "seg-free", swatchCls: "swatch-free" }
      ],
      adult: [
        { key: "핀접영", label: "핀접영 50m", shortLabel: "핀접영", cls: "seg-fin-fly", swatchCls: "swatch-fin-fly" },
        { key: "배영", label: "배영 50m", shortLabel: "배영", cls: "seg-back", swatchCls: "swatch-back" },
        { key: "접영", label: "접영 50m", shortLabel: "접영", cls: "seg-fly", swatchCls: "swatch-fly" },
        { key: "핀자유형", label: "핀자유형 50m", shortLabel: "핀자유", cls: "seg-fin-free", swatchCls: "swatch-fin-free" },
        { key: "평영", label: "평영 50m", shortLabel: "평영", cls: "seg-breast", swatchCls: "swatch-breast" },
        { key: "자유형", label: "자유형 50m", shortLabel: "자유형", cls: "seg-free", swatchCls: "swatch-free" }
      ]
    },
    registrationFields: {
      birthDate: { required: true, needed: true },
      gender: { required: true, needed: true },
      name: { required: true, needed: true },
      event1: { required: true, needed: true },
      event2: { required: false, needed: true },
      phone: { required: true, needed: true },
      address: { required: true, needed: true, note: "거제시민 우선접수 확인용" }
    },
    photoShare: {
      title: "'거시배 영상_사진' 네이버 밴드",
      subtitle: "일정별로 경기 사진과 영상을 공유하는 네이버 밴드입니다.",
      url: "https://band.us/n/a5aab0K5u5a3R",
      code: "NRM-ABJ-B3",
      inviteText: `[밴드 초대장]\n박재홍 5그룹 핀접 핀자 계영님이 당신을 '거시배 영상_사진' 밴드에 초대합니다.\n\n초대 코드: NRM-ABJ-B3\n\nhttps://band.us/n/a5aab0K5u5a3R`
    }
  }
];

export function getCompetitionById(compId) {
  return COMPETITIONS.find(c => c.id === compId) || COMPETITIONS[0];
}

export function getActiveCompetitionIdFromUrlOrStorage() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("comp");
    if (fromQuery && COMPETITIONS.some(c => c.id === fromQuery)) {
      return fromQuery;
    }
    const hash = window.location.hash || "";
    const m = hash.match(/^#\/([^/]+)\//);
    if (m && COMPETITIONS.some(c => c.id === m[1])) {
      return m[1];
    }
    const saved = localStorage.getItem(ACTIVE_COMPETITION_STORAGE_KEY);
    if (saved && COMPETITIONS.some(c => c.id === saved)) {
      return saved;
    }
  } catch (e) {}
  return DEFAULT_COMPETITION_ID;
}

export function setActiveCompetitionId(compId) {
  if (!COMPETITIONS.some(c => c.id === compId)) return;
  try {
    localStorage.setItem(ACTIVE_COMPETITION_STORAGE_KEY, compId);
  } catch (e) {}
}
