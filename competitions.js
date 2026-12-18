// ==========================================================================
// Swimmers - Multi-Competition Registry (Single Source of Truth)
// 등록된 대회 메타데이터, 메뉴 구성, 팀 정보, DB 문서 경로 관리
// ==========================================================================

export const DEFAULT_COMPETITION_ID = "gyeongnam-2026";   // 처음 접속(주소에 #/대회/화면 없음) 때 여는 대회
export const ACTIVE_COMPETITION_STORAGE_KEY = "swimmers_active_competition_id";

export const COMPETITIONS = [
  {
    // 12.18 연맹 최종 대진표(대진표 DB, bracketDb). 학생부·일반부가 종목마다 번갈아 진행되므로
    // 대회 전체를 한 줄 순서로 진행한다(singleSequence): 대진표 문서 1개(<대회>_all) · 진행 문서 1개를
    // 학생부·성인부 화면이 함께 쓰고, 각 화면은 기본으로 자기 부 경기만 보여 준다.
    id: "gyeongnam-2026",
    singleSequence: true,
    combinedProgress: true,   // 학생부·성인부 진행요약을 대회요강 > 진행요약(통합분석) 하나로 — 전체/성인부/학생부 선택
    defaultView: "bracket",                    // 이 대회를 열 때 첫 화면 (대회요강 > 대진표: 학생부·일반부 한 순서)
    newMenus: ["bracket", "ops-guide", "seat-guide", "coach-meeting", "prospectus", "progress-summary"],  // 사이드바 NEW 배지 (한 번 열어 보면 사라짐)
    // 대회요강에 더 보이는 안내 문서 (coach-meeting-content.js 의 OPS_GUIDE_BY_COMP · SEAT_GUIDE_BY_COMP)
    guideDocs: ["ops-guide", "seat-guide"],
    newMenusRev: "1218",   // 12.18 최종 대진표·감독자회의 자료·세부운영지침 — 바꾸면 배지가 다시 뜬다
    shortTitle: "경남연맹회장배 2026",
    subtitle: "전국 마스터즈 수영대회",
    fullTitle: "2026 경남수영연맹 회장배 전국 마스터즈 수영대회",
    subNote: "2027 전국생활체육대축전 수영경기 경남선발전 겸",
    dateRange: "2026. 12. 20(일)",
    sortDate: "2026-12-20",
    venue: "창원실내수영장",
    host: "경상남도수영연맹",
    organizer: "경상남도수영연맹",
    ourTeams: [],   // 개인 출전 대회 — '개인'은 팀이 아니므로 우리 팀 기본값 없음 (각자 이름을 등록)
    teamBadgeColors: {},
    divisionDateLabels: {
      student: "",
      adult: ""
    },
    startTime: "08:30",   // 세부운영지침: 경기 시작 08:30, 개회식 11:30
    scheduleSourceUrl: null,
    scheduleSourceLabel: null,
    hasProspectus: true,
    hasCoachMeeting: true,
    hasLiveSchedule: {
      student: true,
      adult: true
    },
    // 대진표 화면 위 안내 띠 (예상 대진표가 아니므로 schedulePreview 가 아니라 scheduleNotice — 메뉴에 '(예상)'이 붙지 않음)
    schedulePreview: null,
    scheduleNotice: {
      label: "최종 대진표",
      text: "12. 18 연맹 최종 대진표입니다. 학생부·일반부가 종목마다 번갈아 진행되므로 대진표를 하나로 합쳤습니다. 아래 '전체 / 학생부 / 일반부'로 골라 볼 수 있습니다. 예상 시각은 08:30 시작, 11:30 개회식(20분 휴식으로 가정), 부산체육회장배 실제 진행 속도를 기준으로 했습니다."
    },
    // 대진표는 공개 저장소가 아니라 Firestore(competition_brackets/<대회>_all)에 실명으로 둔다.
    // revs 는 판 이름: 기기에 같은 판이 있으면 DB 를 읽지 않는다. 새 판을 올렸을 때만 바꾼다.
    bracketDb: {
      collection: "competition_brackets",
      revs: { all: "final-1218" }
    },
    hasResultAnalysis: {
      student: false,
      adult: false
    },
    hasRecordsDb: {
      student: false,
      adult: false
    },
    // 한 줄 순서(singleSequence): 두 부가 같은 진행 문서를 쓴다
    liveDocIds: {
      student: "live_status_gyeongnam_2026_all",
      adult: "live_status_gyeongnam_2026_all"
    },
    localCacheKeys: {
      student: "swimmers_live_status_gyeongnam_2026_all",
      adult: "swimmers_live_status_gyeongnam_2026_all"
    },
    // 경기순서: 핀자유형100(일반부) → 자유형50 → 배영50 → 계영200 → 접영50 → 평영50 → 혼계영200 (두 부 번갈아)
    eventOrder: {
      student: {
        "핀자유형 100m": 1,
        "자유형 50m": 2,
        "배영 50m": 3,
        "계영 200m": 4,
        "접영 50m": 5,
        "평영 50m": 6,
        "혼계영 200m": 7
      },
      adult: {
        "핀자유형 100m": 1,
        "자유형 50m": 2,
        "배영 50m": 3,
        "계영 200m": 4,
        "접영 50m": 5,
        "평영 50m": 6,
        "혼계영 200m": 7
      }
    },
    // 학생부 = 12세이하부(1G~3G) + 15세이하부(4G), 일반부 = 5G~8G (나이는 한국 나이: 2026 - 출생연도 + 1)
    groups: {
      student: ["1G", "2G", "3G", "4G"],
      adult: ["5G", "6G", "7G", "8G"]
    },
    strokes: {
      student: [
        { key: "자유형", label: "자유형 50m", shortLabel: "자유형", cls: "seg-free", swatchCls: "swatch-free" },
        { key: "배영", label: "배영 50m", shortLabel: "배영", cls: "seg-back", swatchCls: "swatch-back" },
        { key: "접영", label: "접영 50m", shortLabel: "접영", cls: "seg-fly", swatchCls: "swatch-fly" },
        { key: "평영", label: "평영 50m", shortLabel: "평영", cls: "seg-breast", swatchCls: "swatch-breast" }
      ],
      adult: [
        { key: "핀자유형", label: "핀자유형 100m", shortLabel: "핀자유", cls: "seg-fin-free", swatchCls: "swatch-fin-free" },
        { key: "자유형", label: "자유형 50m", shortLabel: "자유형", cls: "seg-free", swatchCls: "swatch-free" },
        { key: "배영", label: "배영 50m", shortLabel: "배영", cls: "seg-back", swatchCls: "swatch-back" },
        { key: "접영", label: "접영 50m", shortLabel: "접영", cls: "seg-fly", swatchCls: "swatch-fly" },
        { key: "평영", label: "평영 50m", shortLabel: "평영", cls: "seg-breast", swatchCls: "swatch-breast" }
      ]
    },
    divisionLabels: { student: "학생부", adult: "일반부" },
    // 모집서 그룹 '?' 설명에 붙는 그룹 기준
    groupRules: {
      student: "12세이하부 1G 7~8세 · 2G 9~10세 · 3G 11~12세 / 15세이하부 4G 13~15세",
      adult: "일반부 5G 16~29세 · 6G 30~39세 · 7G 40~49세 · 8G 50세 이상"
    },
    registrationFields: {
      birthDate: { required: true, needed: true },
      gender: { required: true, needed: true },
      name: { required: true, needed: true },
      event1: { required: true, needed: true },
      event2: { required: false, needed: true, note: "1인 2종목까지 (단체전 제외)" },
      phone: { required: false, needed: true, note: "팀 연락용 (신청서에는 들어가지 않음)" },
      // mode "region": 시·도 + 시·군·구 선택 (주민등록상 주소). 경남이면 대축전 경남선발 대상
      address: { required: true, needed: true, mode: "region", defaultSido: "경상남도", note: "주민등록상 주소. 경남이면 대축전 경남선발 대상" },
      relay: { required: false, needed: true, note: "단체전 명단은 경기 당일 오전 제출" }
    },
    // 참가신청서 엑셀(연맹 양식) 채우기. 칸별 작성 요령은 대회마다 달라서 여기서 정하고, 시스템이 알아서 맞춰 쓴다.
    entryFormTemplate: {
      url: "reference/gyeongnam-2026/참가신청서.xlsx",
      fileName: "2026 경남수영연맹회장배 참가신청서",
      birthFormat: "yymmdd-g",   // 850101-1 (뒷자리 첫 숫자: 1900년대 남1·여2, 2000년대 남3·여4)
      addressFormat: "sigun",    // 시 또는 군 (도 지역은 "거제시", 특별·광역시는 "부산광역시")
      eventFormat: "compact"     // 자유형50
    },
    // 모집 안내 (모집 화면 머리말): 기간 강조 + 접수처 메일·메일 제목 복사
    recruitInfo: {
      periodLabel: "11. 30(월) 09:00 ~ 12. 6(일) 17:00",
      deadline: "2026-12-06T17:00:00+09:00",
      note: "선착순 · 전체 1,000명 · 팀당 40명",
      email: "gn_aquatics@naver.com",
      mailSubject: "2026 경남수영연맹회장배 참가신청(부별/팀명/인원)"
    },
    // 원문 자료 (reference 폴더). 대회요강·모집서 화면의 '원문받기'
    referenceDocs: {
      prospectus: { url: "reference/gyeongnam-2026/참가요강.hwp", label: "참가요강 (hwp)" },
      entryForm: { url: "reference/gyeongnam-2026/참가신청서.xlsx", label: "참가신청서 양식 (xlsx)" },
      refereeForm: { url: "reference/gyeongnam-2026/심판실습신청서.hwp", label: "심판 실습신청서 (hwp)" },
      opsGuide: { url: "reference/gyeongnam-2026/세부운영지침.pdf", label: "세부운영지침 12.18 보완 (pdf)" },
      coachMeeting: { url: "reference/gyeongnam-2026/감독자회의자료.pdf", label: "감독자 회의 자료 (pdf)" }
    },
    photoShare: null
  },
  {
    id: "busan-2026",
    combinedProgress: true,   // 학생부·성인부 진행요약을 대회요강 > 진행요약(통합분석) 하나로 — 전체/성인부/학생부 선택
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
    hasResultAnalysis: {
      student: true,
      adult: true
    },
    hasRecordsDb: {
      student: true,
      adult: true
    },
    // 저장소에 있는 대진표 정적 자료 파일. ver 는 이 파일 내용이 바뀔 때만 올린다 (앱 버전 CACHE_TAG 와 따로 —
    // 앱만 고쳐 배포할 때 큰 자료 파일을 다시 받지 않게). races-data.js 와 사이드바의 미리 받기가 같은 주소를 쓴다.
    racesData: {
      file: "./races-data-busan.js",
      ver: "20261207v1",
      studentExport: "BUSAN_STUDENT_RACES_DATA",
      adultExport: "BUSAN_ADULT_RACES_DATA"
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
    hasResultAnalysis: {
      student: true,
      adult: true
    },
    hasRecordsDb: {
      student: true,
      adult: true
    },
    // 저장소에 있는 대진표 정적 자료 파일 (ver 는 파일 내용이 바뀔 때만 올린다 — busan 설정의 설명 참고)
    racesData: {
      file: "./races-data-geoje.js",
      ver: "20261207v1",
      studentExport: "STUDENT_RACES_DATA",
      adultExport: "ADULT_RACES_DATA"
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
  return COMPETITIONS.find(c => c.id === compId)
    || COMPETITIONS.find(c => c.id === DEFAULT_COMPETITION_ID)
    || COMPETITIONS[0];
}

/**
 * 대회의 대진표 정적 자료 파일 주소 (정적 자료가 없는 대회는 null).
 * races-data.js(모듈 가져오기)와 사이드바(미리 받기)가 이 주소를 함께 써야 같은 파일을 한 번만 받는다.
 */
export function getRacesDataUrl(comp) {
  const rd = comp && comp.racesData;
  return rd && rd.file && rd.ver ? `${rd.file}?v=${rd.ver}` : null;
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
