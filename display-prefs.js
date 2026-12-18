// ==========================================================================
// Swimmers - 화면 표시 기본 설정 (이 기기에만 저장)
// - compactEventName: 대진표 경기명 줄여보기 (기본 켜짐)  예) "29세이하 자유형 50m 결승" → "29 자유"
// - showRaceDuration: 완료한 경기의 소요시간 "(1:40)" 보기 (기본 꺼짐)
// - showTotalRaceCount: 진행률에 전체 경기수 "35/129" 보기 (기본 꺼짐 → %와 진행 막대만)
// - hideFunctionIcons: 대진표 위 공식 대진표 링크·그림으로 저장·새로고침 아이콘 숨기기 (기본 켜짐)
// - compactTeamName: 경기명 줄여보기의 하위 설정. 팀명이 5자를 넘으면 "동의과학대..." (기본 켜짐)
// 설정 > 기본 설정(share.html?tab=general)에서 바꾸고, 대진표는 storage 이벤트로 바로 다시 그린다.
// ==========================================================================

export const DISPLAY_PREFS_KEY = "swimmers_display_prefs_v1";

export const DISPLAY_PREF_DEFAULTS = Object.freeze({
  compactEventName: true,
  showRaceDuration: false,
  showTotalRaceCount: false,
  hideFunctionIcons: true,
  compactTeamName: true
});

export function getDisplayPrefs() {
  try {
    const raw = localStorage.getItem(DISPLAY_PREFS_KEY);
    const saved = raw ? JSON.parse(raw) : {};
    return { ...DISPLAY_PREF_DEFAULTS, ...(saved && typeof saved === "object" ? saved : {}) };
  } catch (e) {
    return { ...DISPLAY_PREF_DEFAULTS };
  }
}

export function setDisplayPref(key, value) {
  const next = { ...getDisplayPrefs(), [key]: value };
  const raw = JSON.stringify(next);
  try {
    localStorage.setItem(DISPLAY_PREFS_KEY, raw);
  } catch (e) {}
  // 같은 창의 다른 iframe(대진표)에도 알린다. storage 이벤트는 다른 문서에만 가므로 상위 창으로 직접 보낸다.
  try {
    if (window.top && window.top !== window) {
      window.top.dispatchEvent(new StorageEvent("storage", { key: DISPLAY_PREFS_KEY, newValue: raw }));
    }
  } catch (e) {}
  return next;
}

const STROKE_SHORT = [
  [/핀자유형/, "핀자유"],
  [/핀접영/, "핀접영"],
  [/울트라핀/, "울트라"],
  [/개인혼영/, "개인혼영"],
  [/혼계영/, "혼계영"],
  [/계영/, "계영"],
  [/자유형/, "자유"],
  [/배영/, "배영"],
  [/평영/, "평영"],
  [/접영/, "접영"]
];

/**
 * 경기명을 줄인다. 성별은 따로 표시하므로 빼고, 거리(m)와 '결승'도 뺀다.
 * 성인부는 성인부 탭에서만 보이므로 '성인'도 뺀다. 학생부 구분(유아·초3,4·중등 등)은 남긴다.
 *   "남자 29세이하 자유형 50m 결승"      → "29 자유"
 *   "여자 40~49세이하 평영 50m 결승"     → "40 평영"
 *   "남자 50~59세이하, 60세이상 배영 50m" → "50·60 배영"
 *   "남자 초등3,4부 자유형 50m 결승"      → "초3,4 자유"
 *   "남자 초등부 계영 200m 결승"          → "초등 계영"
 *   "남,여자 성인부 계영 200m 결승"       → "계영"   (성별은 "혼")
 *   "학생부 남자 1그룹 접영 50m 결승 (…)" → "1그룹 접영"
 * 알아볼 수 없는 제목은 null 을 돌려준다(부르는 쪽에서 원래 표기를 쓴다).
 */
export function shortenEventTitle(title) {
  const t = String(title || "").replace(/\s+/g, " ").trim();
  const strokeEntry = STROKE_SHORT.find(([re]) => re.test(t));
  if (!strokeEntry) return null;

  const parts = [];
  const ages = [...t.matchAll(/(\d+)(?:\s*~\s*\d+)?\s*세\s*(?:이하|이상)/g)].map(m => m[1]);
  if (ages.length) {
    parts.push(ages.join("·"));
  } else {
    let m;
    if ((m = t.match(/초등\s*(\d(?:\s*[,·]\s*\d)*)\s*부/))) parts.push(`초${m[1].replace(/\s+/g, "")}`);
    else if (/초등부?/.test(t)) parts.push("초등");
    else if (/유아/.test(t)) parts.push("유아");
    else if (/중등/.test(t)) parts.push("중등");
    else if (/고등/.test(t)) parts.push("고등");
    else if ((m = t.match(/(\d(?:\s*[·,]\s*\d)*)\s*그룹/))) parts.push(`${m[1].replace(/\s+/g, "")}그룹`);
    else if ((m = t.match(/\b([1-9])G\b/))) parts.push(`${m[1]}G`);   // 경남연맹: "남자 일반부 5G 핀자유형 100m 결승" → "5G 핀자유"
  }
  parts.push(strokeEntry[1]);
  return parts.join(" ");
}

/** 줄여보기일 때 성별: 남자 → 남, 여자 → 여, 남,여자·혼성 → 혼 */
export function shortenGender(gender) {
  const g = String(gender || "").trim();
  if (/^남\s*[,·]?\s*여자?$|^남녀$|^혼성$/.test(g)) return "혼";
  if (g === "남자") return "남";
  if (g === "여자") return "여";
  return g;
}

/** 성별이 앞에 붙은 전체 경기명을 줄인다. "남자 29세이하 자유형 50m 결승" → "남 29 자유", "남,여자 성인부 계영 200m 결승" → "혼 계영" */
export function shortenFullTitle(title) {
  const t = String(title || "").replace(/\s+/g, " ").trim();
  const short = shortenEventTitle(t);
  if (!short) return null;
  const g = (t.match(/(남\s*,\s*여자|남녀|혼성|남자|여자)/) || [])[1];
  return g ? `${shortenGender(g)} ${short}` : short;
}

/**
 * 같은 경기명이 여러 조로 나뉘면 줄인 이름 뒤에 조 번호를 붙인다. "남 29 자유" + 203-2 → "남 29 자유-2"
 * sameTitleCount: 같은 경기명(원래 제목)을 쓰는 경기(조) 수
 */
export function withHeatSuffix(shortTitle, matchNo, sameTitleCount) {
  if (!shortTitle || !(sameTitleCount > 1)) return shortTitle;
  const minor = String(matchNo || "").split("-")[1];
  return minor ? `${shortTitle}-${minor}` : shortTitle;
}

export const TEAM_NAME_MAX = 5;

/** 팀명 줄여보기(경기명 줄여보기의 하위 설정)가 켜져 있으면 5자를 넘는 팀명을 "앞 5자..." 로 줄인다. */
export function displayTeamName(team) {
  const t = String(team || "").trim();
  const p = getDisplayPrefs();
  if (!p.compactEventName || !p.compactTeamName) return t;
  const chars = [...t];
  return chars.length > TEAM_NAME_MAX ? `${chars.slice(0, TEAM_NAME_MAX).join("").trimEnd()}...` : t;
}
