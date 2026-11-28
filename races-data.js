// ==========================================================================
// Swimmers - Multi-Competition Races Data Router
// 대회 ID(compId) 및 부문(division)에 따른 대진표 데이터 반환
// ==========================================================================

import { ADULT_RACES_DATA as GEOJE_ADULT_RACES_DATA, STUDENT_RACES_DATA as GEOJE_STUDENT_RACES_DATA } from "./races-data-geoje.js?v=20261129v11";
import { BUSAN_ADULT_RACES_DATA, BUSAN_STUDENT_RACES_DATA } from "./races-data-busan.js?v=20261129v11";

export const ADULT_RACES_DATA = GEOJE_ADULT_RACES_DATA;
export const STUDENT_RACES_DATA = GEOJE_STUDENT_RACES_DATA;

export const RACES_BY_COMPETITION = {
  "busan-2026": {
    student: BUSAN_STUDENT_RACES_DATA,
    adult: BUSAN_ADULT_RACES_DATA
  },
  "geoje-2026": {
    student: GEOJE_STUDENT_RACES_DATA,
    adult: GEOJE_ADULT_RACES_DATA
  }
};

export function getRacesData(compId = "busan-2026", division = "adult") {
  const compData = RACES_BY_COMPETITION[compId] || RACES_BY_COMPETITION["busan-2026"];
  return division === "student" ? compData.student : compData.adult;
}
