// ==========================================================================
// Swimmers - Multi-Competition Lazy Races Data Router
// 현재 선택된 대회의 대진표만 불러와 메모리·네트워크 절약
//  - 대회 설정에 bracketDb 가 있으면 Firestore 대진표(bracket-store.js)에서, 같은 판이 기기에 있으면 기기에서
//  - 대회 설정에 racesData 가 있으면(busan·geoje) 저장소의 정적 자료 파일에서
//  - 어느 대회가 어디서 받는지, 자료 파일의 주소·판은 competitions.js 가 정한다
// ==========================================================================

import { DEFAULT_COMPETITION_ID, getActiveCompetitionIdFromUrlOrStorage, getCompetitionById, getRacesDataUrl } from "./competitions.js?v=20261220v20";
import { loadBracket } from "./bracket-store.js?v=20261218v3";

export const RACES_BY_COMPETITION = {};
// 대진표 DB 에서 받은 부별 정보 (판·확정 여부·시작 시각·예정 휴식)
export const BRACKET_META_BY_COMPETITION = {};

async function loadFromBracketDb(comp) {
  const cfg = comp.bracketDb || {};
  // 한 줄 순서 대회: 대회 전체 문서 1개(<대회>_all)를 두 부가 함께 쓴다 (같은 배열 · 같은 정보)
  if (comp.singleSequence) {
    const all = await loadBracket({
      compId: comp.id,
      division: "all",
      collection: cfg.collection || "competition_brackets",
      expectedRev: cfg.revs ? cfg.revs.all : null
    });
    BRACKET_META_BY_COMPETITION[comp.id] = { student: all.meta, adult: all.meta, all: all.meta, from: { all: all.from } };
    return { student: all.races, adult: all.races };
  }
  const [student, adult] = await Promise.all(["student", "adult"].map(division =>
    loadBracket({
      compId: comp.id,
      division,
      collection: cfg.collection || "competition_brackets",
      expectedRev: cfg.revs ? cfg.revs[division] : null
    })
  ));
  BRACKET_META_BY_COMPETITION[comp.id] = { student: student.meta, adult: adult.meta, from: { student: student.from, adult: adult.from } };
  return { student: student.races, adult: adult.races };
}

export async function ensureCompetitionRacesLoaded(compId = DEFAULT_COMPETITION_ID) {
  const id = compId || DEFAULT_COMPETITION_ID;
  if (RACES_BY_COMPETITION[id]) {
    return RACES_BY_COMPETITION[id];
  }
  const found = getCompetitionById(id);                 // 모르는 id 면 기본 대회를 돌려주므로 id 가 같은지 확인한다
  const comp = found && found.id === id ? found : null;
  const staticUrl = comp ? getRacesDataUrl(comp) : null;
  if (comp && comp.bracketDb) {
    RACES_BY_COMPETITION[id] = await loadFromBracketDb(comp);
  } else if (staticUrl) {
    const mod = await import(staticUrl);
    RACES_BY_COMPETITION[id] = {
      student: mod[comp.racesData.studentExport] || [],
      adult: mod[comp.racesData.adultExport] || []
    };
  } else {
    RACES_BY_COMPETITION[id] = { student: [], adult: [] };
  }
  return RACES_BY_COMPETITION[id];
}

// 현재 활성 대회 1개만 초기 로드 (다른 대회 대진표는 대회 전환 시에만)
const INITIAL_COMP_ID = getActiveCompetitionIdFromUrlOrStorage();
const initialCompData = await ensureCompetitionRacesLoaded(INITIAL_COMP_ID);

export const ADULT_RACES_DATA = initialCompData.adult;
export const STUDENT_RACES_DATA = initialCompData.student;

export function getRacesData(compId = INITIAL_COMP_ID, division = "adult") {
  const compData = RACES_BY_COMPETITION[compId] || initialCompData;
  return division === "student" ? compData.student : compData.adult;
}

/** 대진표 DB 의 부별 정보 (없으면 null) */
export function getBracketMeta(compId = INITIAL_COMP_ID, division = "adult") {
  const m = BRACKET_META_BY_COMPETITION[compId];
  return m ? m[division] || null : null;
}
