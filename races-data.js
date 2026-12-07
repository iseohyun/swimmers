// ==========================================================================
// Swimmers - Multi-Competition Lazy Races Data Router
// 현재 선택된 대회의 대진표만 불러와 메모리·네트워크 절약
//  - 대회 설정에 bracketDb 가 있으면 Firestore 대진표(bracket-store.js)에서, 같은 판이 기기에 있으면 기기에서
//  - 그 밖의 대회(busan·geoje)는 저장소의 정적 자료 파일에서
// ==========================================================================

import { getActiveCompetitionIdFromUrlOrStorage, getCompetitionById } from "./competitions.js?v=20261208v1";
import { loadBracket } from "./bracket-store.js?v=20261208v1";

const CACHE_VER = "20261207v1";

export const RACES_BY_COMPETITION = {};
// 대진표 DB 에서 받은 부별 정보 (판·확정 여부·시작 시각·예정 휴식)
export const BRACKET_META_BY_COMPETITION = {};

const STATIC_DATA_COMPS = new Set(["geoje-2026", "busan-2026"]);

async function loadFromBracketDb(comp) {
  const cfg = comp.bracketDb || {};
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

export async function ensureCompetitionRacesLoaded(compId = "busan-2026") {
  const id = compId || "busan-2026";
  if (RACES_BY_COMPETITION[id]) {
    return RACES_BY_COMPETITION[id];
  }
  const comp = getCompetitionById(id);
  if (comp && comp.id === id && comp.bracketDb) {
    RACES_BY_COMPETITION[id] = await loadFromBracketDb(comp);
  } else if (!STATIC_DATA_COMPS.has(id)) {
    RACES_BY_COMPETITION[id] = { student: [], adult: [] };
  } else if (id === "geoje-2026") {
    const mod = await import(`./races-data-geoje.js?v=${CACHE_VER}`);
    RACES_BY_COMPETITION["geoje-2026"] = {
      student: mod.STUDENT_RACES_DATA || [],
      adult: mod.ADULT_RACES_DATA || []
    };
  } else {
    const mod = await import(`./races-data-busan.js?v=${CACHE_VER}`);
    RACES_BY_COMPETITION["busan-2026"] = {
      student: mod.BUSAN_STUDENT_RACES_DATA || [],
      adult: mod.BUSAN_ADULT_RACES_DATA || []
    };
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
