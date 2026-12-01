// ==========================================================================
// Swimmers - Multi-Competition Lazy Races Data Router
// 현재 선택된 대회의 DB 파일만 서버에서 다운로드하여 메모리·네트워크 절약
// ==========================================================================

import { getActiveCompetitionIdFromUrlOrStorage } from "./competitions.js?v=20261201v5";

const CACHE_VER = "20261129v22";

export const RACES_BY_COMPETITION = {};

// 대진표 자료 파일이 있는 대회. 여기에 없는 대회(예: 대진표 발표 전인 gyeongnam-2026)는 빈 목록이다.
const RACE_DATA_COMPS = new Set(["geoje-2026", "busan-2026"]);

export async function ensureCompetitionRacesLoaded(compId = "busan-2026") {
  const id = compId || "busan-2026";
  if (RACES_BY_COMPETITION[id]) {
    return RACES_BY_COMPETITION[id];
  }
  if (!RACE_DATA_COMPS.has(id)) {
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

// 현재 활성 대회 1개만 초기 로드 (다른 대회 DB는 대회 전환 시에만 다운로드)
const INITIAL_COMP_ID = getActiveCompetitionIdFromUrlOrStorage();
const initialCompData = await ensureCompetitionRacesLoaded(INITIAL_COMP_ID);

export const ADULT_RACES_DATA = initialCompData.adult;
export const STUDENT_RACES_DATA = initialCompData.student;

export function getRacesData(compId = INITIAL_COMP_ID, division = "adult") {
  const compData = RACES_BY_COMPETITION[compId] || initialCompData;
  return division === "student" ? compData.student : compData.adult;
}
