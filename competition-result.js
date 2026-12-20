// ==========================================================================
// Swimmers - 대회결과 화면(competition-result.html) 컨트롤러 · 모든 대회 공용
// 구조: [학생부 / 성인부 / 전체(진행요약을 합친 대회)] > [접수분석 / 진행요약 / 결과분석 / 기록지DB]
//  - 접수분석(TAB 1)은 모든 대회가 같은 화면을 쓴다
//  - 진행요약·결과분석·기록지DB 는 거제 2026 전용 화면(TAB 2~4)과 그 밖의 대회용 공용 화면
//    ('거제 외 대회 …' 구획: 기록 DB ocr_results_*, 실시간 진행 문서 live_status_*)이 따로 있고 renderAll() 이 고른다
// ==========================================================================

import { getRacesData, getBracketMeta } from "./races-data.js?v=20261220v52";
import { getDisplayPrefs, shortenFullTitle, withHeatSuffix, displayTeamName, DISPLAY_PREFS_KEY } from "./display-prefs.js?v=20261218v3";
import { getCompetitionById, getActiveCompetitionIdFromUrlOrStorage } from "./competitions.js?v=20261220v52";
import { getUserTeamConfig, getMySwimmerName, isIndividualTeam } from "./user-team-store.js?v=20261208v2";
import { getRaceAlertPrefs } from "./race-alerts.js?v=20261220v52";
import { openRecordsOcrModal, openRecordsExcelImportModal } from "./records-ocr.js?v=20261208v2";

const ACTIVE_COMP_ID = getActiveCompetitionIdFromUrlOrStorage();
const ACTIVE_COMP = getCompetitionById(ACTIVE_COMP_ID);
// 한 줄 순서 대회(singleSequence)는 두 부가 같은 전체 목록을 받으므로 여기서 부별로 나눈다.
// 이때 race_index 는 대회 전체 순번이라 '목록[순번 - 1]'로 찾지 말고 raceByIndex() 로 찾는다.
const ADULT_RACES_DATA = ACTIVE_COMP.singleSequence
  ? getRacesData(ACTIVE_COMP_ID, "adult").filter(r => r.division === "성인부")
  : getRacesData(ACTIVE_COMP_ID, "adult");
const STUDENT_RACES_DATA = ACTIVE_COMP.singleSequence
  ? getRacesData(ACTIVE_COMP_ID, "student").filter(r => r.division === "학생부")
  : getRacesData(ACTIVE_COMP_ID, "student");
const RACE_BY_INDEX = { adult: new Map(ADULT_RACES_DATA.map(r => [r.race_index, r])), student: new Map(STUDENT_RACES_DATA.map(r => [r.race_index, r])) };
function raceByIndex(div, idx) {
  return RACE_BY_INDEX[div === "adult" ? "adult" : "student"].get(Number(idx)) || null;
}
import {
  STUDENT_SHEET_META,
  ADULT_SHEET_META,
  OUR_TEAM_STUDENT_HIGHLIGHTS,
  OUR_TEAM_ADULT_HIGHLIGHTS,
  VERIFIED_SHEET_RESULTS,
  ADULT_VERIFIED_SHEET_RESULTS,
  DEFAULT_ADULT_OFFICIAL_INPUTS
} from "./student-result-data.js?v=20261129v22";

const ADULT_GROUPS = (ACTIVE_COMP.groups && ACTIVE_COMP.groups.adult) || ["1그룹", "2그룹", "3그룹", "4그룹", "5그룹", "6그룹"];
const STUDENT_GROUPS = (ACTIVE_COMP.groups && ACTIVE_COMP.groups.student) || ["1그룹", "2그룹", "3그룹", "4그룹", "5그룹", "6그룹", "7그룹"];

const ADULT_STROKES = (ACTIVE_COMP.strokes && ACTIVE_COMP.strokes.adult) || [];

const STUDENT_STROKES = (ACTIVE_COMP.strokes && ACTIVE_COMP.strokes.student) || [];

// '개인'은 팀이 아니다 — 개인 출전 선수끼리 우리 팀으로 묶지 않는다
const OUR_TEAMS = new Set((ACTIVE_COMP.ourTeams || ["거제몽꾸", "거제야르"]).filter(t => !["", "개인", "개인출전"].includes(String(t).trim())));

// State (기본: 성인부 > 기록지DB)
let currentDivision = "adult";   // 'student' | 'adult'
let currentSubTab = "records";   // 'entry' | 'progress' | 'result' | 'records'
let progressScope = "all";       // 진행요약을 합친 대회(combinedProgress)의 범위: 'all' | 'adult' | 'student'
let summaryViewMode = "chart";   // 'chart' (기본) | 'table'
let selectedTeamFilter = "all";  // 'all' | 'other_all' | 특정 팀명
let selectedGenderFilter = "all";
let selectedGroupFilter = "all";
let selectedStrokeFilter = "all";
let searchQuery = "";

const parsedCache = {
  adult: null,
  student: null
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getRouteHash(div, tab) {
  if (tab === "progress" && isCombinedProgress()) return `#/${ACTIVE_COMP_ID}/progress-summary`;
  return `#/${ACTIVE_COMP_ID}/${div}-${tab}`;
}

function syncRouteWithParentAndUrl() {
  const targetHash = getRouteHash(currentDivision, currentSubTab);
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("div", isCombinedProgress() ? progressScope : currentDivision);
    url.searchParams.set("tab", currentSubTab);
    history.replaceState(null, "", `${url.pathname}${url.search}`);
  } catch (e) {}

  if (window.parent && window.parent !== window) {
    try {
      window.parent.postMessage({
        type: "GMDC_COMP_RESULT_TAB_CHANGED",
        div: currentDivision,
        tab: currentSubTab,
        hash: targetHash
      }, window.location.origin);
    } catch (e) {}
  }
}

/**
 * 대진표 레이스 배열로부터 선수별 출전 정보 및 팀별 전력 데이터를 추출
 */
function parseDivisionData(races, divisionKey) {
  const groups = divisionKey === "adult" ? ADULT_GROUPS : STUDENT_GROUPS;
  const strokes = divisionKey === "adult" ? ADULT_STROKES : STUDENT_STROKES;

  const swimmerMap = new Map();
  const teamStatsMap = new Map();

  function ensureTeam(teamName) {
    if (!teamStatsMap.has(teamName)) {
      const groupCounts = {};
      groups.forEach(g => { groupCounts[g] = 0; });
      const strokeCounts = {};
      strokes.forEach(s => { strokeCounts[s.key] = 0; });

      teamStatsMap.set(teamName, {
        team: teamName,
        isOurTeam: OUR_TEAMS.has(teamName),
        swimmerKeys: new Set(),
        maleSwimmerKeys: new Set(),
        femaleSwimmerKeys: new Set(),
        indivEntries: 0,
        relayEntries: 0,
        relayEvents: [],
        expectedPoints: 0,
        groupSwimmerKeys: new Map(groups.map(g => [g, new Set()])),
        groupCounts,
        strokeCounts
      });
    }
    return teamStatsMap.get(teamName);
  }

  for (const race of races) {
    const headerMeta = new Map();
    for (const h of (race.original_headers || [])) {
      const m = h.match(/^(\d+(?:-\d+)?)\.\s*(.+)$/);
      if (m) {
        const no = m[1];
        const title = m[2];
        const grpMatch = title.match(/([1-7]그룹)/);
        const genMatch = title.match(/(남자|여자)/);
        headerMeta.set(no, {
          group: grpMatch ? grpMatch[1] : race.group,
          gender: genMatch ? (genMatch[1] === "남자" ? "남" : "여") : (race.gender === "남자" ? "남" : "여")
        });
      }
    }

    for (const lane of (race.lanes || [])) {
      const teamName = (lane.team || "개인").trim() || "개인";
      const tStat = ensureTeam(teamName);

      if (race.is_relay) {
        tStat.relayEntries++;
        const relayLabel = `${race.gender} ${race.stroke} ${race.distance}`.replace(/\s+/g, " ").trim();
        if (!tStat.relayEvents.includes(relayLabel)) {
          tStat.relayEvents.push(relayLabel);
        }
        continue;
      }

      const swimmerName = (lane.name || "").trim();
      if (!swimmerName) continue;

      const meta = headerMeta.get(String(lane.original_match_no)) || {
        group: race.group,
        gender: race.gender === "남자" ? "남" : "여"
      };

      const group = groups.includes(meta.group) ? meta.group : groups[0];
      const gender = meta.gender === "여" ? "여" : "남";
      const strokeKey = race.stroke;

      const swKey = `${teamName}|${swimmerName}|${gender}|${group}`;
      if (!swimmerMap.has(swKey)) {
        swimmerMap.set(swKey, {
          key: swKey,
          team: teamName,
          isOurTeam: OUR_TEAMS.has(teamName),
          name: swimmerName,
          gender,
          group,
          events: []
        });
      }

      const sw = swimmerMap.get(swKey);
      sw.events.push({
        stroke: strokeKey,
        distance: race.distance || "50m",
        matchNo: String(lane.original_match_no || race.primary_match_no),
        primaryMatchNo: String(race.primary_match_no),
        lane: lane.lane,
        record: lane.record || null,
        rank: lane.rank || null
      });

      tStat.swimmerKeys.add(swKey);
      if (gender === "남") tStat.maleSwimmerKeys.add(swKey);
      else tStat.femaleSwimmerKeys.add(swKey);

      tStat.groupSwimmerKeys.get(group)?.add(swKey);
      tStat.indivEntries++;
      if (tStat.strokeCounts[strokeKey] !== undefined) {
        tStat.strokeCounts[strokeKey]++;
      }
    }
  }

  // 종목별(성별·그룹·영법) 참가자 수 집계 및 기대 점수 계산
  // 채점 기준: 1~6위 = [7, 5, 4, 3, 2, 1]점
  // 참가자 N명일 때 기대 점수 = sum(상위 min(N,6)개 점수) / N
  const INDIV_POINT_POOL = [7, 5, 4, 3, 2, 1];
  const eventParticipantCounts = new Map();
  for (const sw of swimmerMap.values()) {
    for (const ev of sw.events) {
      const evKey = `${sw.gender}|${sw.group}|${ev.stroke}`;
      eventParticipantCounts.set(evKey, (eventParticipantCounts.get(evKey) || 0) + 1);
    }
  }

  for (const sw of swimmerMap.values()) {
    const tStat = teamStatsMap.get(sw.team);
    for (const ev of sw.events) {
      const evKey = `${sw.gender}|${sw.group}|${ev.stroke}`;
      const n = eventParticipantCounts.get(evKey) || 1;
      let poolSum = 0;
      for (let i = 0; i < Math.min(n, INDIV_POINT_POOL.length); i++) {
        poolSum += INDIV_POINT_POOL[i];
      }
      const expPt = poolSum / n;
      ev.expectedPoint = expPt;
      if (tStat) {
        tStat.expectedPoints += expPt;
      }
    }
  }

  for (const tStat of teamStatsMap.values()) {
    groups.forEach(g => {
      tStat.groupCounts[g] = tStat.groupSwimmerKeys.get(g)?.size || 0;
    });
  }

  const swimmers = [...swimmerMap.values()].sort((a, b) => {
    const teamExpDiff = (teamStatsMap.get(b.team)?.expectedPoints || 0) - (teamStatsMap.get(a.team)?.expectedPoints || 0);
    if (Math.abs(teamExpDiff) > 1e-6) return teamExpDiff;
    const teamCountDiff = (teamStatsMap.get(b.team)?.swimmerKeys.size || 0) - (teamStatsMap.get(a.team)?.swimmerKeys.size || 0);
    if (teamCountDiff !== 0) return teamCountDiff;
    if (a.team !== b.team) return a.team.localeCompare(b.team, "ko");
    const gDiff = groups.indexOf(a.group) - groups.indexOf(b.group);
    if (gDiff !== 0) return gDiff;
    if (a.gender !== b.gender) return a.gender === "남" ? -1 : 1;
    return a.name.localeCompare(b.name, "ko");
  });

  const teams = [...teamStatsMap.values()].sort((a, b) => {
    if (Math.abs(b.expectedPoints - a.expectedPoints) > 1e-6) {
      return b.expectedPoints - a.expectedPoints;
    }
    if (b.swimmerKeys.size !== a.swimmerKeys.size) {
      return b.swimmerKeys.size - a.swimmerKeys.size;
    }
    if (b.indivEntries !== a.indivEntries) {
      return b.indivEntries - a.indivEntries;
    }
    return a.team.localeCompare(b.team, "ko");
  });

  return {
    divisionKey,
    groups,
    strokes,
    swimmers,
    teams,
    totalSwimmers: swimmers.length,
    totalIndivEntries: swimmers.reduce((sum, s) => sum + s.events.length, 0),
    totalRelayEntries: teams.reduce((sum, t) => sum + t.relayEntries, 0)
  };
}

function getDivisionData(divisionKey) {
  if (!parsedCache[divisionKey]) {
    const raw = divisionKey === "adult" ? ADULT_RACES_DATA : STUDENT_RACES_DATA;
    parsedCache[divisionKey] = parseDivisionData(raw, divisionKey);
  }
  return parsedCache[divisionKey];
}

function getTeamFilteredSwimmers(data) {
  if (selectedTeamFilter === "all") return data.swimmers;
  if (selectedTeamFilter === "other_all") return data.swimmers.filter(s => !s.isOurTeam);
  return data.swimmers.filter(s => s.team === selectedTeamFilter);
}

// ==========================================================================
//  상단 부문(학생부 / 성인부) & 하위 탭(접수 분석 / 진행 요약 / 결과 분석) 헤더
// ==========================================================================
function renderTopNavigationHeader() {
  const divLabel = currentDivision === "student" ? "학생부" : "성인부";
  const subLabelMap = {
    entry: "접수 분석",
    progress: "진행 요약",
    result: "결과 분석",
    records: "기록지DB"
  };
  // 예상 대진표(공식 발표 전)로 만든 진행요약은 (예상)을 붙인다
  const subLabel = (subLabelMap[currentSubTab] || "접수 분석") + (currentSubTab === "progress" && ACTIVE_COMP.schedulePreview ? " (예상)" : "");

  const mainHeading = document.getElementById("pageMainHeading");
  const breadcrumb = document.getElementById("pageBreadcrumbBadge");
  const combined = isCombinedProgress();   // 진행요약을 합친 대회: 대회요강 > 진행요약 (통합분석)
  if (mainHeading) {
    mainHeading.textContent = combined ? `통합분석 — ${subLabel}` : `${divLabel} — ${subLabel}`;
  }
  if (breadcrumb) {
    breadcrumb.textContent = combined
      ? `대회요강 > 진행요약 > ${progressScopeLabel(progressScope) || "전체"}`
      : `대회결과 > ${currentDivision ==="student" ? "학생부" : "성인부"} > ${subLabel}`;
  }

  // 기록지DB 탭에서는 전용 상단 Sticky 헤더가 페이지 최상단에 표시되므로 상단 공통 헤더를 숨김
  document.body.classList.toggle("is-records-db-mode", currentSubTab === "records");
  const commonHeader = document.querySelector(".comp-analysis-header");
  if (commonHeader) {
    commonHeader.style.display = currentSubTab === "records" ? "none" : "block";
  }

  // 팀별 전력 필터 칩 박스는 '접수 분석' 페이지에서만 노출
  const entryFilterBox = document.getElementById("entryTeamFilterBox");
  if (entryFilterBox) {
    entryFilterBox.style.display = currentSubTab === "entry" ? "block" : "none";
  }

  const viewEntry = document.getElementById("viewContainerEntry");
  const viewProgress = document.getElementById("viewContainerProgress");
  const viewResult = document.getElementById("viewContainerResult");
  const viewRecords = document.getElementById("viewContainerRecords");

  if (viewEntry) viewEntry.style.display = currentSubTab === "entry" ? "block" : "none";
  if (viewProgress) viewProgress.style.display = currentSubTab === "progress" ? "block" : "none";
  if (viewResult) viewResult.style.display = currentSubTab === "result" ? "block" : "none";
  if (viewRecords) viewRecords.style.display = currentSubTab === "records" ? "block" : "none";
}

// ==========================================================================
//  TAB 1: 접수 분석 (학생부 > 접수 분석 / 성인부 > 접수 분석)
// ==========================================================================
function renderEntryTeamChipsAndToolbar() {
  const data = getDivisionData(currentDivision);

  const chipsContainer = document.getElementById("teamFilterChips");
  if (chipsContainer) {
    const otherSwimmerCount = data.swimmers.filter(s => !s.isOurTeam).length;
    const allChipHtml = `
      <button type="button" class="team-power-chip ${selectedTeamFilter === "all" ? "active" : ""}" data-team-filter="all">
        <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg> 전체 대회 출전선수</span>
        <span class="chip-count">${data.totalSwimmers}명</span>
      </button>
      <button type="button" class="team-power-chip chip-other-all ${selectedTeamFilter === "other_all" ? "active" : ""}" data-team-filter="other_all">
        <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg> 타팀 전체 (우리팀 제외)</span>
        <span class="chip-count">${otherSwimmerCount}명</span>
      </button>
    `;

    const teamChipsHtml = data.teams.map(t => {
      const isSelected = selectedTeamFilter === t.team ? "active" : "";
      const ourCls = t.team === "거제몽꾸" ? "is-mongkku" : t.team === "거제야르" ? "is-yareu" : "";
      return `
        <button type="button" class="team-power-chip ${ourCls} ${isSelected}" data-team-filter="${escapeHtml(t.team)}">
          <span>${t.isOurTeam ? "<svg class='ui-svg-icon' width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><path d='M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1'/><path d='M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1'/><path d='M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1'/></svg> " : ""}${escapeHtml(t.team)}</span>
          <span class="chip-count">${t.swimmerKeys.size}명</span>
        </button>
      `;
    }).join("");

    chipsContainer.innerHTML = allChipHtml + teamChipsHtml;
  }

  const teamSelect = document.getElementById("compTeamSelect");
  if (teamSelect) {
    teamSelect.innerHTML = `
      <option value="all">전체 대회 출전선수 (${data.totalSwimmers}명)</option>
      <option value="other_all">타팀 전체 (${data.swimmers.filter(s => !s.isOurTeam).length}명)</option>
      ${data.teams.map(t => `<option value="${escapeHtml(t.team)}">${escapeHtml(t.team)} (${t.swimmerKeys.size}명 / ${t.indivEntries}출전)</option>`).join("")}
    `;
    teamSelect.value = selectedTeamFilter;
  }

  const groupSelect = document.getElementById("compGroupSelect");
  if (groupSelect) {
    if (selectedGroupFilter !== "all" && !data.groups.includes(selectedGroupFilter)) {
      selectedGroupFilter = "all";
    }
    groupSelect.innerHTML = `
      <option value="all">모든 연령대(그룹)</option>
      ${data.groups.map(g => `<option value="${g}">${g}</option>`).join("")}
    `;
    groupSelect.value = selectedGroupFilter;
  }

  const strokeSelect = document.getElementById("compStrokeSelect");
  if (strokeSelect) {
    if (selectedStrokeFilter !== "all" && !data.strokes.some(s => s.key === selectedStrokeFilter)) {
      selectedStrokeFilter = "all";
    }
    strokeSelect.innerHTML = `
      <option value="all">모든 종목</option>
      ${data.strokes.map(s => `<option value="${s.key}">${s.label}</option>`).join("")}
    `;
    strokeSelect.value = selectedStrokeFilter;
  }
}

function renderSummaryChart() {
  const chartContainer = document.getElementById("summaryChartContainer");
  const chartLegend = document.getElementById("summaryChartLegend");
  const summaryTitle = document.getElementById("summarySectionTitle");
  const maleTitle = document.getElementById("maleMatrixTitle");
  const femaleTitle = document.getElementById("femaleMatrixTitle");
  if (!chartContainer) return;

  const data = getDivisionData(currentDivision);
  const targetSwimmers = getTeamFilteredSwimmers(data);
  const targetEntriesCount = targetSwimmers.reduce((sum, s) => sum + s.events.length, 0);

  const scopeLabel = selectedTeamFilter === "all"
    ? `전체 대회 출전선수 (${targetSwimmers.length}명 · ${targetEntriesCount}출전)`
    : selectedTeamFilter === "other_all"
      ? `타팀 전체 (${targetSwimmers.length}명 · ${targetEntriesCount}출전)`
      : `[${selectedTeamFilter}] 전력 분석 (${targetSwimmers.length}명 · ${targetEntriesCount}출전)`;

  const divTitle = currentDivision === "adult" ? "성인부" : "학생부";
  if (summaryTitle) {
    summaryTitle.textContent = `${divTitle} 연령대(그룹)·성별·종목 출전 요약 — ${scopeLabel}`;
  }
  if (maleTitle) {
    maleTitle.textContent = `남성 출전 요약 (${selectedTeamFilter ==="all" ? "전체" : selectedTeamFilter === "other_all" ? "타팀 전체" : selectedTeamFilter})`;
  }
  if (femaleTitle) {
    femaleTitle.textContent = `여성 출전 요약 (${selectedTeamFilter ==="all" ? "전체" : selectedTeamFilter === "other_all" ? "타팀 전체" : selectedTeamFilter})`;
  }

  if (chartLegend) {
    chartLegend.innerHTML = `
      ${data.strokes.map(s => `<span class="chart-legend-item"><span class="chart-legend-swatch ${s.swatchCls}"></span>${escapeHtml(s.key)}</span>`).join("")}
      <span class="chart-legend-sep">|</span>
      <span class="chart-legend-note">하단: 남성 · 상단: 여성 (굵은 선 경계)</span>
    `;
    chartLegend.style.display = summaryViewMode === "chart" ? "flex" : "none";
  }

  let maxBarTotal = 0;

  const groupBarsData = data.groups.map(groupName => {
    const groupSwimmers = targetSwimmers.filter(s => s.group === groupName);

    const buildGenderSegments = (gender, genderLabel) => {
      const segs = [];
      data.strokes.forEach(stroke => {
        const matched = groupSwimmers.filter(
          s => s.gender === gender && s.events.some(ev => ev.stroke === stroke.key)
        );
        if (matched.length > 0) {
          segs.push({
            gender,
            genderLabel,
            stroke,
            count: matched.length,
            names: matched.map(s => selectedTeamFilter === s.team ? s.name : `[${s.team}] ${s.name}`)
          });
        }
      });
      return segs;
    };

    const maleSegments = buildGenderSegments("남", "남성");
    const femaleSegments = buildGenderSegments("여", "여성");
    const maleTotal = maleSegments.reduce((sum, s) => sum + s.count, 0);
    const femaleTotal = femaleSegments.reduce((sum, s) => sum + s.count, 0);
    const barTotal = maleTotal + femaleTotal;
    if (barTotal > maxBarTotal) maxBarTotal = barTotal;

    return {
      groupName,
      maleSegments,
      femaleSegments,
      maleTotal,
      femaleTotal,
      barTotal,
      uniqueSwimmerCount: groupSwimmers.length
    };
  });

  let step = 2;
  let yMax = 10;
  if (maxBarTotal <= 6) {
    step = 1;
    yMax = Math.max(4, maxBarTotal + 1);
  } else if (maxBarTotal <= 14) {
    step = 2;
    yMax = Math.ceil((maxBarTotal + 1) / 2) * 2;
  } else if (maxBarTotal <= 30) {
    step = 5;
    yMax = Math.ceil((maxBarTotal + 1) / 5) * 5;
  } else if (maxBarTotal <= 80) {
    step = 10;
    yMax = Math.ceil((maxBarTotal + 2) / 10) * 10;
  } else if (maxBarTotal <= 160) {
    step = 20;
    yMax = Math.ceil((maxBarTotal + 5) / 20) * 20;
  } else {
    step = 40;
    yMax = Math.ceil((maxBarTotal + 10) / 40) * 40;
  }

  const ticks = [];
  for (let v = 0; v <= yMax; v += step) {
    ticks.push(v);
  }

  const yAxisTicksHtml = ticks.map(v => {
    const bottomPct = (v / yMax) * 100;
    return `<span class="yaxis-tick-label" style="bottom: ${bottomPct}%;">${v}</span>`;
  }).join("");

  const gridLinesHtml = ticks.map(v => {
    const bottomPct = (v / yMax) * 100;
    return `<div class="chart-grid-line ${v === 0 ? "is-zero" : ""}" style="bottom: ${bottomPct}%;"></div>`;
  }).join("");

  const groupColsHtml = groupBarsData.map(bar => {
    const heightPct = bar.barTotal > 0 ? (bar.barTotal / yMax) * 100 : 0;
    const allSegments = [...bar.maleSegments, ...bar.femaleSegments];
    const topSeg = allSegments.length > 0 ? allSegments[allSegments.length - 1] : null;

    const renderSeg = (seg) => {
      const isTop = seg === topSeg ? "is-top-segment" : "";
      return `
        <div class="bar-segment ${seg.stroke.cls} ${isTop}" style="flex: ${seg.count} 0 0;">
          <div class="seg-tooltip">
            <div class="seg-tooltip-title">${escapeHtml(bar.groupName)} · ${seg.genderLabel} · ${escapeHtml(seg.stroke.key)} (${seg.count}명)</div>
            <div class="seg-tooltip-names">${seg.names.map(n => escapeHtml(n)).join(", ")}</div>
          </div>
        </div>
      `;
    };

    const maleHtml = bar.maleSegments.map(renderSeg).join("");
    const dividerHtml = (bar.maleTotal > 0 && bar.femaleTotal > 0)
      ? `<div class="bar-gender-divider"></div>`
      : "";
    const femaleHtml = bar.femaleSegments.map(renderSeg).join("");

    return `
      <div class="chart-group-col single-bar">
        <div class="chart-bar-wrap">
          <div class="stacked-bar-stack" style="height: ${heightPct}%;">
            ${maleHtml}
            ${dividerHtml}
            ${femaleHtml}
          </div>
        </div>
      </div>
    `;
  }).join("");

  const xAxisHtml = groupBarsData.map(bar => `
    <div class="xaxis-group-item">
      <div class="xaxis-team-labels">
        <span class="xaxis-team-tag team-a" title="출전 건수 (남 ${bar.maleTotal} + 여 ${bar.femaleTotal})">${bar.barTotal}건 (${bar.uniqueSwimmerCount}명)</span>
      </div>
      <span class="xaxis-group-name">${escapeHtml(bar.groupName)}</span>
    </div>
  `).join("");

  chartContainer.innerHTML = `
    <div class="stacked-chart-layout">
      <div class="stacked-chart-yaxis">
        <span class="yaxis-unit">(건)</span>
        ${yAxisTicksHtml}
      </div>
      <div class="stacked-chart-main">
        <div class="stacked-chart-plot">
          ${gridLinesHtml}
          ${groupColsHtml}
        </div>
      </div>
    </div>
    <div class="stacked-chart-xaxis">
      ${xAxisHtml}
    </div>
  `;
}

function renderSummaryMatrices() {
  const data = getDivisionData(currentDivision);
  const targetSwimmers = getTeamFilteredSwimmers(data);

  const maleHead = document.getElementById("maleMatrixHead");
  const femaleHead = document.getElementById("femaleMatrixHead");
  const maleBody = document.getElementById("maleMatrixBody");
  const femaleBody = document.getElementById("femaleMatrixBody");
  const maleFoot = document.getElementById("maleMatrixFoot");
  const femaleFoot = document.getElementById("femaleMatrixFoot");

  const headerRowHtml = `
    <tr>
      <th class="matrix-th-group">그룹</th>
      ${data.strokes.map(s => `<th class="matrix-th-event">${escapeHtml(s.shortLabel)}</th>`).join("")}
      <th class="matrix-th-total">계</th>
    </tr>
  `;
  if (maleHead) maleHead.innerHTML = headerRowHtml;
  if (femaleHead) femaleHead.innerHTML = headerRowHtml;

  function fillGenderMatrix(gender, bodyEl, footEl) {
    if (!bodyEl || !footEl) return;
    bodyEl.innerHTML = "";

    const genderSwimmers = targetSwimmers.filter(s => s.gender === gender);
    const colTotals = {};
    data.strokes.forEach(s => { colTotals[s.key] = 0; });
    let grandTotal = 0;

    data.groups.forEach(groupName => {
      const groupMembers = genderSwimmers.filter(s => s.group === groupName);
      let rowTotal = 0;

      const tr = document.createElement("tr");
      const groupNumOnly = String(groupName || "").replace(/[^0-9]/g, "") || "-";
      tr.innerHTML = `<td class="matrix-cell-group">${escapeHtml(groupNumOnly)}</td>`;

      data.strokes.forEach(stroke => {
        const matched = groupMembers.filter(s => s.events.some(ev => ev.stroke === stroke.key));
        const count = matched.length;
        rowTotal += count;
        colTotals[stroke.key] += count;

        if (count > 0) {
          const namesText = matched.map(s => selectedTeamFilter === s.team ? s.name : `[${s.team}] ${s.name}`).join(", ");
          tr.innerHTML += `
            <td class="matrix-cell has-count" title="${escapeHtml(groupName)} · ${escapeHtml(stroke.key)} (${count}명): ${escapeHtml(namesText)}">
              <span class="matrix-num">${count}</span>
              <div class="matrix-hover-tooltip">
                <div class="tooltip-header">${escapeHtml(groupName)} · ${escapeHtml(stroke.key)} (총 ${count}명)</div>
                <div class="tooltip-list">
                  ${matched.map(s => `
                    <span class="tooltip-chip ${gender === "남" ? "male" : "female"}">${selectedTeamFilter === s.team ? "" : `[${escapeHtml(s.team)}] `}${escapeHtml(s.name)}</span>
                  `).join("")}
                </div>
              </div>
            </td>
          `;
        } else {
          tr.innerHTML += `
            <td class="matrix-cell is-empty">
              <span class="matrix-num-empty">-</span>
            </td>
          `;
        }
      });

      grandTotal += rowTotal;
      tr.innerHTML += `
        <td class="matrix-cell" style="font-weight:800; background:#f8fafc; color:var(--secondary);">
          ${rowTotal > 0 ? rowTotal : "-"}
        </td>
      `;
      bodyEl.appendChild(tr);
    });

    footEl.innerHTML = `
      <tr>
        <th>계</th>
        ${data.strokes.map(s => `<td>${colTotals[s.key] > 0 ? colTotals[s.key] : "-"}</td>`).join("")}
        <td class="matrix-grand-total">${grandTotal}</td>
      </tr>
    `;
  }

  fillGenderMatrix("남", maleBody, maleFoot);
  fillGenderMatrix("여", femaleBody, femaleFoot);
}

function renderTeamPowerComparisonTable() {
  const headEl = document.getElementById("teamPowerTableHead");
  const bodyEl = document.getElementById("teamPowerTableBody");
  const countBadge = document.getElementById("teamPowerSummaryCount");
  if (!headEl || !bodyEl) return;

  const data = getDivisionData(currentDivision);
  if (countBadge) {
    countBadge.textContent = `총 ${data.teams.length}개 참가팀 · 선수 ${data.totalSwimmers}명 · 개인전 ${data.totalIndivEntries}건 · 단체전 ${data.totalRelayEntries}팀`;
  }

  headEl.innerHTML = `
    <tr>
      <th style="width: 56px; text-align: center;">순위</th>
      <th style="min-width: 120px; text-align: left;">소속팀</th>
      <th style="width: 96px; text-align: center;">기대 점수</th>
      <th style="width: 105px; text-align: center; line-height: 1.3;">출전 선수<br><span style="font-size:11px; font-weight:700; color:#64748b;">(남/여)</span></th>
      <th style="width: 90px; text-align: center;">개인전 출전</th>
      <th style="width: 90px; text-align: center;">단체전 참가</th>
      <th style="min-width: 155px; text-align: center;">그룹분포</th>
    </tr>
  `;

  bodyEl.innerHTML = data.teams.map((t, idx) => {
    const isSelected = selectedTeamFilter === t.team ? "is-selected-team-row" : "";
    const ourRowClass = t.team === "거제몽꾸"
      ? "row-team-mongkku"
      : t.team === "거제야르"
        ? "row-team-yareu"
        : "";
    const teamTextColor = t.team === "거제몽꾸"
      ? "#c2410c"
      : t.team === "거제야르"
        ? "#0369a1"
        : "#0f172a";

    const groupDistStr = data.groups.map(g => t.groupCounts[g] || 0).join("/ ");

    return `
      <tr class="team-power-row ${ourRowClass} ${isSelected}" data-team-row="${escapeHtml(t.team)}" title="클릭하면 [${escapeHtml(t.team)}] 전력 그래프 및 선수 명단만 필터링합니다">
        <td style="text-align:center; font-weight:800; color:#64748b; font-variant-numeric:tabular-nums;">${idx + 1}</td>
        <td style="text-align:left; font-weight:${t.isOurTeam ? "900" : "800"}; color:${teamTextColor};">
          ${escapeHtml(t.team)}
        </td>
        <td style="text-align:center; font-weight:900; color:#0284c7; font-variant-numeric:tabular-nums;" title="기대 점수 정밀 합계: ${t.expectedPoints.toFixed(2)}점">
          ${t.expectedPoints.toFixed(1)}
        </td>
        <td style="text-align:center; font-weight:800; line-height:1.35;">
          <div style="color:#0f172a;">${t.swimmerKeys.size}명</div>
          <div style="font-size:11.5px; color:#64748b; font-weight:600;">(남${t.maleSwimmerKeys.size}·여${t.femaleSwimmerKeys.size})</div>
        </td>
        <td style="text-align:center; font-weight:800; color:#0284c7; font-variant-numeric:tabular-nums;">${t.indivEntries}건</td>
        <td style="text-align:center; font-weight:800; color:${t.relayEntries > 0 ? "#0f172a" : "#94a3b8"}; font-variant-numeric:tabular-nums;">${t.relayEntries}</td>
        <td style="text-align:center; font-weight:700; color:#334155; font-variant-numeric:tabular-nums; white-space:nowrap;">${escapeHtml(groupDistStr)}</td>
      </tr>
    `;
  }).join("");
}

function renderSwimmersDetailTable() {
  const tbody = document.getElementById("compSwimmersTableBody");
  const titleEl = document.getElementById("compSwimmersTitle");
  if (!tbody) return;

  const data = getDivisionData(currentDivision);
  let list = getTeamFilteredSwimmers(data);

  if (selectedGenderFilter !== "all") {
    list = list.filter(s => s.gender === selectedGenderFilter);
  }
  if (selectedGroupFilter !== "all") {
    list = list.filter(s => s.group === selectedGroupFilter);
  }
  if (selectedStrokeFilter !== "all") {
    list = list.filter(s => s.events.some(ev => ev.stroke === selectedStrokeFilter));
  }
  if (searchQuery.trim() !== "") {
    const q = searchQuery.trim().toLowerCase();
    list = list.filter(s =>
      s.name.toLowerCase().includes(q) ||
      s.team.toLowerCase().includes(q) ||
      s.group.toLowerCase().includes(q) ||
      s.events.some(ev => ev.stroke.toLowerCase().includes(q))
    );
  }

  if (titleEl) {
    const scopeName = selectedTeamFilter === "all"
      ? "전체 대회 출전선수"
      : selectedTeamFilter === "other_all"
        ? "타팀 전체 출전선수"
        : `[${selectedTeamFilter}] 출전선수`;
    titleEl.textContent = `${scopeName} 명단 (${list.length}명 표시 중 / 전체 ${data.totalSwimmers}명)`;
  }

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align:center; padding: 36px 16px; color:#64748b; font-weight:600;">
          검색 조건에 해당하는 출전 선수가 없습니다.
        </td>
      </tr>
    `;
    return;
  }

  const renderEventCell = (ev) => {
    if (!ev) return `<span style="color:#cbd5e1;">-</span>`;
    return `
      <div class="comp-ev-cell">
        <span style="font-weight:700; color:#334155;">${escapeHtml(ev.stroke)} ${escapeHtml(ev.distance)}</span>
        <span class="comp-ev-meta">#${escapeHtml(ev.matchNo)}경기 · ${ev.lane}레인</span>
      </div>
    `;
  };

  tbody.innerHTML = list.map((s, idx) => {
    const isOurTeam = OUR_TEAMS.has(s.team);
    const teamColor = s.team === "거제몽꾸"
      ? "#c2410c"
      : s.team === "거제야르"
        ? "#0369a1"
        : "#334155";
    const groupNumOnly = String(s.group || "").replace(/[^0-9]/g, "") || "-";

    const ev1 = s.events[0] || null;
    const ev2 = s.events.length > 2
      ? s.events.slice(1)
      : (s.events[1] ? [s.events[1]] : []);

    const ev2Html = ev2.length === 0
      ? `<span style="color:#cbd5e1;">-</span>`
      : ev2.map(renderEventCell).join(" ");

    return `
      <tr>
        <td style="text-align:center; color:#64748b; font-weight:700;">${idx + 1}</td>
        <td style="text-align:center; font-weight:${isOurTeam ? "900" : "700"}; color:${teamColor}; cursor:pointer;" data-team-filter-click="${escapeHtml(s.team)}" title="[${escapeHtml(s.team)}] 팀만 필터링">
          ${escapeHtml(s.team)}
        </td>
        <td style="text-align:center; font-weight:700; color:#334155; font-variant-numeric:tabular-nums;">${escapeHtml(groupNumOnly)}</td>
        <td style="text-align:center; font-weight:700; color:#334155;">${escapeHtml(s.gender)}</td>
        <td style="text-align:center; font-weight:800; color:#0f172a;">${escapeHtml(s.name)}</td>
        <td style="text-align:left;">${renderEventCell(ev1)}</td>
        <td style="text-align:left;">${ev2Html}</td>
      </tr>
    `;
  }).join("");
}

// ==========================================================================
//  TAB 2: 진행 요약 — 거제 2026 전용 (학생부·성인부). 그 밖의 대회는 아래 '거제 외 대회 진행요약' 구획
// ==========================================================================

function renderAdultProgressSummaryView(container) {
  const fmtMMSS = (sec) => {
    const s = Math.round(sec);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  };

  // 성인부 (2026-10-25, 141경기: 개인 131 + 단체 10) 그룹 × 영법 매트릭스
  // (#1~#2 오전 개시 대기 구간은 순수 경기 페이스 84초 기준으로 차트 스케일 보정, 전체 평균은 실측 병기)
  const adultGroupMatrixRows = [
    { group: "1그룹 (29세 이하)", races: 9,  finFly: 84,  back: 122, fly: 100, finFree: 83, breast: 80, free: 70, avg: 86.9, avgStr: "01:27", note: "#1 개시 대기 제외 순수 평균" },
    { group: "2그룹 (30~39세)",   races: 16, finFly: 80,  back: 88,  fly: 81,  finFree: null, breast: 80, free: 70, avg: 77.5, avgStr: "01:18", note: "" },
    { group: "3그룹 (40~49세)",   races: 28, finFly: 80,  back: 89,  fly: 80,  finFree: 72, breast: 80, free: 70, avg: 77.6, avgStr: "01:18", note: "#2 개시 대기 제외 순수 평균" },
    { group: "4그룹 (50~59세)",   races: 45, finFly: 82,  back: 105, fly: 78,  finFree: 81, breast: 80, free: 70, avg: 80.9, avgStr: "01:21", note: "최다 출전 그룹 (45경기)" },
    { group: "5그룹 (60~69세)",   races: 30, finFly: 92,  back: 188, fly: 88,  finFree: 95, breast: 80, free: 70, avg: 99.3, avgStr: "01:39", note: "배영 수중 입수·정렬 시간 증가" },
    { group: "6그룹 (70세 이상)", races: 3,  finFly: 80,  back: null, fly: null, finFree: null, breast: 80, free: 70, avg: 76.7, avgStr: "01:17", note: "소수 정예 (3경기)" }
  ];

  const maxStrokeSec = 190;
  const vchartColsHtml = adultGroupMatrixRows.map(r => {
    const shortGrp = r.group.split(" ")[0];
    const ageNote = r.group.replace(/^[^\s]+\s*/, "");
    const bars = [
      { label: "핀접영 50m", val: r.finFly, color: "#9333ea" },
      { label: "배영 50m",   val: r.back,   color: "#16a34a" },
      { label: "접영 50m",   val: r.fly,    color: "#e11d48" },
      { label: "핀자유형 50m", val: r.finFree, color: "#0891b2" },
      { label: "평영 50m",   val: r.breast, color: "#d97706" },
      { label: "자유형 50m", val: r.free,   color: "#2563eb" }
    ].filter(b => b.val !== null);

    const barsHtml = bars.map(b => {
      const hPct = Math.min(100, Math.max(12, Math.round((b.val / maxStrokeSec) * 100)));
      return `
        <div class="vbar-item" style="height:${hPct}%; background:${b.color};" title="${r.group} ${b.label}: ${b.val}초 (${fmtMMSS(b.val)})">
          <span class="vbar-num">${b.val}s</span>
        </div>
      `;
    }).join("");

    return `
      <div class="vchart-col">
        <div class="vchart-bars-cluster">
          ${barsHtml}
        </div>
        <div class="vchart-col-footer">
          <span class="vchart-grp-title">${escapeHtml(shortGrp)} <small style="color:#64748b;font-weight:600;">${escapeHtml(ageNote)}</small></span>
          <span class="vchart-grp-avg">평균 ${r.avg}초 (${r.avgStr})</span>
        </div>
      </div>
    `;
  }).join("");

  const renderCell = (val) => {
    if (val === null || val === undefined) {
      return `<td style="text-align:center; color:#cbd5e1;">-</td>`;
    }
    const cls = val >= 120 ? "dur-cell-slow" : (val <= 75 ? "dur-cell-fast" : "");
    return `<td class="${cls}" style="text-align:center; font-weight:700;">${val}초 <span style="color:#64748b;font-size:11.5px;">(${fmtMMSS(val)})</span></td>`;
  };

  const matrixBodyHtml = adultGroupMatrixRows.map(r => {
    const groupNumOnly = String(r.group || "").split(" ")[0].replace(/[^0-9]/g, "") || "-";
    return `
      <tr>
        <td style="text-align:center; font-weight:800; color:#334155; font-variant-numeric:tabular-nums;">${escapeHtml(groupNumOnly)}</td>
        <td style="text-align:center; font-weight:700; color:#475569;">${r.races}경기</td>
        ${renderCell(r.finFly)}
        ${renderCell(r.back)}
        ${renderCell(r.fly)}
        ${renderCell(r.finFree)}
        ${renderCell(r.breast)}
        ${renderCell(r.free)}
        <td class="dur-cell-avg" style="text-align:center;">${r.avg}초 (${r.avgStr})</td>
      </tr>
    `;
  }).join("");

  container.innerHTML = `
    <!-- =============================================================== -->
    <!-- 1. 성인부 전체 타임라인 요약 (08:30 ~ 13:31)                     -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> 1. 성인부 전체 타임라인 요약 (08:30 ~ 13:31)</h3>
          <span class="progress-sec-sub">2026년 10월 25일(일) · 총 141경기 (개인전 131경기 + 단체전 10경기) 및 공식 휴게 3회 실측·일정 복원 기준</span>
        </div>
      </div>

      <div class="kpi-grid-4">
        <div class="kpi-stat-card highlight-blue">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg> 전체 대회 소요 시간</span>
          <span class="kpi-value">5시간 01분 00초</span>
          <span class="kpi-sub">08:30:00 ~ 13:31:00 (총 18,060초)</span>
        </div>
        <div class="kpi-stat-card">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 순수 경기 진행 시간</span>
          <span class="kpi-value">3시간 44분 44초</span>
          <span class="kpi-sub">총 13,484초 · 141경기 (경기당 평균 01:36)</span>
        </div>
        <div class="kpi-stat-card highlight-emerald">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 총 휴게 시간 (3회 합산)</span>
          <span class="kpi-value">1시간 16분 16초</span>
          <span class="kpi-sub">개회식 29분 49초 + 중식·휴식 31분 27초 + 혼성계영 전 15분</span>
        </div>
        <div class="kpi-stat-card">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg> 개인전 vs 단체전 평균</span>
          <span class="kpi-value">01:31 / 02:38</span>
          <span class="kpi-sub">개인 131경기(90.9초) · 단체 10경기(158.0초)</span>
        </div>
      </div>

      <!-- 타임라인 구성 비율 바 -->
      <div class="timeline-ratio-wrap">
        <div class="timeline-ratio-title">
          <span> 시간대별 진행 구성 비율 (08:30 ~ 13:31, 총 301분)</span>
          <span>순수 경기 74.7% (224.7분) · 휴게 25.3% (76.3분)</span>
        </div>
        <div class="timeline-ratio-bar">
          <div class="tl-seg seg-morning" style="width: 24.2%;" title="1부 경기 (#1~#35 핀접영·배영): 08:30:00 ~ 09:42:49 (1시간 12분 49초)">1부 #1~#35 (1h 13m)</div>
          <div class="tl-seg seg-break1" style="width: 9.9%;" title="휴게 1 (개회식): 09:42:49 ~ 10:12:38 (29분 49초)">휴게1 (30m)</div>
          <div class="tl-seg seg-afternoon" style="width: 21.9%;" title="2부 경기 (#36~#83 계영·접영·핀자유형): 10:12:38 ~ 11:18:32 (1시간 05분 54초)">2부 #36~#83 (1h 06m)</div>
          <div class="tl-seg seg-break2" style="width: 10.4%; background:#059669;" title="휴게 2 (중식·휴식): 11:18:32 ~ 11:50:00 (31분 27초)">휴게2 (31m)</div>
          <div class="tl-seg seg-morning" style="width: 25.6%; background:#1d4ed8;" title="3부 경기 (#84~#139 평영·혼계영·자유형): 11:50:00 ~ 13:07:00 (1시간 17분 00초)">3부 #84~#139 (1h 17m)</div>
          <div class="tl-seg seg-break1" style="width: 5.0%;" title="휴게 3 (혼성 핀계영 300m 준비): 13:07:00 ~ 13:22:00 (15분 00초)">휴게3</div>
          <div class="tl-seg seg-relay" style="width: 3.0%;" title="혼성 핀계영 300m (#140~#141): 13:22:00 ~ 13:31:00 (9분 00초)">피날레</div>
        </div>
        <div class="timeline-legend-row">
          <span><i class="tl-dot" style="background:#0284c7;"></i>1부 (#1~#35 핀접영·배영, 08:30~09:42)</span>
          <span><i class="tl-dot" style="background:#10b981;"></i>휴게 1·개회식 (09:42~10:12, 30분)</span>
          <span><i class="tl-dot" style="background:#2563eb;"></i>2부 (#36~#83 계영·접영·핀자유형, 10:12~11:18)</span>
          <span><i class="tl-dot" style="background:#059669;"></i>휴게 2·중식/휴식 (11:18~11:50, 31분)</span>
          <span><i class="tl-dot" style="background:#1d4ed8;"></i>3부 (#84~#139 평영·혼계영·자유형, 11:50~13:07)</span>
          <span><i class="tl-dot" style="background:#10b981;"></i>휴게 3·혼성계영 준비 (13:07~13:22, 15분)</span>
          <span><i class="tl-dot" style="background:#7c3aed;"></i>혼성 핀계영 300m (#140~#141, 13:22~13:31)</span>
        </div>
      </div>

      <!-- 전체 타임라인 요약 표 -->
      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="min-width: 185px; text-align:left;">구분</th>
              <th style="min-width: 195px; text-align:center;">시각 / 구간</th>
              <th style="min-width: 150px; text-align:center;">소요 시간</th>
              <th style="width: 100px; text-align:center;">경기 수</th>
              <th style="min-width: 135px; text-align:center;">평균 소요시간</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align:left; font-weight:800; color:#0f172a;">전체 대회 시간</td>
              <td style="text-align:center; font-weight:700;">08:30:00 ~ 13:31:00</td>
              <td style="text-align:center; font-weight:800; color:#0f172a;">5시간 01분 00초 (18,060초)</td>
              <td style="text-align:center; font-weight:700;">141경기 + 휴게 3회</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
            </tr>
            <tr style="background:#f0fdf4;">
              <td style="text-align:left; font-weight:800; color:#15803d;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게 1 (개회식 및 정비)</td>
              <td style="text-align:center; font-weight:700;">#35 배영 종료 후 (09:42:49 ~ 10:12:38)</td>
              <td style="text-align:center; font-weight:800; color:#15803d;">29분 49초 (1,789초)</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
            </tr>
            <tr style="background:#f0fdf4;">
              <td style="text-align:left; font-weight:800; color:#15803d;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게 2 (중식 및 휴식)</td>
              <td style="text-align:center; font-weight:700;">#83 핀자유형 종료 후 (11:18:32 ~ 11:50:00)</td>
              <td style="text-align:center; font-weight:800; color:#15803d;">31분 27초 (1,887초)</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
            </tr>
            <tr style="background:#f0fdf4;">
              <td style="text-align:left; font-weight:800; color:#15803d;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게 3 (혼성 핀계영 300m 준비)</td>
              <td style="text-align:center; font-weight:700;">#139 자유형 종료 후 (13:07:00 ~ 13:22:00)</td>
              <td style="text-align:center; font-weight:800; color:#15803d;">15분 00초 (900초)</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
            </tr>
            <tr style="background:#f0f9ff;">
              <td style="text-align:left; font-weight:900; color:#0369a1;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 순수 경기 진행 시간</td>
              <td style="text-align:center; font-weight:700;">휴게 3회 (76분 16초) 제외</td>
              <td style="text-align:center; font-weight:900; color:#0369a1;">3시간 44분 44초 (13,484초)</td>
              <td style="text-align:center; font-weight:900; color:#0369a1;">141경기</td>
              <td style="text-align:center; font-weight:900; color:#0369a1;">01:36 (95.6초)</td>
            </tr>
            <tr>
              <td style="text-align:left; padding-left:22px; font-weight:700; color:#334155;">├─ 개인전 (50m 6종목 합계)</td>
              <td style="text-align:center; color:#475569;">핀접영·배영·접영·핀자유형·평영·자유형</td>
              <td style="text-align:center; font-weight:700;">3시간 18분 24초 (11,904초)</td>
              <td style="text-align:center; font-weight:700;">131경기</td>
              <td style="text-align:center; font-weight:800; color:#0284c7;">01:31 (90.9초)</td>
            </tr>
            <tr>
              <td style="text-align:left; padding-left:22px; font-weight:700; color:#334155;">└─ 단체전 (계영·혼계영·혼성핀계영 합계)</td>
              <td style="text-align:center; color:#475569;">#36~#39 (계영) · #106~#109 (혼계영) · #140~#141 (혼성핀계영)</td>
              <td style="text-align:center; font-weight:700;">26분 20초 (1,580초)</td>
              <td style="text-align:center; font-weight:700;">10경기</td>
              <td style="text-align:center; font-weight:800; color:#7c3aed;">02:38 (158.0초)</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 2. 영법별(종목별) 평균 소요시간 (막대그래프 + 상세 표)           -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 2. 영법별(종목별) 평균 소요시간</h3>
          <span class="progress-sec-sub">자유형(70.0초) &lt; 평영(80.0초) &lt; 핀자유형(83.5초) &lt; 접영(83.6초) &lt; 배영(122.8초) &lt; 핀접영(126.4초, 개시 대기 제외 시 84.1초)</span>
        </div>
      </div>

      <div class="charts-two-col">
        <div class="hbar-chart-box">
          <h4 class="hbar-chart-title">
            <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> 개인전 50m 6종목 평균 소요시간 비교</span>
            <span style="font-size:11.5px; color:#64748b;">개인전 전체 평균 90.9초 (01:31)</span>
          </h4>
          <div class="hbar-list">
            <div class="hbar-row">
              <span class="hbar-label">1. 자유형 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 55.4%; background:#2563eb;">30경기</div></div>
              <span class="hbar-val">01:10 (70.0s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">2. 평영 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 63.3%; background:#d97706;">22경기</div></div>
              <span class="hbar-val">01:20 (80.0s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">3. 핀자유형 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 66.1%; background:#0891b2;">24경기</div></div>
              <span class="hbar-val">01:23 (83.5s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">4. 접영 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 66.2%; background:#e11d48;">20경기</div></div>
              <span class="hbar-val">01:24 (83.6s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">5. 배영 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 97.2%; background:#16a34a;">15경기</div></div>
              <span class="hbar-val">02:03 (122.8s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">6. 핀접영 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 100%; background:#9333ea;">20경기 (#3~#20 평균 84.1s)</div></div>
              <span class="hbar-val">02:06 (126.4s)</span>
            </div>
          </div>
        </div>

        <div class="hbar-chart-box">
          <h4 class="hbar-chart-title">
            <span> 단체전 3종목 평균 소요시간 비교</span>
            <span style="font-size:11.5px; color:#64748b;">단체전 전체 평균 158.0초 (02:38)</span>
          </h4>
          <div class="hbar-list">
            <div class="hbar-row">
              <span class="hbar-label">계영 200m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 35.0%; background:#0284c7;">4경기 (#36~#39)</div></div>
              <span class="hbar-val">01:10 (70.0s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">혼계영 200m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 70.4%; background:#7c3aed;">4경기 (#106~#109)</div></div>
              <span class="hbar-val">03:10 (190.0s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">혼성 핀계영 300m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 100%; background:#db2777;">2경기 (#140~#141, 6인×50m)</div></div>
              <span class="hbar-val">04:30 (270.0s)</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 영법별 평균 소요시간 상세 표 -->
      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="width: 110px; text-align:center;">순위</th>
              <th style="width: 165px; text-align:left;">종목 (영법)</th>
              <th style="width: 90px; text-align:center;">경기 수</th>
              <th style="width: 140px; text-align:center;">평균 소요시간 (분:초)</th>
              <th style="width: 110px; text-align:center;">평균 (초)</th>
              <th style="min-width: 280px; text-align:left;">실측 및 일정 특성 분석</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align:center; font-weight:800; color:#1d4ed8;">1 (가장 빠름)</td>
              <td style="text-align:left; font-weight:700; color:#334155;">자유형 50m</td>
              <td style="text-align:center; font-weight:700;">30경기</td>
              <td style="text-align:center; font-weight:900; color:#1d4ed8;">01:10</td>
              <td style="text-align:center; font-weight:800;">70.0초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">3부 마지막 개인전 구간(#110~#139, 12:32~13:07)으로 가장 빠른 템포로 진행</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:800; color:#64748b;">2</td>
              <td style="text-align:left; font-weight:700; color:#334155;">평영 50m</td>
              <td style="text-align:center; font-weight:700;">22경기</td>
              <td style="text-align:center; font-weight:900; color:#0f172a;">01:20</td>
              <td style="text-align:center; font-weight:800;">80.0초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">11:50 휴게 종료 직후 재개 구간(#84~#105, 11:50~12:19)으로 예정 페이스(80초) 정시 진행</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:800; color:#64748b;">3</td>
              <td style="text-align:left; font-weight:700; color:#334155;">핀자유형 50m</td>
              <td style="text-align:center; font-weight:700;">24경기</td>
              <td style="text-align:center; font-weight:900; color:#0f172a;">01:23</td>
              <td style="text-align:center; font-weight:800;">83.5초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">오리발 착용으로 수영 속도는 매우 빠르나 출발 전 오리발 착용·점검 시간 포함 (#60~#83 실측)</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:800; color:#64748b;">4</td>
              <td style="text-align:left; font-weight:700; color:#334155;">접영 50m</td>
              <td style="text-align:center; font-weight:700;">20경기</td>
              <td style="text-align:center; font-weight:900; color:#0f172a;">01:24</td>
              <td style="text-align:center; font-weight:800;">83.6초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">2부 개인전 구간(#40~#59, 10:17~10:45) 실측 평균</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:800; color:#be123c;">5</td>
              <td style="text-align:left; font-weight:700; color:#334155;">배영 50m</td>
              <td style="text-align:center; font-weight:700;">15경기</td>
              <td style="text-align:center; font-weight:900; color:#be123c;">02:03</td>
              <td style="text-align:center; font-weight:800;">122.8초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">수중 입수 출발 및 시니어(5그룹) 구간 신중한 입수·정렬로 소요시간 증가 (#21~#35 실측)</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:800; color:#9333ea;">6 (개시 포함)</td>
              <td style="text-align:left; font-weight:700; color:#334155;">핀접영 50m</td>
              <td style="text-align:center; font-weight:700;">20경기</td>
              <td style="text-align:center; font-weight:900; color:#9333ea;">02:06</td>
              <td style="text-align:center; font-weight:800;">126.4초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">오전 08:30 대회 개시 정렬(#1~#2) 포함 평균이며, <strong>#3~#20 18경기 순수 실측 평균은 01:24 (84.1초)</strong></td>
            </tr>
            <tr style="background:#f0f9ff;">
              <td style="text-align:center; font-weight:800; color:#0369a1;">단체전 1</td>
              <td style="text-align:left; font-weight:800; color:#0369a1;">계영 200m (단체)</td>
              <td style="text-align:center; font-weight:700;">4경기</td>
              <td style="text-align:center; font-weight:900; color:#0369a1;">01:10</td>
              <td style="text-align:center; font-weight:800;">70.0초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">개회식 직후(#36~#39, 10:12~10:17) 사전 소집 완료 상태에서 빠르게 연속 진행</td>
            </tr>
            <tr style="background:#faf5ff;">
              <td style="text-align:center; font-weight:800; color:#7c3aed;">단체전 2</td>
              <td style="text-align:left; font-weight:800; color:#6d28d9;">혼계영 200m (단체)</td>
              <td style="text-align:center; font-weight:700;">4경기</td>
              <td style="text-align:center; font-weight:900; color:#6d28d9;">03:10</td>
              <td style="text-align:center; font-weight:800;">190.0초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">평영 종료 직후(#106~#109, 12:19~12:32) 남·여 4×50m 혼계영 진행</td>
            </tr>
            <tr style="background:#fdf2f8;">
              <td style="text-align:center; font-weight:800; color:#db2777;">단체전 3</td>
              <td style="text-align:left; font-weight:800; color:#be185d;">혼성 핀계영 300m (단체)</td>
              <td style="text-align:center; font-weight:700;">2경기</td>
              <td style="text-align:center; font-weight:900; color:#be185d;">04:30</td>
              <td style="text-align:center; font-weight:800;">270.0초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">15분 휴식 후 대회 대미를 장식한 6인×50m 혼성 단체전 (#140~#141, 13:22~13:31)</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 3. 그룹 × 영법 상세 매트릭스 (연령대별 막대그래프 + 매트릭스 표) -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 3. 그룹 × 영법 상세 매트릭스 (단위: 평균 초)</h3>
          <span class="progress-sec-sub">성인부 1그룹(20대) ~ 6그룹(70대 이상) 구간별 · 6대 개인 종목 평균 소요시간 비교</span>
        </div>
      </div>

      <div class="group-stroke-vchart-wrap">
        <div class="vchart-top-bar">
          <strong style="font-size:13.5px; color:#0f172a;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> 성인부 연령대 그룹별 · 6대 개인 종목 평균 소요시간 비교 그래프 (단위: 초)</strong>
          <div class="vchart-legend">
            <span><i class="tl-dot" style="background:#9333ea;"></i>핀접영 50m</span>
            <span><i class="tl-dot" style="background:#16a34a;"></i>배영 50m</span>
            <span><i class="tl-dot" style="background:#e11d48;"></i>접영 50m</span>
            <span><i class="tl-dot" style="background:#0891b2;"></i>핀자유형 50m</span>
            <span><i class="tl-dot" style="background:#d97706;"></i>평영 50m</span>
            <span><i class="tl-dot" style="background:#2563eb;"></i>자유형 50m</span>
          </div>
        </div>
        <div class="vchart-grid">
          ${vchartColsHtml}
        </div>
      </div>

      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="width: 90px; text-align:center;">그룹</th>
              <th style="width: 85px; text-align:center;">경기 수</th>
              <th style="min-width: 110px; text-align:center;">핀접영 50m</th>
              <th style="min-width: 110px; text-align:center;">배영 50m</th>
              <th style="min-width: 110px; text-align:center;">접영 50m</th>
              <th style="min-width: 110px; text-align:center;">핀자유형 50m</th>
              <th style="min-width: 110px; text-align:center;">평영 50m</th>
              <th style="min-width: 110px; text-align:center;">자유형 50m</th>
              <th style="min-width: 130px; text-align:center;">그룹 순수 평균</th>
            </tr>
          </thead>
          <tbody>
            ${matrixBodyHtml}
          </tbody>
          <tfoot>
            <tr style="background:#f1f5f9; font-weight:900;">
              <td style="text-align:center; color:#0f172a;">전체</td>
              <td style="text-align:center; color:#0f172a;">131경기</td>
              <td style="text-align:center; color:#7e22ce;">84.1초 (#3~#20)</td>
              <td style="text-align:center; color:#15803d;">122.8초 (02:03)</td>
              <td style="text-align:center; color:#be123c;">83.6초 (01:24)</td>
              <td style="text-align:center; color:#0e7490;">83.5초 (01:23)</td>
              <td style="text-align:center; color:#b45309;">80.0초 (01:20)</td>
              <td style="text-align:center; color:#1d4ed8;">70.0초 (01:10)</td>
              <td style="text-align:center; color:#0284c7; background:#e0f2fe;">90.9초 (01:31)</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 4. 성별 개인전 평균 소요시간 (막대그래프 + 비교 표)              -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3> 4. 성별 개인전 평균 소요시간</h3>
          <span class="progress-sec-sub">남자 01:31 (90.6초) vs 여자 01:31 (91.1초) — 성별 간 차이는 0.5초 이내로 완전히 동일한 템포로 진행</span>
        </div>
      </div>

      <div class="charts-two-col">
        <div class="hbar-chart-box">
          <h4 class="hbar-chart-title">
            <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> 성별 개인전 전체 평균 소요시간 비교</span>
            <span style="font-size:11.5px; color:#64748b;">차이 0.5초 (동일)</span>
          </h4>
          <div class="hbar-list">
            <div class="hbar-row">
              <span class="hbar-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> 남자 (70경기)</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 88.0%; background:#0284c7;">총 1시간 45분 45초 (6,345초)</div></div>
              <span class="hbar-val">01:31 (90.6s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> 여자 (61경기)</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 88.5%; background:#ec4899;">총 1시간 32분 39초 (5,559초)</div></div>
              <span class="hbar-val">01:31 (91.1s)</span>
            </div>
          </div>
        </div>

        <div class="hbar-chart-box" style="display:flex; flex-direction:column; justify-content:center; gap:8px;">
          <h4 class="hbar-chart-title" style="margin-bottom:4px;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg> 성인부 진행 핵심 결론</h4>
          <p style="margin:0; font-size:13px; color:#334155; line-height:1.6; font-weight:600;">
            • <strong>남자 (70경기)</strong>: 평균 <strong>01:31 (90.6초)</strong> / <strong>여자 (61경기)</strong>: 평균 <strong>01:31 (91.1초)</strong><br>
            • 11:50 휴게 종료 후 3부(#84~#139) 평영·혼계영·자유형 56경기가 지연 없이 정시 페이스로 진행되었으며, 13:07~13:22 15분 휴식 후 혼성 핀계영 300m 2경기를 끝으로 <strong>13:31에 전 경기가 성황리에 종료</strong>되었습니다.
          </p>
        </div>
      </div>

      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="width: 120px; text-align:center;">성별</th>
              <th style="width: 100px; text-align:center;">개인전 경기 수</th>
              <th style="width: 170px; text-align:center;">총 소요시간</th>
              <th style="width: 140px; text-align:center;">평균 소요시간 (분:초)</th>
              <th style="width: 110px; text-align:center;">평균 (초)</th>
              <th style="min-width: 240px; text-align:left;">비고</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align:center; font-weight:700; color:#334155;">남자</td>
              <td style="text-align:center; font-weight:800;">70경기</td>
              <td style="text-align:center; font-weight:700;">1시간 45분 45초 (6,345초)</td>
              <td style="text-align:center; font-weight:900; color:#0284c7;">01:31</td>
              <td style="text-align:center; font-weight:800;">90.6초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">3·4·5그룹 주력 출전, 전 종목 일정한 진행 속도 유지</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:700; color:#334155;">여자</td>
              <td style="text-align:center; font-weight:800;">61경기</td>
              <td style="text-align:center; font-weight:700;">1시간 32분 39초 (5,559초)</td>
              <td style="text-align:center; font-weight:900; color:#db2777;">01:31</td>
              <td style="text-align:center; font-weight:800;">91.1초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">남자부와 0.5초 차이로 사실상 동일한 경기 진행 템포 기록</td>
            </tr>
            <tr style="background:#f8fafc; font-weight:900;">
              <td style="text-align:center; color:#0f172a;">개인전 전체</td>
              <td style="text-align:center; color:#0f172a;">131경기</td>
              <td style="text-align:center; color:#0f172a;">3시간 18분 24초 (11,904초)</td>
              <td style="text-align:center; color:#0f172a;">01:31</td>
              <td style="text-align:center; color:#0f172a;">90.9초</td>
              <td style="text-align:left; font-size:12.5px; color:#475569;">학생부 개인전 평균(94.3초) 대비 경기당 3.4초 빠르게 진행</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderProgressSummaryView() {
  const container = document.getElementById("viewContainerProgress");
  if (!container) return;

  if (currentDivision === "adult") {
    renderAdultProgressSummaryView(container);
    return;
  }

  // 학생부 (2026-10-24, 232경기) 진행 요약: 2번, 4번, 5번(2), 5번(3) 기준 표 + 막대그래프
  const groupMatrixRows = [
    { group: "1그룹 (7세 이하)", races: 18, fly: 115, back: 125, breast: 102, free: 93, avg: 104.3, avgStr: "01:44" },
    { group: "2그룹 (8세)",      races: 31, fly: 116, back: 126, breast: 110, free: 95, avg: 110.1, avgStr: "01:50" },
    { group: "3그룹 (9세)",      races: 32, fly: 112, back: 138, breast: 106, free: 93, avg: 107.2, avgStr: "01:47" },
    { group: "4그룹 (10세)",     races: 49, fly: 92,  back: 80,  breast: 90,  free: 81, avg: 84.6,  avgStr: "01:25" },
    { group: "5그룹 (11세)",     races: 38, fly: 94,  back: 98,  breast: 92,  free: 83, avg: 90.9,  avgStr: "01:31" },
    { group: "6그룹 (12세)",     races: 31, fly: 83,  back: 116, breast: 89,  free: 69, avg: 85.9,  avgStr: "01:26" },
    { group: "7그룹 (13~16세)",  races: 21, fly: 87,  back: 90,  breast: 88,  free: 77, avg: 83.9,  avgStr: "01:24" }
  ];

  const fmtMMSS = (sec) => {
    const s = Math.round(sec);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  };

  const maxStrokeSec = 140; // 그룹×영법 세로 차트 기준 최대값(138초)
  const vchartColsHtml = groupMatrixRows.map(r => {
    const hFly = Math.round((r.fly / maxStrokeSec) * 100);
    const hBack = Math.round((r.back / maxStrokeSec) * 100);
    const hBreast = Math.round((r.breast / maxStrokeSec) * 100);
    const hFree = Math.round((r.free / maxStrokeSec) * 100);
    const shortGrp = r.group.split(" ")[0];
    const ageNote = r.group.replace(/^[^\s]+\s*/, "");
    return `
      <div class="vchart-col">
        <div class="vchart-bars-cluster">
          <div class="vbar-item" style="height:${hFly}%; background:#e11d48;" title="${r.group} 접영 50m: ${r.fly}초 (${fmtMMSS(r.fly)})">
            <span class="vbar-num">${r.fly}s</span>
          </div>
          <div class="vbar-item" style="height:${hBack}%; background:#16a34a;" title="${r.group} 배영 50m: ${r.back}초 (${fmtMMSS(r.back)})">
            <span class="vbar-num">${r.back}s</span>
          </div>
          <div class="vbar-item" style="height:${hBreast}%; background:#d97706;" title="${r.group} 평영 50m: ${r.breast}초 (${fmtMMSS(r.breast)})">
            <span class="vbar-num">${r.breast}s</span>
          </div>
          <div class="vbar-item" style="height:${hFree}%; background:#2563eb;" title="${r.group} 자유형 50m: ${r.free}초 (${fmtMMSS(r.free)})">
            <span class="vbar-num">${r.free}s</span>
          </div>
        </div>
        <div class="vchart-col-footer">
          <span class="vchart-grp-title">${escapeHtml(shortGrp)} <small style="color:#64748b;font-weight:600;">${escapeHtml(ageNote)}</small></span>
          <span class="vchart-grp-avg">평균 ${r.avg}초 (${r.avgStr})</span>
        </div>
      </div>
    `;
  }).join("");

  const matrixBodyHtml = groupMatrixRows.map(r => {
    const cellCls = (val) => val >= 120 ? "dur-cell-slow" : (val <= 83 ? "dur-cell-fast" : "");
    const groupNumOnly = String(r.group || "").split(" ")[0].replace(/[^0-9]/g, "") || "-";
    return `
      <tr>
        <td style="text-align:center; font-weight:800; color:#334155; font-variant-numeric:tabular-nums;">${escapeHtml(groupNumOnly)}</td>
        <td style="text-align:center; font-weight:700; color:#475569;">${r.races}경기</td>
        <td class="${cellCls(r.fly)}" style="text-align:center; font-weight:700;">${r.fly}초 <span style="color:#64748b;font-size:11.5px;">(${fmtMMSS(r.fly)})</span></td>
        <td class="${cellCls(r.back)}" style="text-align:center; font-weight:700;">${r.back}초 <span style="color:#64748b;font-size:11.5px;">(${fmtMMSS(r.back)})</span></td>
        <td class="${cellCls(r.breast)}" style="text-align:center; font-weight:700;">${r.breast}초 <span style="color:#64748b;font-size:11.5px;">(${fmtMMSS(r.breast)})</span></td>
        <td class="${cellCls(r.free)}" style="text-align:center; font-weight:700;">${r.free}초 <span style="color:#64748b;font-size:11.5px;">(${fmtMMSS(r.free)})</span></td>
        <td class="dur-cell-avg" style="text-align:center;">${r.avg}초 (${r.avgStr})</td>
      </tr>
    `;
  }).join("");

  container.innerHTML = `
    <!-- =============================================================== -->
    <!-- 1. 학생부 전체 타임라인 요약 (08:30 ~ 17:05)                     -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> 1. 학생부 전체 타임라인 요약 (08:30 ~ 17:05)</h3>
          <span class="progress-sec-sub">2026년 10월 24일(토) · 총 232경기 (개인전 220경기 + 단체전 12경기) 및 공식 휴게 2회 실측 기준</span>
        </div>
      </div>

      <div class="kpi-grid-4">
        <div class="kpi-stat-card highlight-blue">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg> 전체 대회 소요 시간</span>
          <span class="kpi-value">8시간 35분 00초</span>
          <span class="kpi-sub">08:30:00 ~ 17:05:00 (총 30,900초)</span>
        </div>
        <div class="kpi-stat-card">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 순수 경기 진행 시간</span>
          <span class="kpi-value">7시간 02분 22초</span>
          <span class="kpi-sub">총 25,342초 · 232경기 (경기당 평균 01:49)</span>
        </div>
        <div class="kpi-stat-card highlight-emerald">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 총 휴게 시간 (2회 합산)</span>
          <span class="kpi-value">1시간 32분 38초</span>
          <span class="kpi-sub">개회식·중식 78분 17초 + 혼계영 준비 14분 21초</span>
        </div>
        <div class="kpi-stat-card">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg> 개인전 vs 단체전 평균</span>
          <span class="kpi-value">01:34 / 06:22</span>
          <span class="kpi-sub">개인 220경기(94.3초) · 단체 12경기(382.1초)</span>
        </div>
      </div>

      <!-- 타임라인 구성 비율 바 -->
      <div class="timeline-ratio-wrap">
        <div class="timeline-ratio-title">
          <span> 시간대별 진행 구성 비율 (08:30 ~ 17:05, 총 515분)</span>
          <span>순수 경기 82.0% (422.4분) · 휴게 18.0% (92.6분)</span>
        </div>
        <div class="timeline-ratio-bar">
          <div class="tl-seg seg-morning" style="width: 25.5%;" title="오전 경기 (#1~#55): 08:30:00 ~ 10:41:17 (2시간 11분 17초)">오전 #1~#55 (2h 11m)</div>
          <div class="tl-seg seg-break1" style="width: 15.2%;" title="휴게 1 (개회식·중식): 10:41:17 ~ 11:59:34 (1시간 18분 17초)">휴게1 (1h 18m)</div>
          <div class="tl-seg seg-afternoon" style="width: 50.0%;" title="오후 개인전 (#56~#226): 11:59:34 ~ 16:17:04 (4시간 17분 30초)">오후 개인전 #56~#226 (4h 17m)</div>
          <div class="tl-seg seg-break2" style="width: 2.8%;" title="휴게 2 (혼계영 준비): 16:17:04 ~ 16:31:25 (14분 21초)">휴게2</div>
          <div class="tl-seg seg-relay" style="width: 6.5%;" title="오후 혼계영 (#227~#232): 16:31:25 ~ 17:05:00 (33분 35초)">혼계영 (34m)</div>
        </div>
        <div class="timeline-legend-row">
          <span><i class="tl-dot" style="background:#0284c7;"></i>오전 경기 (#1~#55, 08:30~10:41)</span>
          <span><i class="tl-dot" style="background:#10b981;"></i>휴게 1·개회식/중식 (10:41~11:59)</span>
          <span><i class="tl-dot" style="background:#2563eb;"></i>오후 개인전 (#56~#226, 11:59~16:17)</span>
          <span><i class="tl-dot" style="background:#059669;"></i>휴게 2·단체전 준비 (16:17~16:31)</span>
          <span><i class="tl-dot" style="background:#7c3aed;"></i>오후 혼계영 (#227~#232, 16:31~17:05)</span>
        </div>
      </div>

      <!-- 전체 타임라인 요약 표 -->
      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="min-width: 165px; text-align:left;">구분</th>
              <th style="min-width: 170px; text-align:center;">시각 / 구간</th>
              <th style="min-width: 150px; text-align:center;">소요 시간</th>
              <th style="width: 100px; text-align:center;">경기 수</th>
              <th style="min-width: 135px; text-align:center;">평균 소요시간</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align:left; font-weight:800; color:#0f172a;">전체 대회 시간</td>
              <td style="text-align:center; font-weight:700;">08:30:00 ~ 17:05:00</td>
              <td style="text-align:center; font-weight:800; color:#0f172a;">8시간 35분 00초 (30,900초)</td>
              <td style="text-align:center; font-weight:700;">232경기 + 휴게 2회</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
            </tr>
            <tr style="background:#f0fdf4;">
              <td style="text-align:left; font-weight:800; color:#15803d;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게 1 (개회식·중식)</td>
              <td style="text-align:center; font-weight:700;">#55 종료 후 (10:41:17 ~ 11:59:34)</td>
              <td style="text-align:center; font-weight:800; color:#15803d;">1시간 18분 17초 (4,697초)</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
            </tr>
            <tr style="background:#f0fdf4;">
              <td style="text-align:left; font-weight:800; color:#15803d;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> 휴게 2 (혼계영 준비)</td>
              <td style="text-align:center; font-weight:700;">#226 종료 후 (16:17:04 ~ 16:31:25)</td>
              <td style="text-align:center; font-weight:800; color:#15803d;">14분 21초 (861초)</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
              <td style="text-align:center; color:#94a3b8;">-</td>
            </tr>
            <tr style="background:#f0f9ff;">
              <td style="text-align:left; font-weight:900; color:#0369a1;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 순수 경기 진행 시간</td>
              <td style="text-align:center; font-weight:700;">휴게 2회 (92분 38초) 제외</td>
              <td style="text-align:center; font-weight:900; color:#0369a1;">7시간 02분 22초 (25,342초)</td>
              <td style="text-align:center; font-weight:900; color:#0369a1;">232경기</td>
              <td style="text-align:center; font-weight:900; color:#0369a1;">01:49 (109.2초)</td>
            </tr>
            <tr>
              <td style="text-align:left; padding-left:22px; font-weight:700; color:#334155;">├─ 개인전 (50m 4종목 합계)</td>
              <td style="text-align:center; color:#475569;">#7 ~ #226 (오전·오후 개인전)</td>
              <td style="text-align:center; font-weight:700;">5시간 45분 43초 (20,743초)</td>
              <td style="text-align:center; font-weight:700;">220경기</td>
              <td style="text-align:center; font-weight:800; color:#0284c7;">01:34 (94.3초)</td>
            </tr>
            <tr>
              <td style="text-align:left; padding-left:22px; font-weight:700; color:#334155;">└─ 단체전 (계영·혼계영 200m 합계)</td>
              <td style="text-align:center; color:#475569;">#1~#6 (계영) · #227~#232 (혼계영)</td>
              <td style="text-align:center; font-weight:700;">1시간 16분 25초 (4,585초)</td>
              <td style="text-align:center; font-weight:700;">12경기</td>
              <td style="text-align:center; font-weight:800; color:#7c3aed;">06:22 (382.1초)</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 2. 영법별(종목별) 평균 소요시간 (막대그래프 + 상세 표)           -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 2. 영법별(종목별) 평균 소요시간</h3>
          <span class="progress-sec-sub">자유형(83.9초) &lt; 평영(96.3초) &lt; 접영(98.3초) &lt; 배영(105.7초) — 배영은 수중 입수·손잡이 정렬로 약 15~22초 추가 소요</span>
        </div>
      </div>

      <!-- 영법별 막대그래프 (개인전 4종목 / 단체전 2종목) -->
      <div class="charts-two-col">
        <div class="hbar-chart-box">
          <h4 class="hbar-chart-title">
            <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> 개인전 50m 영법별 평균 소요시간 비교</span>
            <span style="font-size:11.5px; color:#64748b;">전체 평균 94.3초 (01:34)</span>
          </h4>
          <div class="hbar-list">
            <div class="hbar-row">
              <span class="hbar-label">1. 자유형 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 75.5%; background:#2563eb;">78경기</div></div>
              <span class="hbar-val">01:24 (83.9s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">2. 평영 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 86.8%; background:#d97706;">55경기</div></div>
              <span class="hbar-val">01:36 (96.3s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">3. 접영 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 88.6%; background:#e11d48;">40경기</div></div>
              <span class="hbar-val">01:38 (98.3s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">4. 배영 50m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 95.2%; background:#16a34a;">47경기</div></div>
              <span class="hbar-val">01:46 (105.7s)</span>
            </div>
          </div>
        </div>

        <div class="hbar-chart-box">
          <h4 class="hbar-chart-title">
            <span> 단체전 200m 종목별 평균 소요시간 비교</span>
            <span style="font-size:11.5px; color:#64748b;">전체 평균 382.1초 (06:22)</span>
          </h4>
          <div class="hbar-list">
            <div class="hbar-row">
              <span class="hbar-label">혼계영 200m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 74.7%; background:#7c3aed;">오후 6경기 실측</div></div>
              <span class="hbar-val">05:36 (336.2s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">계영 200m</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 95.1%; background:#0284c7;">오전 첫 6경기</div></div>
              <span class="hbar-val">07:08 (428.0s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label" style="color:#475569;">단체전 평균</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 84.9%; background:#475569;">총 12경기</div></div>
              <span class="hbar-val">06:22 (382.1s)</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 영법별 평균 소요시간 상세 표 -->
      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="width: 110px; text-align:center;">순위</th>
              <th style="width: 155px; text-align:left;">종목 (영법)</th>
              <th style="width: 90px; text-align:center;">경기 수</th>
              <th style="width: 140px; text-align:center;">평균 소요시간 (분:초)</th>
              <th style="width: 110px; text-align:center;">평균 (초)</th>
              <th style="min-width: 280px; text-align:left;">실측 체크포인트 특성 분석</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align:center; font-weight:800; color:#1d4ed8;">1 (가장 빠름)</td>
              <td style="text-align:left; font-weight:700; color:#334155;">자유형 50m</td>
              <td style="text-align:center; font-weight:700;">78경기</td>
              <td style="text-align:center; font-weight:900; color:#1d4ed8;">01:24</td>
              <td style="text-align:center; font-weight:800;">83.9초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">다이빙 출발 + 가장 빠른 영법 (오후 여학생 #204~#226 23경기 순수 실측 평균 <strong>01:20 [79.8초]</strong>)</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:800; color:#64748b;">2</td>
              <td style="text-align:left; font-weight:700; color:#334155;">평영 50m</td>
              <td style="text-align:center; font-weight:700;">55경기</td>
              <td style="text-align:center; font-weight:900; color:#0f172a;">01:36</td>
              <td style="text-align:center; font-weight:800;">96.3초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">다이빙 출발이나 수영 자체 소요시간이 자유형·접영보다 약 10~12초 더 소요</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:800; color:#64748b;">3</td>
              <td style="text-align:left; font-weight:700; color:#334155;">접영 50m</td>
              <td style="text-align:center; font-weight:700;">40경기</td>
              <td style="text-align:center; font-weight:900; color:#0f172a;">01:38</td>
              <td style="text-align:center; font-weight:800;">98.3초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">오전 첫 개인전 종목(#7~#46)으로 진행 요원·선수 초반 적응 시간 포함</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:800; color:#be123c;">4 (개인전 최장)</td>
              <td style="text-align:left; font-weight:700; color:#334155;">배영 50m</td>
              <td style="text-align:center; font-weight:700;">47경기</td>
              <td style="text-align:center; font-weight:900; color:#be123c;">01:46</td>
              <td style="text-align:center; font-weight:800;">105.7초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;"><strong>수중 입수 출발 + 백스트로크 손잡이 정렬</strong>로 인해 다이빙 종목 대비 경기당 약 <strong>15~22초</strong> 추가 소요</td>
            </tr>
            <tr style="background:#faf5ff;">
              <td style="text-align:center; font-weight:800; color:#7c3aed;">5 (단체전)</td>
              <td style="text-align:left; font-weight:800; color:#6d28d9;">혼계영 200m (단체)</td>
              <td style="text-align:center; font-weight:700;">6경기</td>
              <td style="text-align:center; font-weight:900; color:#6d28d9;">05:36</td>
              <td style="text-align:center; font-weight:800;">336.2초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">1번 영자 수중 입수(배영) + 4영법 계영 실측 평균 (#227~#232, 16:31:25~17:05:00)</td>
            </tr>
            <tr style="background:#f0f9ff;">
              <td style="text-align:center; font-weight:800; color:#0369a1;">6 (단체전)</td>
              <td style="text-align:left; font-weight:800; color:#0369a1;">계영 200m (단체)</td>
              <td style="text-align:center; font-weight:700;">6경기</td>
              <td style="text-align:center; font-weight:900; color:#0369a1;">07:08</td>
              <td style="text-align:center; font-weight:800;">428.0초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">오전 개시 직후 첫 6경기 평균 (#1~#6, 08:30 공식 시작 대기 및 초반 정렬 포함)</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 3. 그룹 × 영법 상세 매트릭스 (연령대별 막대그래프 + 매트릭스 표) -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> 3. 그룹 × 영법 상세 매트릭스 (단위: 평균 초)</h3>
          <span class="progress-sec-sub">저학년(1~3그룹, 평균 104~110초) 대비 고학년·중등(4~7그룹, 평균 84~91초) 구간에서 경기당 약 20~25초 단축</span>
        </div>
      </div>

      <!-- 그룹 × 영법 세로 비교 막대그래프 -->
      <div class="group-stroke-vchart-wrap">
        <div class="vchart-top-bar">
          <strong style="font-size:13.5px; color:#0f172a;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> 연령대 그룹별 · 4대 영법별 평균 소요시간 비교 그래프 (단위: 초)</strong>
          <div class="vchart-legend">
            <span><i class="tl-dot" style="background:#e11d48;"></i>접영 50m</span>
            <span><i class="tl-dot" style="background:#16a34a;"></i>배영 50m</span>
            <span><i class="tl-dot" style="background:#d97706;"></i>평영 50m</span>
            <span><i class="tl-dot" style="background:#2563eb;"></i>자유형 50m</span>
          </div>
        </div>
        <div class="vchart-grid">
          ${vchartColsHtml}
        </div>
      </div>

      <!-- 그룹 × 영법 상세 매트릭스 표 -->
      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="min-width: 140px; text-align:left;">그룹 (연령 기준)</th>
              <th style="width: 85px; text-align:center;">경기 수</th>
              <th style="min-width: 120px; text-align:center;">접영 50m</th>
              <th style="min-width: 120px; text-align:center;">배영 50m</th>
              <th style="min-width: 120px; text-align:center;">평영 50m</th>
              <th style="min-width: 120px; text-align:center;">자유형 50m</th>
              <th style="min-width: 135px; text-align:center;">그룹 전체 평균</th>
            </tr>
          </thead>
          <tbody>
            ${matrixBodyHtml}
          </tbody>
          <tfoot>
            <tr style="background:#f1f5f9; font-weight:900;">
              <td style="text-align:left; color:#0f172a;">전체 개인전 합계 / 평균</td>
              <td style="text-align:center; color:#0f172a;">220경기</td>
              <td style="text-align:center; color:#be123c;">98.3초 (01:38)</td>
              <td style="text-align:center; color:#15803d;">105.7초 (01:46)</td>
              <td style="text-align:center; color:#b45309;">96.3초 (01:36)</td>
              <td style="text-align:center; color:#1d4ed8;">83.9초 (01:24)</td>
              <td style="text-align:center; color:#0284c7; background:#e0f2fe;">94.3초 (01:34)</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 4. 성별 개인전 평균 소요시간 (막대그래프 + 비교 표)              -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3> 4. 성별 개인전 평균 소요시간</h3>
          <span class="progress-sec-sub">남자 01:35 (94.9초) vs 여자 01:34 (93.5초) — 성별 간 차이는 1.4초 이내로 동일하며 연령대와 영법이 핵심 변수</span>
        </div>
      </div>

      <div class="charts-two-col">
        <div class="hbar-chart-box">
          <h4 class="hbar-chart-title">
            <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> 성별 개인전 전체 평균 소요시간 비교</span>
            <span style="font-size:11.5px; color:#64748b;">차이 1.4초 (거의 동일)</span>
          </h4>
          <div class="hbar-list">
            <div class="hbar-row">
              <span class="hbar-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> 남자 (119경기)</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 89.5%; background:#0284c7;">총 188분 15초 (11,295초)</div></div>
              <span class="hbar-val">01:35 (94.9s)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> 여자 (101경기)</span>
              <div class="hbar-track"><div class="hbar-fill" style="width: 88.2%; background:#ec4899;">총 157분 28초 (9,448초)</div></div>
              <span class="hbar-val">01:34 (93.5s)</span>
            </div>
          </div>
        </div>

        <div class="hbar-chart-box" style="display:flex; flex-direction:column; justify-content:center; gap:8px;">
          <h4 class="hbar-chart-title" style="margin-bottom:4px;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg> 성별 소요시간 핵심 결론</h4>
          <p style="margin:0; font-size:13px; color:#334155; line-height:1.6; font-weight:600;">
            • <strong>남자 (119경기)</strong>: 평균 <strong>01:35 (94.9초)</strong><br>
            • <strong>여자 (101경기)</strong>: 평균 <strong>01:34 (93.5초)</strong><br>
            • 성별에 따른 진행 시간 차이는 <strong>1.4초 이내</strong>로 거의 동일하며, <strong>영법(배영 &gt; 접영·평영 &gt; 자유형)</strong>과 <strong>연령대(1~3그룹 &gt; 4~7그룹)</strong>가 경기 시간을 좌우하는 핵심 변수입니다.
          </p>
        </div>
      </div>

      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="width: 120px; text-align:center;">성별</th>
              <th style="width: 100px; text-align:center;">개인전 경기 수</th>
              <th style="width: 160px; text-align:center;">총 소요시간</th>
              <th style="width: 140px; text-align:center;">평균 소요시간 (분:초)</th>
              <th style="width: 110px; text-align:center;">평균 (초)</th>
              <th style="min-width: 240px; text-align:left;">비고</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align:center; font-weight:700; color:#334155;">남자</td>
              <td style="text-align:center; font-weight:800;">119경기</td>
              <td style="text-align:center; font-weight:700;">3시간 08분 15초 (11,295초)</td>
              <td style="text-align:center; font-weight:900; color:#0284c7;">01:35</td>
              <td style="text-align:center; font-weight:800;">94.9초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">저학년(2·3그룹) 출전 비중이 소폭 높아 1.4초 차이 발생</td>
            </tr>
            <tr>
              <td style="text-align:center; font-weight:700; color:#334155;">여자</td>
              <td style="text-align:center; font-weight:800;">101경기</td>
              <td style="text-align:center; font-weight:700;">2시간 37분 28초 (9,448초)</td>
              <td style="text-align:center; font-weight:900; color:#db2777;">01:34</td>
              <td style="text-align:center; font-weight:800;">93.5초</td>
              <td style="text-align:left; font-size:12.5px; color:#334155;">오후 자유형 연속 구간(#204~#226) 평균 79.8초로 빠른 진행</td>
            </tr>
            <tr style="background:#f8fafc; font-weight:900;">
              <td style="text-align:center; color:#0f172a;">개인전 전체</td>
              <td style="text-align:center; color:#0f172a;">220경기</td>
              <td style="text-align:center; color:#0f172a;">5시간 45분 43초 (20,743초)</td>
              <td style="text-align:center; color:#0f172a;">01:34</td>
              <td style="text-align:center; color:#0f172a;">94.3초</td>
              <td style="text-align:left; font-size:12.5px; color:#475569;">성별 차이 거의 없음 (영법 및 연령대 그룹이 핵심 변수)</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  `;
}


// ==========================================================================
//  TAB 3: 결과 분석 (학생부 843건 · 성인부 492건 공식 기록지 100% 통합 분석)
// 공통 5대 섹션:
//   1. 팀별 점수 및 메달·우승 집계 (경기 진행 재생 가로막대그래프 + 집계표)
//   2. 우리팀 대회 결과 종합 요약 & 입상 명예의 전당
//   3. 우리팀 종목별 상세 성적표
//   4. 영법별 · 연령대 그룹별 1위 기록 추이 꺾은선 그래프
//   5. 공식 기록지 전체 데이터 조회 및 상세분석
// ==========================================================================
let ourTeamResultFilterMode = "all"; // 학생부: 'all' | 'scoring' | 'medal'
let adultPodiumFilterMode = "medal"; // 성인부 명예의전당: 'medal' | 'all' | '거제몽꾸' | '거제야르'
let adultOurTableFilterMode = "all"; // 성인부 우리팀 성적표: 'all' | '거제몽꾸' | '거제야르' | 'scoring' | 'medal'

let rawSheetStrokeFilter = "all";
let rawSheetGroupFilter = "all";
let rawSheetTeamFilter = "all";
let rawSheetRankFilter = "all";
let rawSheetSearchQuery = "";

let ourTeamRecordSortMode = "default";  // 'default' | 'record_asc' | 'record_desc'
let rawSheetRecordSortMode = "default"; // 'default' | 'record_asc' | 'record_desc'
let adultResRecordSortMode = "default"; // 'default' | 'record_asc' | 'record_desc'

function cycleRecordSortMode(mode) {
  if (mode === "default") return "record_asc";
  if (mode === "record_asc") return "record_desc";
  return "default";
}

function getRecordSortHeaderLabel(baseLabel, mode) {
  if (mode === "record_asc") return `${baseLabel} ▲`;
  if (mode === "record_desc") return `${baseLabel} ▼`;
  return `${baseLabel} ↕`;
}

function getSortableRecordSecForSheetRow(row) {
  if (!row) return null;
  const rStr = String(row.rank ?? "").trim();
  if (rStr === "실격" || rStr === "불참") return null;
  if (isAdultNoteExcludedFromRanking(row.note, row.record)) return null;
  const sec = parseRecordToSeconds(row.record) ?? parseAdultRecordInputToSeconds(row.record);
  return (sec !== null && sec > 0) ? sec : null;
}

function sortRowsByRecordMode(rows, mode, getSecFn) {
  if (!mode || mode === "default") return rows;
  const cloned = [...rows];
  cloned.sort((a, b) => {
    const sA = getSecFn(a);
    const sB = getSecFn(b);
    const validA = sA !== null && Number.isFinite(sA) && sA > 0;
    const validB = sB !== null && Number.isFinite(sB) && sB > 0;
    if (validA && !validB) return -1;
    if (!validA && validB) return 1;
    if (!validA && !validB) {
      return (a.raceIndex || 0) - (b.raceIndex || 0) || (a.lane || 0) - (b.lane || 0);
    }
    const diff = mode === "record_asc" ? (sA - sB) : (sB - sA);
    if (Math.abs(diff) > 1e-6) return diff;
    return (a.raceIndex || 0) - (b.raceIndex || 0) || (a.lane || 0) - (b.lane || 0);
  });
  return cloned;
}

// 현재 표시된 테이블 내 유효 기록 기준 동적 랭킹(등수*) 계산 (동률 공동 순위 반영)
function computeDisplayedTableRankMap(rows, getSecFn) {
  const rankMap = new Map();
  if (!Array.isArray(rows) || rows.length === 0) return rankMap;

  const validEntries = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const sec = getSecFn(r);
    if (sec !== null && Number.isFinite(sec) && sec > 0) {
      validEntries.push({ row: r, sec });
    }
  }

  validEntries.sort((a, b) => a.sec - b.sec);

  let prevSec = null;
  let prevRank = 0;
  for (let idx = 0; idx < validEntries.length; idx++) {
    const { row, sec } = validEntries[idx];
    const rank = (prevSec !== null && Math.abs(sec - prevSec) <= 1e-6)
      ? prevRank
      : (idx + 1);
    rankMap.set(row, rank);
    prevSec = sec;
    prevRank = rank;
  }

  return rankMap;
}

const OUR_TEAM_COLUMNS = [
  { key: "matchNo", label: "경기번호", width: "74px", align: "center" },
  { key: "stroke",  label: "종목",     width: "110px", align: "center" },
  { key: "gender",  label: "성별",     width: "58px", align: "center" },
  { key: "group",   label: "그룹",     width: "68px", align: "center" },
  { key: "lane",    label: "레인",     width: "54px", align: "center" },
  { key: "name",    label: "이름",     width: "155px", align: "left" },
  { key: "team",    label: "소속팀",   width: "105px", align: "center" },
  { key: "record",  label: "기록",     width: "96px", align: "center" },
  { key: "rank",    label: "등수",     width: "60px", align: "center" },
  { key: "points",  label: "점수",     width: "58px", align: "center" },
  { key: "note",    label: "비고",     width: "180px", align: "left" }
];

let visibleOurTeamCols = new Set(OUR_TEAM_COLUMNS.map(c => c.key));

const DEFAULT_COMPACT_RAW_COLS = ["stroke", "group", "name", "team", "record", "rank"];

const RAW_SHEET_COLUMNS = [
  { key: "matchNo", label: "경기번호", width: "74px", align: "center" },
  { key: "stroke",  label: "종목",     width: "110px", align: "center" },
  { key: "gender",  label: "성별",     width: "58px", align: "center" },
  { key: "group",   label: "그룹",     width: "68px", align: "center" },
  { key: "lane",    label: "레인",     width: "54px", align: "center" },
  { key: "name",    label: "이름",     width: "150px", align: "left" },
  { key: "team",    label: "소속팀",   width: "135px", align: "center" },
  { key: "record",  label: "기록",     width: "96px", align: "center" },
  { key: "rank",    label: "등수",     width: "60px", align: "center" },
  { key: "points",  label: "점수",     width: "58px", align: "center" },
  { key: "note",    label: "비고",     width: "150px", align: "left" }
];

let visibleRawSheetCols = new Set(DEFAULT_COMPACT_RAW_COLS);

// 종목 단축모드 토글 상태 (기본값 true: '종목*' 3글자 이내 축약 / false: '종목' 전체 표기)
let isStrokeShortMode = true;

function formatStrokeTableLabel(fullLabel, isShortMode) {
  const s = String(fullLabel || "").trim();
  if (!s) return "-";
  if (!isShortMode) return s;
  if (s.includes("혼성") && s.includes("핀")) return "혼성핀";
  if (s.includes("혼계영")) return "혼계영";
  if (s.includes("계영")) return "계영";
  if (s.includes("핀접")) return "핀접영";
  if (s.includes("핀자")) return "핀자유";
  if (s.includes("자유")) return "자유형";
  if (s.includes("배영")) return "배영";
  if (s.includes("평영")) return "평영";
  if (s.includes("접영")) return "접영";
  const stripped = s.replace(/\s*\d+m.*$/i, "").trim();
  return Array.from(stripped).slice(0, 3).join("");
}

function chunkBy4CharsHtml(str) {
  const chars = Array.from(String(str ?? "").trim());
  if (chars.length === 0) return "";
  if (chars.length <= 4) return escapeHtml(chars.join(""));
  const parts = [];
  for (let i = 0; i < chars.length; i += 4) {
    parts.push(escapeHtml(chars.slice(i, i + 4).join("")));
  }
  return parts.join("<br>");
}

function formatTableSwimmerNameHtml(rawName, isRelay = false) {
  const raw = String(rawName ?? "").trim();
  if (!raw) return "-";
  if (isRelay || raw.includes(",")) {
    if (raw.includes(",")) {
      const tokens = raw.split(",").map(t => t.trim()).filter(Boolean);
      return tokens.map(t => chunkBy4CharsHtml(t)).join(",<br>");
    }
    return chunkBy4CharsHtml(raw);
  }
  return chunkBy4CharsHtml(raw);
}

// 학생부 경기번호 진행에 따른 점수 변화 재생(Playback) 상태
const STUDENT_TOTAL_RACES = STUDENT_RACES_DATA.length; // 232경기
const HBAR_ROW_STRIDE = 36; // 29px row height + 7px vertical gap
const STUDENT_MS_PER_RACE = 82; // 60fps 연속 보간 재생 속도 (경기당 82ms)
let studentPlaybackRaceIndex = STUDENT_TOTAL_RACES;
let studentPlaybackProgress = STUDENT_TOTAL_RACES;
let studentPlaybackRafId = null;
let studentPlaybackLastTs = 0;
let isStudentPlaybackRunning = false;
let studentStandingsByRaceCache = null;

function parseRecordToSeconds(recordStr) {
  const s = String(recordStr || "").trim();
  if (!s || s === "99'99\"99" || s === "88'88\"88") return null;
  const m = s.match(/^(\d{2})'(\d{2})"(\d{2})$/);
  if (!m) return null;
  const mins = parseInt(m[1], 10);
  const secs = parseInt(m[2], 10);
  const hundredths = parseInt(m[3], 10);
  return mins * 60 + secs + hundredths / 100;
}

function buildOurTeamFullEntriesWithResults() {
  return VERIFIED_SHEET_RESULTS.filter(r => r.team === "거제야르").map(r => ({
    raceIndex: r.raceIndex,
    matchNo: r.matchNo,
    isRelay: Boolean(r.isRelay),
    stroke: r.stroke,
    distance: "50m",
    gender: r.gender === "여자" ? "여" : "남",
    group: r.group,
    lane: r.lane,
    name: r.name,
    team: r.team,
    isVerified: true,
    record: r.record,
    rank: r.rank,
    points: r.points,
    note: r.note || ""
  }));
}

function buildAdultOurTeamFullEntriesWithResults() {
  return ADULT_VERIFIED_SHEET_RESULTS.filter(r => OUR_TEAMS.has(r.team)).map(r => ({
    raceIndex: r.raceIndex,
    matchNo: r.matchNo,
    isRelay: Boolean(r.isRelay),
    stroke: r.stroke,
    distance: r.isRelay ? "" : "50m",
    gender: r.gender === "여자" ? "여" : (r.gender === "남자" ? "남" : "혼성"),
    group: r.group,
    lane: r.lane,
    name: r.name,
    team: r.team,
    isVerified: true,
    record: r.record,
    rank: r.rank,
    points: r.points,
    note: r.note || ""
  }));
}

/**
 * 학생부 참가 클럽별 득점 및 메달 집계 ('개인' 자격 참가자 제외, maxRaceIndex 기준)
 */
function buildClubStandingsFromVerifiedSheets(maxRaceIndex = STUDENT_TOTAL_RACES) {
  const stuDivData = getDivisionData("student");
  const map = new Map();

  for (const t of stuDivData.teams) {
    const cleanTeam = t.team.replace("(중등)", "").trim();
    if (cleanTeam === "개인") continue;
    if (!map.has(cleanTeam)) {
      map.set(cleanTeam, {
        team: cleanTeam,
        isOurTeam: cleanTeam === "거제야르",
        expectedPoints: t.expectedPoints || 0,
        entries: 0,
        completed: 0,
        gold: 0,
        silver: 0,
        bronze: 0,
        rank4to6: 0,
        top6Total: 0,
        indivWins: 0,
        relayWins: 0,
        indivPoints: 0,
        relayPoints: 0,
        totalPoints: 0
      });
    }
  }

  for (const r of VERIFIED_SHEET_RESULTS) {
    if ((r.raceIndex || 1) > maxRaceIndex) continue;
    const cleanTeam = r.team.replace("(중등)", "").trim();
    if (cleanTeam === "개인") continue;

    if (!map.has(cleanTeam)) {
      map.set(cleanTeam, {
        team: cleanTeam,
        isOurTeam: cleanTeam === "거제야르",
        expectedPoints: 0,
        entries: 0,
        completed: 0,
        gold: 0,
        silver: 0,
        bronze: 0,
        rank4to6: 0,
        top6Total: 0,
        indivWins: 0,
        relayWins: 0,
        indivPoints: 0,
        relayPoints: 0,
        totalPoints: 0
      });
    }
    const st = map.get(cleanTeam);
    st.entries++;
    if (!String(r.rank).includes("불참") && !String(r.rank).includes("실격")) {
      st.completed++;
    }
    if (r.rank === "1") {
      st.gold++;
      if (r.isRelay) st.relayWins++;
      else st.indivWins++;
    } else if (r.rank === "2") {
      st.silver++;
    } else if (r.rank === "3") {
      st.bronze++;
    } else if (["4", "5", "6"].includes(r.rank)) {
      st.rank4to6++;
    }

    if (["1", "2", "3", "4", "5", "6"].includes(r.rank)) {
      st.top6Total++;
    }
    st.totalPoints += r.points;
    if (r.isRelay) st.relayPoints += r.points;
    else st.indivPoints += r.points;
  }

  return [...map.values()].sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.gold !== a.gold) return b.gold - a.gold;
    if (b.silver !== a.silver) return b.silver - a.silver;
    if (b.bronze !== a.bronze) return b.bronze - a.bronze;
    if (b.top6Total !== a.top6Total) return b.top6Total - a.top6Total;
    return b.expectedPoints - a.expectedPoints;
  });
}

function getStudentStandingsAtRace(raceIdx) {
  if (!studentStandingsByRaceCache) {
    studentStandingsByRaceCache = new Map();
  }
  const clamped = Math.max(0, Math.min(STUDENT_TOTAL_RACES, Math.floor(Number(raceIdx) || 0)));
  if (!studentStandingsByRaceCache.has(clamped)) {
    studentStandingsByRaceCache.set(clamped, buildClubStandingsFromVerifiedSheets(clamped));
  }
  return studentStandingsByRaceCache.get(clamped);
}

function getStudentFinalMaxInfo() {
  const finalStandings = getStudentStandingsAtRace(STUDENT_TOTAL_RACES);
  let maxPts = 1;
  let topClub = "";
  for (const c of finalStandings) {
    if (c.totalPoints > maxPts) {
      maxPts = c.totalPoints;
      topClub = c.team;
    }
  }
  return { maxPts, topClub };
}

function buildInterpolatedStandings(standings0, standings1, alpha) {
  const t = Math.max(0, Math.min(1, Number(alpha) || 0));
  const smoothT = t * t * (3 - 2 * t);
  const blendT = 0.35 * smoothT + 0.65 * t;

  const map1 = new Map(standings1.map(c => [c.team, c]));
  const combined = standings0.map(c0 => {
    const c1 = map1.get(c0.team) || c0;
    const interpPoints = c0.totalPoints + (c1.totalPoints - c0.totalPoints) * blendT;
    const interpGold = c0.gold + (c1.gold - c0.gold) * blendT;
    const interpSilver = c0.silver + (c1.silver - c0.silver) * blendT;
    const interpBronze = c0.bronze + (c1.bronze - c0.bronze) * blendT;
    const interpTop6 = c0.top6Total + (c1.top6Total - c0.top6Total) * blendT;
    return {
      ...c0,
      interpPoints,
      interpGold,
      interpSilver,
      interpBronze,
      interpTop6,
      displayPoints: Math.round(interpPoints)
    };
  });

  combined.sort((a, b) => {
    if (Math.abs(b.interpPoints - a.interpPoints) > 1e-4) return b.interpPoints - a.interpPoints;
    if (Math.abs(b.interpGold - a.interpGold) > 1e-4) return b.interpGold - a.interpGold;
    if (Math.abs(b.interpSilver - a.interpSilver) > 1e-4) return b.interpSilver - a.interpSilver;
    if (Math.abs(b.interpBronze - a.interpBronze) > 1e-4) return b.interpBronze - a.interpBronze;
    if (Math.abs(b.interpTop6 - a.interpTop6) > 1e-4) return b.interpTop6 - a.interpTop6;
    if (b.expectedPoints !== a.expectedPoints) return b.expectedPoints - a.expectedPoints;
    return a.team.localeCompare(b.team, "ko");
  });

  return combined;
}

function getStudentPlaybackRaceLabel(raceIdx) {
  const idx = Math.max(0, Math.min(STUDENT_TOTAL_RACES, Math.floor(Number(raceIdx) ?? STUDENT_TOTAL_RACES)));
  if (idx === 0) {
    return `경기 시작 전 · 초기 상태 (0 / ${STUDENT_TOTAL_RACES}경기)`;
  }
  const race = STUDENT_RACES_DATA[idx - 1];
  if (!race) return `전체 완료 (${STUDENT_TOTAL_RACES} / ${STUDENT_TOTAL_RACES}경기)`;
  const shortTitle = String(race.title || "").replace(/^학생부\s*/, "");
  return `경기 #${race.primary_match_no} · ${shortTitle} (${idx} / ${STUDENT_TOTAL_RACES})`;
}

function updateStudentPlaybackControlsDOM() {
  const playBtn = document.getElementById("btnStudentPlaybackToggle");
  const prevBtn = document.getElementById("btnStudentPlaybackPrev");
  const nextBtn = document.getElementById("btnStudentPlaybackNext");
  const slider = document.getElementById("studentPlaybackSlider");
  const infoEl = document.getElementById("studentPlaybackMatchInfo");

  if (playBtn) {
    playBtn.classList.toggle("is-playing", isStudentPlaybackRunning);
    playBtn.innerHTML = isStudentPlaybackRunning ? "⏸ 일시정지" : "▶ 재생";
  }
  if (prevBtn) {
    prevBtn.disabled = studentPlaybackRaceIndex <= 0;
  }
  if (nextBtn) {
    nextBtn.disabled = studentPlaybackRaceIndex >= STUDENT_TOTAL_RACES;
  }
  if (slider && Number(slider.value) !== studentPlaybackRaceIndex) {
    slider.value = String(studentPlaybackRaceIndex);
  }
  if (infoEl) {
    infoEl.textContent = getStudentPlaybackRaceLabel(studentPlaybackRaceIndex);
  }
}

function stopStudentPlayback() {
  if (studentPlaybackRafId) {
    cancelAnimationFrame(studentPlaybackRafId);
    studentPlaybackRafId = null;
  }
  isStudentPlaybackRunning = false;
  const hbarBox = document.getElementById("studentTeamScoreHBarContainer");
  if (hbarBox) hbarBox.classList.remove("is-raf-playing");
  updateStudentPlaybackControlsDOM();
}

function startStudentPlayback() {
  if (studentPlaybackRafId) {
    cancelAnimationFrame(studentPlaybackRafId);
    studentPlaybackRafId = null;
  }
  if (studentPlaybackProgress >= STUDENT_TOTAL_RACES - 0.001) {
    studentPlaybackProgress = 0;
    studentPlaybackRaceIndex = 0;
  }
  isStudentPlaybackRunning = true;
  studentPlaybackLastTs = performance.now();

  const hbarBox = document.getElementById("studentTeamScoreHBarContainer");
  if (hbarBox) hbarBox.classList.add("is-raf-playing");

  updateStudentHBarChartSmooth(studentPlaybackProgress);
  renderStudentMedalTableAtRace(studentPlaybackRaceIndex);
  updateStudentPlaybackControlsDOM();

  const stepFrame = (now) => {
    if (!isStudentPlaybackRunning) return;
    const dt = Math.min(64, Math.max(0, now - studentPlaybackLastTs));
    studentPlaybackLastTs = now;

    studentPlaybackProgress = Math.min(
      STUDENT_TOTAL_RACES,
      studentPlaybackProgress + dt / STUDENT_MS_PER_RACE
    );

    const nextIntIdx = Math.floor(studentPlaybackProgress + 1e-6);
    const indexChanged = nextIntIdx !== studentPlaybackRaceIndex;
    studentPlaybackRaceIndex = nextIntIdx;

    updateStudentHBarChartSmooth(studentPlaybackProgress);
    if (indexChanged) {
      renderStudentMedalTableAtRace(studentPlaybackRaceIndex);
      updateStudentPlaybackControlsDOM();
    }

    if (studentPlaybackProgress < STUDENT_TOTAL_RACES - 1e-6) {
      studentPlaybackRafId = requestAnimationFrame(stepFrame);
    } else {
      studentPlaybackProgress = STUDENT_TOTAL_RACES;
      studentPlaybackRaceIndex = STUDENT_TOTAL_RACES;
      updateStudentHBarChartSmooth(STUDENT_TOTAL_RACES);
      renderStudentMedalTableAtRace(STUDENT_TOTAL_RACES);
      stopStudentPlayback();
    }
  };

  studentPlaybackRafId = requestAnimationFrame(stepFrame);
}

function updateStudentHBarChartSmooth(progressVal) {
  const hbarBox = document.getElementById("studentTeamScoreHBarContainer");
  if (!hbarBox) return;

  const { maxPts: finalMaxPts, topClub } = getStudentFinalMaxInfo();

  const scaleEl = document.getElementById("studentHBarScaleTicks");
  if (scaleEl && scaleEl.dataset.maxPts !== String(finalMaxPts)) {
    scaleEl.dataset.maxPts = String(finalMaxPts);
    const p25 = Math.round(finalMaxPts * 0.25);
    const p50 = Math.round(finalMaxPts * 0.5);
    const p75 = Math.round(finalMaxPts * 0.75);
    scaleEl.innerHTML = `
      <span class="adult-hbar-scale-tick is-start">0점</span>
      <span class="adult-hbar-scale-tick" style="left:25%;">${p25}점</span>
      <span class="adult-hbar-scale-tick" style="left:50%;">${p50}점</span>
      <span class="adult-hbar-scale-tick" style="left:75%;">${p75}점</span>
      <span class="adult-hbar-scale-tick is-end">최종 최대 ${finalMaxPts}점 (${escapeHtml(topClub)})</span>
    `;
  }

  const maxLabelEl = document.getElementById("studentHBarScaleMaxLabel");
  if (maxLabelEl) {
    maxLabelEl.textContent = `최대 ${finalMaxPts}점`;
  }

  const r0 = Math.max(0, Math.min(STUDENT_TOTAL_RACES, Math.floor(progressVal)));
  const r1 = Math.min(STUDENT_TOTAL_RACES, r0 + 1);
  const alpha = progressVal - r0;

  const standings0 = getStudentStandingsAtRace(r0);
  const standings1 = r1 === r0 ? standings0 : getStudentStandingsAtRace(r1);
  const displayStandings = buildInterpolatedStandings(standings0, standings1, alpha);

  const totalHeight = Math.max(0, displayStandings.length * HBAR_ROW_STRIDE - 7);
  hbarBox.style.height = `${totalHeight}px`;

  const existingRows = hbarBox.querySelectorAll(".adult-hbar-row[data-student-vbar-team]");
  if (existingRows.length !== displayStandings.length) {
    hbarBox.innerHTML = displayStandings.map((c, idx) => {
      const rowHighlight = c.isOurTeam ? "background:#fff7ed; border:1px solid #fdba74;" : "";
      const barColorCls = c.isOurTeam ? "is-our-orange" : "is-blue";
      return `
        <div class="adult-hbar-row" style="${rowHighlight} transform:translate3d(0, ${idx * HBAR_ROW_STRIDE}px, 0);" data-student-vbar-team="${escapeHtml(c.team)}">
          <span class="adult-hbar-team" data-role="team-label" style="color:${c.isOurTeam ? "#c2410c" : "#0f172a"};"></span>
          <div class="adult-hbar-track">
            <div class="adult-hbar-fill ${barColorCls}" data-role="bar-fill" style="width:0%;"></div>
          </div>
          <span class="adult-hbar-score" data-role="score-label" style="color:${c.isOurTeam ? "#c2410c" : "#0f172a"};">0점</span>
        </div>
      `;
    }).join("");
  }

  const rowMap = new Map();
  hbarBox.querySelectorAll(".adult-hbar-row[data-student-vbar-team]").forEach(el => {
    rowMap.set(el.dataset.studentVbarTeam, el);
  });

  displayStandings.forEach((c, idx) => {
    const rowEl = rowMap.get(c.team);
    if (!rowEl) return;

    const widthPct = c.interpPoints > 0
      ? Math.min(100, Math.max(0.35, (c.interpPoints / finalMaxPts) * 100))
      : 0;
    const barColorCls = c.isOurTeam ? "is-our-orange" : "is-blue";

    rowEl.style.transform = `translate3d(0, ${idx * HBAR_ROW_STRIDE}px, 0)`;
    rowEl.classList.toggle("is-active-filter", rawSheetTeamFilter === c.team);

    const teamLabelEl = rowEl.querySelector('[data-role="team-label"]');
    if (teamLabelEl) {
      teamLabelEl.textContent = `${idx + 1}. ${c.isOurTeam ?"" : ""}${c.team}`;
    }

    const fillEl = rowEl.querySelector('[data-role="bar-fill"]');
    if (fillEl) {
      fillEl.className = `adult-hbar-fill ${barColorCls}`;
      fillEl.style.width = `${widthPct.toFixed(3)}%`;
    }

    const scoreEl = rowEl.querySelector('[data-role="score-label"]');
    if (scoreEl) {
      scoreEl.textContent = `${c.displayPoints}점`;
    }
  });
}

function renderStudentMedalTableAtRace(raceIdx) {
  const medalTbody = document.getElementById("studentTeamMedalTableBody");
  if (!medalTbody) return;
  const clubStandings = getStudentStandingsAtRace(raceIdx);

  medalTbody.innerHTML = clubStandings.map((c, idx) => {
    const rowCls = c.isOurTeam ? "team-power-row row-team-yareu" : "team-power-row";
    const teamTextColor = c.team === "거제몽꾸" ? "#c2410c" : c.team === "거제야르" ? "#0369a1" : "#334155";

    return `
      <tr class="${rowCls}" data-student-vbar-team="${escapeHtml(c.team)}">
        <td style="text-align:center; font-weight:800; color:${c.isOurTeam ? "#0284c7" : "#475569"}; font-variant-numeric:tabular-nums;">${idx + 1}</td>
        <td style="text-align:left; font-weight:${c.isOurTeam ? "900" : "700"}; color:${teamTextColor};">${escapeHtml(c.team)}</td>
        <td style="text-align:center; font-weight:800; color:${c.gold > 0 ? "#b45309" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.gold}</td>
        <td style="text-align:center; font-weight:800; color:${c.silver > 0 ? "#334155" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.silver}</td>
        <td style="text-align:center; font-weight:800; color:${c.bronze > 0 ? "#9a3412" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.bronze}</td>
        <td style="text-align:center; font-weight:700; color:${c.rank4to6 > 0 ? "#0284c7" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.rank4to6}</td>
        <td style="text-align:center; font-weight:800; color:${c.indivWins > 0 ? "#0f172a" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.indivWins}</td>
        <td style="text-align:center; font-weight:800; color:${c.relayWins > 0 ? "#7c3aed" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.relayWins}</td>
        <td style="text-align:center; font-weight:800; color:#0284c7; font-variant-numeric:tabular-nums;">${c.indivPoints}</td>
        <td style="text-align:center; font-weight:800; color:#7c3aed; font-variant-numeric:tabular-nums;">${c.relayPoints}</td>
        <td style="text-align:center; font-weight:900; font-size:14px; color:${c.totalPoints > 0 ? "#0f172a" : "#94a3b8"}; font-variant-numeric:tabular-nums;">${c.totalPoints}</td>
      </tr>
    `;
  }).join("");
}

function renderStudentStandingsAndChartForCurrentStep() {
  studentPlaybackProgress = studentPlaybackRaceIndex;
  updateStudentHBarChartSmooth(studentPlaybackProgress);
  renderStudentMedalTableAtRace(studentPlaybackRaceIndex);
}

/**
 * 영법별 그룹별 1위 기록 꺾은선 그래프 생성 (학생부 4종목 / 성인부 6종목 공통)
 */
function renderStrokeFirstPlaceLineChartsHtml(divisionKey = "student") {
  const isAdult = divisionKey === "adult";
  const strokeConfigs = isAdult
    ? [
        { key: "핀접영",   title: "핀접영 50m — 그룹별 1위 기록",   accent: "#7c3aed", yMin: 20, yMax: 45, yTicks: [20, 25, 30, 35, 40, 45] },
        { key: "배영",     title: "배영 50m — 그룹별 1위 기록",     accent: "#16a34a", yMin: 25, yMax: 75, yTicks: [25, 35, 45, 55, 65, 75] },
        { key: "접영",     title: "접영 50m — 그룹별 1위 기록",     accent: "#e11d48", yMin: 25, yMax: 50, yTicks: [25, 30, 35, 40, 45, 50] },
        { key: "핀자유형", title: "핀자유형 50m — 그룹별 1위 기록", accent: "#0284c7", yMin: 20, yMax: 40, yTicks: [20, 25, 30, 35, 40] },
        { key: "평영",     title: "평영 50m — 그룹별 1위 기록",     accent: "#d97706", yMin: 30, yMax: 55, yTicks: [30, 35, 40, 45, 50, 55] },
        { key: "자유형",   title: "자유형 50m — 그룹별 1위 기록",   accent: "#2563eb", yMin: 20, yMax: 45, yTicks: [20, 25, 30, 35, 40, 45] }
      ]
    : [
        { key: "접영",   title: "접영 50m — 그룹별 1위 기록 (좌상)",   accent: "#e11d48", yMin: 25, yMax: 60, yTicks: [25, 30, 35, 40, 45, 50, 55, 60] },
        { key: "배영",   title: "배영 50m — 그룹별 1위 기록 (우상)",   accent: "#16a34a", yMin: 25, yMax: 60, yTicks: [25, 30, 35, 40, 45, 50, 55, 60] },
        { key: "평영",   title: "평영 50m — 그룹별 1위 기록 (좌하)",   accent: "#d97706", yMin: 30, yMax: 65, yTicks: [30, 35, 40, 45, 50, 55, 60, 65] },
        { key: "자유형", title: "자유형 50m — 그룹별 1위 기록 (우하)", accent: "#2563eb", yMin: 25, yMax: 55, yTicks: [25, 30, 35, 40, 45, 50, 55] }
      ];

  const groups = isAdult ? ADULT_GROUPS : STUDENT_GROUPS;
  const dataset = isAdult ? ADULT_VERIFIED_SHEET_RESULTS : VERIFIED_SHEET_RESULTS;

  const svgW = 460;
  const svgH = 215;
  const padL = 42;
  const padR = 20;
  const padT = 22;
  const padB = 30;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const getX = (grpIdx) => padL + (grpIdx / (groups.length - 1)) * plotW;

  return strokeConfigs.map(cfg => {
    const { yMin, yMax, yTicks } = cfg;
    const getY = (sec) => {
      const clamped = Math.max(yMin, Math.min(yMax, sec));
      return padT + plotH - ((clamped - yMin) / (yMax - yMin)) * plotH;
    };

    const malePoints = [];
    const femalePoints = [];

    groups.forEach((grp, idx) => {
      const mWinner = dataset.find(
        r => !r.isRelay && r.stroke === cfg.key && r.gender === "남자" && r.group === grp && r.rank === "1"
      );
      if (mWinner) {
        const sec = mWinner.sec ?? parseRecordToSeconds(mWinner.record);
        if (sec !== null) {
          malePoints.push({
            idx,
            grp,
            x: getX(idx),
            y: getY(sec),
            sec,
            winner: mWinner
          });
        }
      }

      const fWinner = dataset.find(
        r => !r.isRelay && r.stroke === cfg.key && r.gender === "여자" && r.group === grp && r.rank === "1"
      );
      if (fWinner) {
        const sec = fWinner.sec ?? parseRecordToSeconds(fWinner.record);
        if (sec !== null) {
          femalePoints.push({
            idx,
            grp,
            x: getX(idx),
            y: getY(sec),
            sec,
            winner: fWinner
          });
        }
      }
    });

    const gridSvg = yTicks.map(t => {
      const y = getY(t);
      return `
        <line x1="${padL}" y1="${y}" x2="${svgW - padR}" y2="${y}" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="${t === yMin ? "none" : "3,3"}" />
        <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10.5" font-weight="700" fill="#64748b">${t}s</text>
      `;
    }).join("");

    const xLabelsSvg = groups.map((g, idx) => {
      const x = getX(idx);
      return `
        <line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="#f1f5f9" stroke-width="1" />
        <text x="${x}" y="${svgH - 8}" text-anchor="middle" font-size="11" font-weight="800" fill="#334155">${g}</text>
      `;
    }).join("");

    const buildSeriesSvg = (pts, color, isFemale) => {
      if (pts.length === 0) return "";
      const polyPoints = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      const lineHtml = pts.length > 1
        ? `<polyline fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="${polyPoints}" />`
        : "";

      const nodesHtml = pts.map(p => {
        const isOur = OUR_TEAMS.has(p.winner.team);
        const rRadius = isOur ? 5.8 : 4.2;
        const fillCol = isOur ? "#eab308" : color;
        const strokeCol = isOur ? "#713f12" : "#ffffff";
        const labelOffsetY = isFemale ? -9 : 14;
        const labelText = `${p.sec.toFixed(2)}s`;
        const tooltip = `${p.grp} ${isFemale ? "여자" : "남자"} 1위: ${p.winner.name} (${p.winner.team}) — ${p.winner.record} (${p.sec.toFixed(2)}초)`;
        return `
          <g>
            <title>${escapeHtml(tooltip)}</title>
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${rRadius}" fill="${fillCol}" stroke="${strokeCol}" stroke-width="1.8" />
            <text x="${p.x.toFixed(1)}" y="${(p.y + labelOffsetY).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="${isOur ? "#b45309" : color}">${labelText}</text>
          </g>
        `;
      }).join("");

      return lineHtml + nodesHtml;
    };

    return `
      <div class="stroke-linechart-card">
        <div class="stroke-linechart-head">
          <h4 class="stroke-linechart-title">${escapeHtml(cfg.title)}</h4>
          <div class="stroke-linechart-legend">
            <span><i class="line-legend-dot" style="background:#0284c7;"></i>남자 1위</span>
            <span><i class="line-legend-dot" style="background:#ec4899;"></i>여자 1위</span>
            <span><i class="line-legend-dot" style="background:#eab308; border:1px solid #713f12;"></i>우리팀 1위</span>
          </div>
        </div>
        <div class="stroke-svg-wrap">
          <svg viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="${escapeHtml(cfg.title)}">
            ${gridSvg}
            ${xLabelsSvg}
            ${buildSeriesSvg(malePoints, "#0284c7", false)}
            ${buildSeriesSvg(femalePoints, "#ec4899", true)}
          </svg>
        </div>
      </div>
    `;
  }).join("");
}

function renderOurTeamResultRows() {
  const thead = document.getElementById("ourTeamResultTableHead");
  const tbody = document.getElementById("ourTeamResultTableBody");
  const countBadge = document.getElementById("ourTeamResultCountBadge");
  if (!tbody || !thead) return;

  const isAdult = currentDivision === "adult";
  const activeCols = OUR_TEAM_COLUMNS.filter(c => visibleOurTeamCols.has(c.key));

  thead.innerHTML = `
    <tr>
      ${activeCols.map(c => {
        if (c.key === "stroke") {
          const strokeHdr = isStrokeShortMode ? "종목*" : c.label;
          const w = isStrokeShortMode ? "64px" : c.width;
          return `<th class="th-clickable-stroke ${isStrokeShortMode ? "is-short-mode" : ""}" data-toggle-stroke-short="1" style="width:${w}; text-align:${c.align};" title="클릭하여 종목 단축모드(종목*) 토글">${escapeHtml(strokeHdr)}</th>`;
        }
        if (c.key === "record") {
          const isSorted = ourTeamRecordSortMode !== "default";
          const lbl = getRecordSortHeaderLabel(c.label, ourTeamRecordSortMode);
          return `<th class="th-sortable-record ${isSorted ? "is-sorted" : ""}" data-our-record-sort-th="1" style="width:${c.width}; text-align:${c.align};" title="클릭하여 기록순 정렬 (오름차순 ▲ / 내림차순 ▼ / 기본순)">${escapeHtml(lbl)}</th>`;
        }
        if (c.key === "rank" && ourTeamRecordSortMode !== "default") {
          return `<th class="th-dynamic-rank" style="width:${c.width}; text-align:${c.align};" title="기록 정렬 적용 중: 현재 표시된 테이블 내 랭킹을 표시합니다">등수*</th>`;
        }
        return `<th style="width:${c.width}; text-align:${c.align};">${escapeHtml(c.label)}</th>`;
      }).join("")}
    </tr>
  `;

  const allOurEntries = isAdult ? buildAdultOurTeamFullEntriesWithResults() : buildOurTeamFullEntriesWithResults();
  let filtered = allOurEntries;

  if (isAdult) {
    if (adultOurTableFilterMode === "거제몽꾸" || adultOurTableFilterMode === "거제야르") {
      filtered = allOurEntries.filter(item => item.team === adultOurTableFilterMode);
    } else if (adultOurTableFilterMode === "scoring") {
      filtered = allOurEntries.filter(item => item.points > 0);
    } else if (adultOurTableFilterMode === "medal") {
      filtered = allOurEntries.filter(item => ["1", "2", "3"].includes(String(item.rank)));
    }
    if (countBadge) {
      countBadge.textContent = `${filtered.length}건 표시 중 (우리팀 전체 87출전 · 거제몽꾸 65건 · 거제야르 22건 · 입상 53건)`;
    }
  } else {
    if (ourTeamResultFilterMode === "scoring") {
      filtered = allOurEntries.filter(item => item.points > 0);
    } else if (ourTeamResultFilterMode === "medal") {
      filtered = allOurEntries.filter(item => ["1", "2", "3"].includes(String(item.rank)));
    }
    if (countBadge) {
      countBadge.textContent = `${filtered.length}건 표시 중 (거제야르 전체 53출전 100% 확인 완료 · 입상 12건 · 메달 5건)`;
    }
  }

  filtered = sortRowsByRecordMode(filtered, ourTeamRecordSortMode, getSortableRecordSecForSheetRow);
  const ourTableRankMap = ourTeamRecordSortMode !== "default"
    ? computeDisplayedTableRankMap(filtered, getSortableRecordSecForSheetRow)
    : null;

  if (activeCols.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td style="text-align:center; padding:32px 16px; color:#64748b; font-weight:600;">
          표시할 열(항목)을 최소 1개 이상 선택해 주세요.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map((item) => {
    const isScoring = item.points > 0;
    const rowBg = item.team === "거제몽꾸"
      ? (isScoring ? "background:#fff7ed;" : "")
      : (isScoring ? "background:#f0f9ff;" : "");

    const recordDisplay = (item.record === "99'99\"99" || item.record === "88'88\"88")
      ? `<span style="color:#94a3b8; font-size:12px;">${escapeHtml(item.record)}</span>`
      : `<strong style="color:#0f172a; font-variant-numeric:tabular-nums;">${escapeHtml(item.record)}</strong>`;

    const rawStrokeLabel = item.isRelay ? item.stroke : `${item.stroke} ${item.distance}`;
    const strokeLabel = formatStrokeTableLabel(rawStrokeLabel, isStrokeShortMode);

    const rawRankStr = String(item.rank ?? "").trim().replace("위", "");
    const isNumericRank = /^\d+$/.test(rawRankStr);
    const displayRankStr = ourTableRankMap
      ? (ourTableRankMap.has(item) ? String(ourTableRankMap.get(item)) : "")
      : rawRankStr;
    const isDisplayNumericRank = /^\d+$/.test(displayRankStr);
    const rankNumHtml = isDisplayNumericRank
      ? `<span style="font-weight:${Number(displayRankStr) <= 6 ? "900" : "700"}; color:${
          displayRankStr === "1" ? "#b45309" : displayRankStr === "2" ? "#334155" : displayRankStr === "3" ? "#9a3412" : Number(displayRankStr) <= 6 ? "#0284c7" : "#475569"
        }; font-variant-numeric:tabular-nums;">${displayRankStr}</span>`
      : `<span style="color:#cbd5e1;">-</span>`;

    const pointsHtml = `<span style="font-weight:${item.points > 0 ? "900" : "600"}; color:${item.points > 0 ? "#1d4ed8" : "#94a3b8"}; font-variant-numeric:tabular-nums;">${item.points}</span>`;

    const noteParts = [];
    if (!isNumericRank && rawRankStr) noteParts.push(rawRankStr);
    if (item.note) noteParts.push(item.note);
    const noteText = noteParts.join(" · ");

    const teamColor = item.team === "거제몽꾸"
      ? "#c2410c"
      : item.team === "거제야르"
        ? "#0369a1"
        : "#334155";
    const groupNumOnly = String(item.group || "").replace(/[^0-9]/g, "") || "-";

    const cellMap = {
      matchNo: `<td style="text-align:center; font-weight:800; color:#0284c7; font-variant-numeric:tabular-nums;">#${escapeHtml(item.matchNo)}</td>`,
      stroke:  `<td style="text-align:center; font-weight:700; color:#334155; white-space:nowrap;">${escapeHtml(strokeLabel)}</td>`,
      gender:  `<td style="text-align:center; font-weight:700; color:#334155;">${escapeHtml(item.gender)}</td>`,
      group:   `<td style="text-align:center; font-weight:700; color:#334155; font-variant-numeric:tabular-nums;">${escapeHtml(groupNumOnly)}</td>`,
      lane:    `<td style="text-align:center; font-weight:800; color:#334155; font-variant-numeric:tabular-nums;">${item.lane}</td>`,
      name:    `<td class="td-swimmer-name" style="text-align:left; font-weight:800; color:#0f172a;">${formatTableSwimmerNameHtml(item.name, item.isRelay)}</td>`,
      team:    `<td style="text-align:center; font-weight:900; color:${teamColor};">${escapeHtml(item.team)}</td>`,
      record:  `<td style="text-align:center;">${recordDisplay}</td>`,
      rank:    `<td style="text-align:center;">${rankNumHtml}</td>`,
      points:  `<td style="text-align:center;">${pointsHtml}</td>`,
      note:    `<td style="text-align:left; font-size:12px; color:${item.rank === "실격" ? "#be123c" : "#475569"}; font-weight:${isScoring || item.rank === "실격" ? "700" : "500"};">${escapeHtml(noteText || "-")}</td>`
    };

    return `
      <tr style="${rowBg}" data-row-stroke="${escapeHtml(item.stroke)}" data-row-match="${escapeHtml(item.matchNo)}">
        ${activeCols.map(c => cellMap[c.key]).join("")}
      </tr>
    `;
  }).join("");
}

function renderAllVerifiedSheetRows() {
  const thead = document.getElementById("verifiedSheetTableHead");
  const tbody = document.getElementById("verifiedSheetTableBody");
  const titleEl = document.getElementById("verifiedSheetTableTitle");
  if (!tbody || !thead) return;

  const activeCols = RAW_SHEET_COLUMNS.filter(c => visibleRawSheetCols.has(c.key));

  thead.innerHTML = `
    <tr>
      ${activeCols.map(c => {
        if (c.key === "stroke") {
          const strokeHdr = isStrokeShortMode ? "종목*" : c.label;
          const w = isStrokeShortMode ? "64px" : c.width;
          return `<th class="th-clickable-stroke ${isStrokeShortMode ? "is-short-mode" : ""}" data-toggle-stroke-short="1" style="width:${w}; text-align:${c.align};" title="클릭하여 종목 단축모드(종목*) 토글">${escapeHtml(strokeHdr)}</th>`;
        }
        if (c.key === "record") {
          const isSorted = rawSheetRecordSortMode !== "default";
          const lbl = getRecordSortHeaderLabel(c.label, rawSheetRecordSortMode);
          return `<th class="th-sortable-record ${isSorted ? "is-sorted" : ""}" data-raw-record-sort-th="1" style="width:${c.width}; text-align:${c.align};" title="클릭하여 기록순 정렬 (오름차순 ▲ / 내림차순 ▼ / 기본순)">${escapeHtml(lbl)}</th>`;
        }
        if (c.key === "rank" && rawSheetRecordSortMode !== "default") {
          return `<th class="th-dynamic-rank" style="width:${c.width}; text-align:${c.align};" title="기록 정렬 적용 중: 현재 표시된 테이블 내 랭킹을 표시합니다">등수*</th>`;
        }
        return `<th style="width:${c.width}; text-align:${c.align};">${escapeHtml(c.label)}</th>`;
      }).join("")}
    </tr>
  `;

  const rawSortSel = document.getElementById("rawSheetSortSelect");
  if (rawSortSel && rawSortSel.value !== rawSheetRecordSortMode) {
    rawSortSel.value = rawSheetRecordSortMode;
  }

  let list = [...VERIFIED_SHEET_RESULTS];

  if (rawSheetStrokeFilter !== "all") {
    list = list.filter(r => r.stroke === rawSheetStrokeFilter);
  }
  if (rawSheetGroupFilter !== "all") {
    list = list.filter(r => `${r.gender} ${r.group}` === rawSheetGroupFilter);
  }
  if (rawSheetTeamFilter !== "all") {
    list = list.filter(r => r.team.replace("(중등)", "").trim() === rawSheetTeamFilter);
  }
  if (rawSheetRankFilter === "top6") {
    list = list.filter(r => ["1", "2", "3", "4", "5", "6"].includes(r.rank));
  } else if (rawSheetRankFilter === "medal") {
    list = list.filter(r => ["1", "2", "3"].includes(r.rank));
  } else if (rawSheetRankFilter === "dq_dns") {
    list = list.filter(r => r.rank === "실격" || r.rank === "불참");
  }

  if (rawSheetSearchQuery.trim() !== "") {
    const q = rawSheetSearchQuery.trim().toLowerCase();
    list = list.filter(r =>
      r.name.toLowerCase().includes(q) ||
      r.team.toLowerCase().includes(q) ||
      r.matchNo.toLowerCase().includes(q) ||
      r.stroke.toLowerCase().includes(q) ||
      r.group.toLowerCase().includes(q) ||
      String(r.note || "").toLowerCase().includes(q)
    );
  }

  list = sortRowsByRecordMode(list, rawSheetRecordSortMode, getSortableRecordSecForSheetRow);
  const rawTableRankMap = rawSheetRecordSortMode !== "default"
    ? computeDisplayedTableRankMap(list, getSortableRecordSecForSheetRow)
    : null;

  if (titleEl) {
    titleEl.textContent = `학생부 공식 기록지 원문 전체 데이터 조회 (${list.length}건 표시 중 / 전체 ${VERIFIED_SHEET_RESULTS.length}건)`;
  }

  if (activeCols.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td style="text-align:center; padding:32px 16px; color:#64748b; font-weight:600;">
          표시할 열(항목)을 최소 1개 이상 선택해 주세요.
        </td>
      </tr>
    `;
    return;
  }

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${activeCols.length}" style="text-align:center; padding:32px 16px; color:#64748b; font-weight:600;">
          선택한 조건에 해당하는 기록지 데이터가 없습니다.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = list.map((r) => {
    const isOurTeam = r.team === "거제야르";
    const rowCls = isOurTeam ? "our-team-row-highlight" : "";
    const recordHtml = (r.record === "99'99\"99" || r.record === "88'88\"88")
      ? `<span style="color:#94a3b8; font-size:12px;">${escapeHtml(r.record)}</span>`
      : `<strong style="color:#0f172a; font-variant-numeric:tabular-nums;">${escapeHtml(r.record)}</strong>`;

    const rawStrokeDisplay = r.isRelay ? r.stroke : `${r.stroke} 50m`;
    const strokeDisplay = formatStrokeTableLabel(rawStrokeDisplay, isStrokeShortMode);
    const teamColor = r.team === "거제몽꾸"
      ? "#c2410c"
      : r.team === "거제야르"
        ? "#0369a1"
        : "#334155";
    const genderShort = r.gender === "남자" ? "남" : r.gender === "여자" ? "여" : r.gender;
    const groupNumOnly = String(r.group || "").replace(/[^0-9]/g, "") || "-";

    const rawRankStr = String(r.rank ?? "").trim().replace("위", "");
    const isNumericRank = /^\d+$/.test(rawRankStr);
    const displayRankStr = rawTableRankMap
      ? (rawTableRankMap.has(r) ? String(rawTableRankMap.get(r)) : "")
      : rawRankStr;
    const isDisplayNumericRank = /^\d+$/.test(displayRankStr);
    const rankNumHtml = isDisplayNumericRank
      ? `<span style="font-weight:${Number(displayRankStr) <= 6 ? "900" : "700"}; color:${
          displayRankStr === "1" ? "#b45309" : displayRankStr === "2" ? "#334155" : displayRankStr === "3" ? "#9a3412" : Number(displayRankStr) <= 6 ? "#0284c7" : "#475569"
        }; font-variant-numeric:tabular-nums;">${displayRankStr}</span>`
      : `<span style="color:#cbd5e1;">-</span>`;

    const noteParts = [];
    if (!isNumericRank && rawRankStr) noteParts.push(rawRankStr);
    if (r.note) noteParts.push(r.note);
    const noteText = noteParts.join(" · ");

    const cellMap = {
      matchNo: `<td style="text-align:center; font-weight:800; color:#0284c7; font-variant-numeric:tabular-nums;">#${escapeHtml(r.matchNo)}</td>`,
      stroke:  `<td style="text-align:center; font-weight:700; color:#334155; white-space:nowrap;">${escapeHtml(strokeDisplay)}</td>`,
      gender:  `<td style="text-align:center; font-weight:700; color:#334155;">${escapeHtml(genderShort)}</td>`,
      group:   `<td style="text-align:center; font-weight:700; color:#334155; font-variant-numeric:tabular-nums;">${escapeHtml(groupNumOnly)}</td>`,
      lane:    `<td style="text-align:center; font-weight:800; color:#334155; font-variant-numeric:tabular-nums;">${r.lane}</td>`,
      name:    `<td class="td-swimmer-name" style="text-align:left; font-weight:${isOurTeam ? "900" : "700"}; color:#0f172a;">${formatTableSwimmerNameHtml(r.name, r.isRelay)}</td>`,
      team:    `<td style="text-align:center; font-weight:${isOurTeam ? "900" : "700"}; color:${teamColor};">${escapeHtml(r.team)}</td>`,
      record:  `<td style="text-align:center;">${recordHtml}</td>`,
      rank:    `<td style="text-align:center;">${rankNumHtml}</td>`,
      points:  `<td style="text-align:center; font-weight:${r.points > 0 ? "900" : "600"}; color:${r.points > 0 ? "#1d4ed8" : "#94a3b8"}; font-variant-numeric:tabular-nums;">${r.points}</td>`,
      note:    `<td style="text-align:left; font-size:12px; color:${r.rank === "실격" ? "#be123c" : "#475569"}; font-weight:${r.rank === "실격" || r.points > 0 ? "700" : "500"};">${escapeHtml(noteText || "-")}</td>`
    };

    return `
      <tr class="${rowCls}" data-row-stroke="${escapeHtml(r.stroke)}" data-row-match="${escapeHtml(r.matchNo)}">
        ${activeCols.map(c => cellMap[c.key]).join("")}
      </tr>
    `;
  }).join("");
  if (currentSubTab === "records") {
    updateRecordsDbPanelsAndIconsDOM();
  }
}

function renderResultAnalysisView() {
  const container = document.getElementById("viewContainerResult");
  if (!container) return;

  if (currentDivision === "adult") {
    stopStudentPlayback();
    renderAdultResultAnalysisView(container);
    return;
  }

  stopAdultPlayback();

  const hl = OUR_TEAM_STUDENT_HIGHLIGHTS;

  // 입상 하이라이트 카드 12개
  const podiumCardsHtml = hl.podiumAndScoringList.map(item => {
    const cardCls = item.rank === "1위"
      ? "is-gold"
      : item.rank === "2위"
        ? "is-silver"
        : item.rank === "3위"
          ? "is-bronze"
          : "is-top6";

    return `
      <div class="podium-spot-card ${cardCls}">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
          <span class="result-rank-badge ${item.badgeClass}">${escapeHtml(item.medal)}</span>
          <span class="result-pts-pill">+${item.points}점</span>
        </div>
        <div style="display:flex; align-items:baseline; justify-content:space-between; gap:8px; margin-top:2px;">
          <strong style="font-size:15px; font-weight:900; color:#0f172a;">${escapeHtml(item.name)}</strong>
          <span style="font-size:14.5px; font-weight:900; color:#0284c7; font-variant-numeric:tabular-nums;">${escapeHtml(item.record)}</span>
        </div>
        <div style="font-size:12px; font-weight:700; color:#334155;">
          ${escapeHtml(item.gender)} · ${escapeHtml(item.group)} · ${escapeHtml(item.event)} <span style="color:#64748b;">(#${escapeHtml(item.matchNo)} · ${item.lane}레인)</span>
        </div>
        <div style="font-size:11.5px; font-weight:600; color:#475569; line-height:1.45; border-top:1px dashed #e2e8f0; padding-top:5px;">
          ${escapeHtml(item.note)}
        </div>
      </div>
    `;
  }).join("");

  // 필터 옵션 목록 생성
  const uniqueGroups = [...new Set(VERIFIED_SHEET_RESULTS.map(r => `${r.gender} ${r.group}`))];
  const uniqueTeams = [...new Set(VERIFIED_SHEET_RESULTS.map(r => r.team.replace("(중등)", "").trim()))].sort((a, b) => a.localeCompare(b, "ko"));

  const ourColToggleChipsHtml = OUR_TEAM_COLUMNS.map(col => {
    const isChecked = visibleOurTeamCols.has(col.key);
    return `
      <label class="col-toggle-chip ${isChecked ? "is-checked" : ""}">
        <input type="checkbox" data-our-col-key="${col.key}" ${isChecked ? "checked" : ""}>
        <span>${escapeHtml(col.label)}</span>
      </label>
    `;
  }).join("");

  const colToggleChipsHtml = RAW_SHEET_COLUMNS.map(col => {
    const isChecked = visibleRawSheetCols.has(col.key);
    return `
      <label class="col-toggle-chip ${isChecked ? "is-checked" : ""}">
        <input type="checkbox" data-raw-col-key="${col.key}" ${isChecked ? "checked" : ""}>
        <span>${escapeHtml(col.label)}</span>
      </label>
    `;
  }).join("");

  container.innerHTML = `
    <!-- =============================================================== -->
    <!-- 1. 학생부 팀별 점수 및 메달·우승 집계 (경기 진행 재생 지원)      -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> 1. 학생부 참가 클럽별 점수 및 메달·우승 집계 (전 경기 232레이스 · 843엔트리 공식 결과)</h3>
          <span class="progress-sec-sub">재생 버튼을 누르면 경기번호가 진행됨(1~232경기)에 따라 19개 클럽의 점수 변화를 보여주며, 우리팀(거제야르)은 주황색 하이라이트, 다른 팀은 파란색 막대로 표시됩니다.</span>
        </div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span class="adult-sync-badge is-synced"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg> 공식 기록지 843 / 843건 (100% 반영 완료)</span>
        </div>
      </div>

      <!-- 경기번호 진행 재생(Playback) 컨트롤 바 -->
      <div class="adult-playback-bar">
        <div class="adult-playback-controls">
          <button type="button" class="btn-adult-play" id="btnStudentPlaybackToggle">▶ 재생</button>
          <button type="button" class="btn-adult-step" id="btnStudentPlaybackReset" title="0번 초기 상태로 이동">⏮ 처음</button>
          <button type="button" class="btn-adult-step" id="btnStudentPlaybackPrev" title="한 스텝(1경기) 이전으로 이동">◀ 이전</button>
          <button type="button" class="btn-adult-step" id="btnStudentPlaybackNext" title="한 스텝(1경기) 이후로 이동">다음 ▶</button>
          <button type="button" class="btn-adult-step" id="btnStudentPlaybackEnd" title="최종 경기로 이동">⏭ 최종</button>
          <button type="button" class="btn-adult-mp4" id="btnStudentDownloadMp4" title="유튜브 업로드용 Full HD(1920×1080, 16:9, 60fps) 고화질 MP4 영상으로 다운로드합니다"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg> HD MP4 저장 (1080p)</button>
        </div>
        <div class="adult-playback-slider-wrap">
          <input type="range" class="adult-race-slider" id="studentPlaybackSlider" min="0" max="${STUDENT_TOTAL_RACES}" value="${studentPlaybackRaceIndex}">
          <span class="adult-playback-match-info" id="studentPlaybackMatchInfo">${escapeHtml(getStudentPlaybackRaceLabel(studentPlaybackRaceIndex))}</span>
        </div>
      </div>

      <!-- 팀명 · 가로막대그래프(1·2·3위 금은동 / 나머지 파란색) · 총점 -->
      <div class="adult-hbar-wrap">
        <div class="adult-hbar-scale-header">
          <span>순위 · 클럽명</span>
          <div class="adult-hbar-scale-ticks" id="studentHBarScaleTicks"></div>
          <span style="text-align:right; color:#0284c7;" id="studentHBarScaleMaxLabel">최대 225점</span>
        </div>
        <div class="adult-hbar-list" id="studentTeamScoreHBarContainer"></div>
      </div>

      <!-- 메달 개수 및 개인·단체전 우승 횟수·점수 집계표 -->
      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="width: 56px; text-align: center;">순위</th>
              <th style="min-width: 140px; text-align: left;">소속 클럽</th>
              <th style="width: 68px; text-align: center;">1위  금</th>
              <th style="width: 68px; text-align: center;">2위  은</th>
              <th style="width: 68px; text-align: center;">3위  동</th>
              <th style="width: 72px; text-align: center;">4~6위</th>
              <th style="width: 92px; text-align: center;">개인전 우승</th>
              <th style="width: 92px; text-align: center;">단체전 우승</th>
              <th style="width: 88px; text-align: center;">개인전 점수</th>
              <th style="width: 88px; text-align: center;">단체전 점수</th>
              <th style="width: 88px; text-align: center;">총점</th>
            </tr>
          </thead>
          <tbody id="studentTeamMedalTableBody"></tbody>
        </table>
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 2. 영법별 그룹 1위 기록 추이 꺾은선 그래프 (2x2 그리드)          -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg> 2. 학생부 영법별 · 연령대 그룹별 1위 기록 추이 (단위: 초)</h3>
          <span class="progress-sec-sub">가로축: 연령대(1그룹~7그룹) · 세로축: 1위 기록(초) · 좌상(접영) / 우상(배영) / 좌하(평영) / 우하(자유형) 전 종목 공식 기록 완비</span>
        </div>
      </div>
      <div class="stroke-linecharts-grid">
        ${renderStrokeFirstPlaceLineChartsHtml("student")}
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 3. 우리팀 (거제야르) 대회 결과 종합 요약 & 명예의 전당          -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 3. 우리팀 (거제야르) 학생부 대회 결과 종합 요약 & 명예의 전당</h3>
          <span class="progress-sec-sub">${escapeHtml(STUDENT_SHEET_META.scoringRuleIndiv)} / ${escapeHtml(STUDENT_SHEET_META.scoringRuleRelay)}</span>
        </div>
      </div>

      <div class="kpi-grid-4">
        <div class="kpi-stat-card highlight-blue">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg> 우리팀 총 획득 점수 (전 경기 공식)</span>
          <span class="kpi-value">총 39점 (클럽 12위)</span>
          <span class="kpi-sub">개인전 <strong>37점</strong> + 단체전 <strong>2점</strong> (전체 19개 클럽 중 12위)</span>
        </div>
        <div class="kpi-stat-card highlight-amber">
          <span class="kpi-label">2위  메달 및 입상 (1~6위 득점)</span>
          <span class="kpi-value">총 12건 입상</span>
          <span class="kpi-sub">2위 은 3 · 3위 동 2 · 4~6위 7건 (개인 11건 + 단체 1건)</span>
        </div>
        <div class="kpi-stat-card highlight-emerald">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> 출전 및 완주 현황</span>
          <span class="kpi-value">53출전 (완주 42건)</span>
          <span class="kpi-sub">개인 49출전(완주 39) + 단체 4출전(완주 3)</span>
        </div>
        <div class="kpi-stat-card highlight-purple">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg> 멀티 메달·다득점 에이스</span>
          <span class="kpi-value">정채윤 10점 · 이선우 7점</span>
          <span class="kpi-sub">정채윤(평영·자유형 은2) · 이선우(배영 은+자유형 5위)</span>
        </div>
      </div>

      <!-- 우리팀 선수별·종목별 득점 분석 차트 (2열) -->
      <div class="charts-two-col">
        <div class="hbar-chart-box">
          <h4 class="hbar-chart-title">
            <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg> 우리팀 (거제야르) 선수별 득점 기여도</span>
            <span style="font-size:11.5px; color:#0284c7;">총 39점 (개인 37점 + 단체 2점)</span>
          </h4>
          <div class="hbar-list">
            <div class="hbar-row">
              <span class="hbar-label">2위 2위  정채윤 (여7)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 100%; background:#0284c7;"></div>
                <span class="hbar-bar-text">평영 2위(5점) + 자유형 2위(5점)</span>
              </div>
              <span class="hbar-val">10점 (은2)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">2위 <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 이선우 (남7)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 70%; background:#2563eb;"></div>
                <span class="hbar-bar-text">배영 2위(5점) + 자유형 5위(2점)</span>
              </div>
              <span class="hbar-val">7점 (은1·5위)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">3위  김서윤 (여5)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 40%; background:#d97706;"></div>
                <span class="hbar-bar-text">평영 50m 3위 (48"02)</span>
              </div>
              <span class="hbar-val">4점 (동1)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">3위  안서윤 (여7)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 40%; background:#d97706;"></div>
                <span class="hbar-bar-text">자유형 50m 3위 (33"68)</span>
              </div>
              <span class="hbar-val">4점 (동1)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 이은서 (여5)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 30%; background:#0d9488;"></div>
                <span class="hbar-bar-text">배영 50m 4위 (43"51)</span>
              </div>
              <span class="hbar-val">3점 (4위)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 손민재 (남4)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 30%; background:#0d9488;"></div>
                <span class="hbar-bar-text">자유형 50m 4위 (35"93)</span>
              </div>
              <span class="hbar-val">3점 (+계영)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 류다윤 (여5)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 30%; background:#0d9488;"></div>
                <span class="hbar-bar-text">자유형 50m 4위 (35"42)</span>
              </div>
              <span class="hbar-val">3점 (4위)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 한예진 (여5)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 20%; background:#6366f1;"></div>
                <span class="hbar-bar-text">평영 50m 5위 (49"54)</span>
              </div>
              <span class="hbar-val">2점 (5위)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label"> 남초 계영팀</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 20%; background:#7c3aed;"></div>
                <span class="hbar-bar-text">배건우·손민재·양서진·김루민</span>
              </div>
              <span class="hbar-val">2점 (6위)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 이설하 (여2)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 15%; background:#ec4899;"></div>
                <span class="hbar-bar-text">배영 50m 6위 (01'01"15)</span>
              </div>
              <span class="hbar-val">1점 (6위)</span>
            </div>
          </div>
        </div>

        <div class="hbar-chart-box" style="display:flex; flex-direction:column; justify-content:space-between; gap:10px;">
          <div>
            <h4 class="hbar-chart-title" style="margin-bottom:8px;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg> 거제야르 학생부 공식 결과 핵심 인사이트</h4>
            <ul style="margin:0; padding-left:18px; font-size:12.8px; color:#334155; line-height:1.72; font-weight:600;">
              <li><strong>여7 · 남7 중등 그룹 멀티 메달 맹활약 (21점 합작)</strong>: 여7 <strong>정채윤</strong> 선수가 평영 2위(5점)·자유형 2위(5점)로 <strong>팀 내 최다 10점(은메달 2개)</strong>을 기록했고, 여7 <strong>안서윤</strong>(자유형 3위·4점), 남7 <strong>이선우</strong>(배영 2위·5점 + 자유형 5위·2점)가 힘을 보태며 7그룹에서만 21점을 쓸어담았습니다.</li>
              <li><strong>여5 주력 그룹 4명 전원 득점 (12점 합작)</strong>: 여5 평영에서 <strong>김서윤(3위·4점)·한예진(5위·2점)</strong>이 동반 입상하고, 여5 배영 <strong>이은서(4위·3점)</strong>, 여5 자유형 <strong>류다윤(4위·3점)</strong>까지 고루 입상하며 탄탄한 중학년 전력을 입증했습니다.</li>
              <li><strong>저학년·단체전 초박빙 승부</strong>: 여2 배영에서 막내 <strong>이설하(6위·1점)</strong>가 값진 첫 득점을 올렸고, 남4 자유형 <strong>손민재(4위·3점, 3위와 0.13초 차)</strong> 및 남초 계영 200m <strong>배건우·손민재·양서진·김루민(6위·2점, 7위와 0.07초 차)</strong>이 짜릿한 명승부를 연출했습니다.</li>
            </ul>
          </div>
        </div>
      </div>

      <!-- 입상 12건 카드 그리드 -->
      <div style="margin-bottom: 6px; font-size:13.5px; font-weight:800; color:#0f172a;">
        <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 우리팀 (거제야르) 입상 및 득점(1~6위) 명예의 전당 (총 12건 · 39점)
      </div>
      <div class="podium-grid-cards">
        ${podiumCardsHtml}
      </div>
    </section>

  `;

  renderStudentStandingsAndChartForCurrentStep();
  updateStudentPlaybackControlsDOM();
  renderOurTeamResultRows();
}

// ==========================================================================
//  성인부 (25일) 결과 분석: 공식 기록지 492건 완비 + 경기 진행 재생 + 우리팀 하이라이트 + 1위 추이 + 상세분석
// ==========================================================================
const IS_VIRTUAL_OCR_MODE = (() => {
  try { return localStorage.getItem("swimmers_virtual_mode_v1") === "true"; } catch (e) { return false; }
})();
const ADULT_RESULTS_STORAGE_KEY = IS_VIRTUAL_OCR_MODE
  ? `swimmers_virtual_adult_results_${ACTIVE_COMP_ID}_v1`
  : (ACTIVE_COMP_ID === "geoje-2026" ? "gmdc_adult_results_2026_official_v1" : `swimmers_adult_results_${ACTIVE_COMP_ID}_v1`);
const ADULT_RESULTS_FIRESTORE_COL = (ACTIVE_COMP_ID === "geoje-2026" && !IS_VIRTUAL_OCR_MODE)
  ? "attendance"
  : "competition_live_status";
const ADULT_RESULTS_FIRESTORE_DOC = IS_VIRTUAL_OCR_MODE
  ? `virtual_ocr_results_${ACTIVE_COMP_ID}_adult`
  : (ACTIVE_COMP_ID === "geoje-2026" ? "adult_results_2026" : `ocr_results_${ACTIVE_COMP_ID}_adult`);

const ADULT_RESULT_COLUMNS = [
  { key: "matchNo", label: "경기번호", width: "74px",  align: "center" },
  { key: "stroke",  label: "종목",     width: "115px", align: "center" },
  { key: "gender",  label: "성별",     width: "56px",  align: "center" },
  { key: "group",   label: "그룹",     width: "66px",  align: "center" },
  { key: "lane",    label: "레인",     width: "52px",  align: "center" },
  { key: "name",    label: "이름",     width: "135px", align: "left" },
  { key: "team",    label: "소속팀",   width: "120px", align: "center" },
  { key: "sec",     label: "기록",     width: "96px",  align: "center" },
  { key: "rank",    label: "등수",     width: "60px",  align: "center" },
  { key: "points",  label: "점수",     width: "60px",  align: "center" },
  { key: "note",    label: "비고",     width: "160px", align: "left" }
];

const DEFAULT_COMPACT_ADULT_COLS = ["stroke", "group", "name", "team", "sec", "rank"];
let visibleAdultResultCols = new Set(DEFAULT_COMPACT_ADULT_COLS);

let adultResStrokeFilter = "all";
let adultResGroupFilter = "all";
let adultResGenderFilter = "all";
let adultResTeamFilter = "all";
let adultResStatusFilter = "all"; // 'all' | 'entered' | 'pending' | 'top6' | 'medal' | 'dq_dns'
let adultResSearchQuery = "";

let adultScheduleEntriesCache = null;
let adultResultInputs = loadAdultResultsFromLocal();
let dirtyAdultEntryKeys = new Set();
let adultSyncState = "synced";
let adultSyncTimer = null;
let adultFirestoreListenerStarted = false;
let adultFirestoreDepsPromise = null;

// 경기번호 진행에 따른 점수 변화 재생(Playback) 상태
const ADULT_TOTAL_RACES = ADULT_RACES_DATA.length; // 141경기
const ADULT_MS_PER_RACE = 112; // 60fps 연속 보간 재생 속도 (경기당 112ms)
let adultPlaybackRaceIndex = ADULT_TOTAL_RACES;    // 기본: 최종 경기(141)까지 반영
let adultPlaybackProgress = ADULT_TOTAL_RACES;
let adultPlaybackRafId = null;
let adultPlaybackLastTs = 0;
let isAdultPlaybackRunning = false;
let adultStandingsByRaceCache = new Map();

function buildDefaultAdultInputsClone() {
  const cloned = {};
  if (ACTIVE_COMP_ID !== "geoje-2026" || IS_VIRTUAL_OCR_MODE) {
    return cloned;
  }
  for (const [k, v] of Object.entries(DEFAULT_ADULT_OFFICIAL_INPUTS || {})) {
    cloned[k] = {
      sec: String(v.sec ?? ""),
      note: String(v.note ?? ""),
      updatedAt: Number(v.updatedAt || 1761400000000)
    };
  }
  return cloned;
}

function loadAdultResultsFromLocal() {
  const base = buildDefaultAdultInputsClone();
  try {
    const raw = localStorage.getItem(ADULT_RESULTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === "object" && (String(v.sec ?? "").trim() !== "" || String(v.note ?? "").trim() !== "")) {
            base[k] = {
              sec: String(v.sec ?? ""),
              note: String(v.note ?? ""),
              updatedAt: Number(v.updatedAt || 1761400000000)
            };
          }
        }
      }
    }
  } catch (e) {
    console.warn("[AdultResults] localStorage load warning:", e);
  }
  return base;
}

function saveAdultResultsToLocal() {
  try {
    localStorage.setItem(ADULT_RESULTS_STORAGE_KEY, JSON.stringify(adultResultInputs));
  } catch (e) {
    console.warn("[AdultResults] localStorage save warning:", e);
  }
}

async function getAdultFirestoreDeps() {
  if (!adultFirestoreDepsPromise) {
    adultFirestoreDepsPromise = Promise.all([
      import("./firebase-config.js?v=20261129v22"),
      import("https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js")
    ]).then(([cfgMod, fsMod]) => {
      const db = fsMod.getFirestore(cfgMod.firebaseApp);
      return {
        db,
        doc: fsMod.doc,
        setDoc: fsMod.setDoc,
        onSnapshot: fsMod.onSnapshot
      };
    }).catch(err => {
      adultFirestoreDepsPromise = null;
      throw err;
    });
  }
  return adultFirestoreDepsPromise;
}

function updateAdultSyncBadgeDOM() {
  const badge = document.getElementById("adultResultSyncBadge");
  if (!badge) return;
  badge.classList.remove("is-synced", "is-syncing", "is-offline");
  if (adultSyncState === "syncing") {
    badge.classList.add("is-syncing");
    badge.textContent = "⏳ 로컬 즉시 반영됨 · DB 동기화 중...";
  } else if (adultSyncState === "offline") {
    badge.classList.add("is-offline");
    badge.textContent = "로컬 저장 완료 (인터넷 연결 시 자동 동기화)";
  } else {
    badge.classList.add("is-synced");
    const totalCount = buildAdultScheduleEntriesBase().length;
    const enteredCount = Object.values(adultResultInputs || {}).filter(v => v && (String(v.sec ?? "").trim() !== "" || String(v.note ?? "").trim() !== "")).length;
    const modeTag = IS_VIRTUAL_OCR_MODE ? "[가상DB] " : "";
    badge.innerHTML = `<svg class='ui-svg-icon' width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><polyline points='20 6 9 17 4 12'/></svg> ${modeTag}기록 ${enteredCount} / ${totalCount}건 입력 · 실시간 동기화`;
  }
}

function scheduleAdultResultsFirestoreSync(delayMs = 380) {
  adultSyncState = navigator.onLine === false ? "offline" : "syncing";
  updateAdultSyncBadgeDOM();

  if (adultSyncTimer) {
    clearTimeout(adultSyncTimer);
  }
  adultSyncTimer = setTimeout(() => {
    flushAdultResultsToFirestore();
  }, delayMs);
}

async function flushAdultResultsToFirestore() {
  if (dirtyAdultEntryKeys.size === 0) {
    adultSyncState = "synced";
    updateAdultSyncBadgeDOM();
    return { ok: true, count: 0 };
  }

  const keysToSync = [...dirtyAdultEntryKeys];
  const entriesPayload = {};
  for (const k of keysToSync) {
    if (adultResultInputs[k]) {
      entriesPayload[k] = adultResultInputs[k];
    }
  }

  try {
    const { db, doc, setDoc } = await getAdultFirestoreDeps();
    const docRef = doc(db, ADULT_RESULTS_FIRESTORE_COL, ADULT_RESULTS_FIRESTORE_DOC);
    await setDoc(
      docRef,
      {
        entries: entriesPayload,
        compId: ACTIVE_COMP_ID,
        updated_at: new Date().toISOString()
      },
      { merge: true }
    );
    keysToSync.forEach(k => dirtyAdultEntryKeys.delete(k));
    adultSyncState = dirtyAdultEntryKeys.size > 0 ? "syncing" : "synced";
    updateAdultSyncBadgeDOM();
    return { ok: true, count: keysToSync.length };
  } catch (err) {
    console.warn("[AdultResults] Firestore sync deferred:", err);
    adultSyncState = "offline";
    updateAdultSyncBadgeDOM();
    return { ok: false, error: err?.message || String(err) };
  }
}

function startAdultResultsFirestoreListener() {
  if (adultFirestoreListenerStarted) return;
  adultFirestoreListenerStarted = true;

  getAdultFirestoreDeps().then(({ db, doc, onSnapshot }) => {
    const docRef = doc(db, ADULT_RESULTS_FIRESTORE_COL, ADULT_RESULTS_FIRESTORE_DOC);
    onSnapshot(docRef, (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      const remoteEntries = (data && data.entries && typeof data.entries === "object") ? data.entries : {};
      let hasChanged = false;

      for (const [entryKey, rVal] of Object.entries(remoteEntries)) {
        if (!rVal || typeof rVal !== "object") continue;
        if (String(rVal.sec ?? "").trim() === "" && String(rVal.note ?? "").trim() === "") continue;
        const lVal = adultResultInputs[entryKey];
        const rTime = Number(rVal.updatedAt || 0);
        const lTime = Number(lVal?.updatedAt || 0);
        if (!lVal || rTime > lTime) {
          adultResultInputs[entryKey] = {
            sec: String(rVal.sec ?? ""),
            note: String(rVal.note ?? ""),
            updatedAt: rTime || Date.now()
          };
          hasChanged = true;
        }
      }

      if (hasChanged) {
        saveAdultResultsToLocal();
        if (currentDivision === "adult" && (currentSubTab === "result" || currentSubTab === "records")) {
          patchAdultInputsAndResultsFromState();
        }
      }
      if (dirtyAdultEntryKeys.size === 0) {
        adultSyncState = "synced";
        updateAdultSyncBadgeDOM();
      }
    }, (err) => {
      console.warn("[AdultResults] onSnapshot warning:", err);
    });
  }).catch(() => {});

  window.addEventListener("online", () => {
    if (dirtyAdultEntryKeys.size > 0) {
      scheduleAdultResultsFirestoreSync(150);
    }
  });
}

function buildAdultScheduleEntriesBase() {
  if (adultScheduleEntriesCache) return adultScheduleEntriesCache;

  const list = [];
  for (const race of ADULT_RACES_DATA) {
    const headerMeta = new Map();
    for (const h of (race.original_headers || [])) {
      const m = h.match(/^(\d+(?:-\d+)?)\.\s*(.+)$/);
      if (m) {
        const no = m[1];
        const title = m[2];
        const grpMatch = title.match(/([1-6]그룹)/);
        const genMatch = title.match(/(남자|여자|혼성)/);
        headerMeta.set(no, {
          group: grpMatch ? grpMatch[1] : race.group,
          gender: genMatch ? genMatch[1] : race.gender
        });
      }
    }

    for (const lane of (race.lanes || [])) {
      const entryKey = `${race.primary_match_no}_${lane.lane}`;
      const matchNo = String(lane.original_match_no || race.primary_match_no);
      const isRelay = Boolean(race.is_relay);
      const team = (lane.team || "개인").trim() || "개인";

      const meta = headerMeta.get(matchNo) || {
        group: race.group,
        gender: race.gender
      };

      const gender = isRelay ? race.gender : (meta.gender === "여자" ? "여자" : "남자");
      const genderShort = gender === "남자" ? "남" : gender === "여자" ? "여" : "혼성";
      const group = isRelay ? "단체" : (ADULT_GROUPS.includes(meta.group) ? meta.group : race.group);
      const groupNum = isRelay ? "-" : String(group).replace(/[^0-9]/g, "") || "-";
      const strokeDisplay = isRelay ? `${race.stroke} ${race.distance}` : `${race.stroke} ${race.distance || "50m"}`;
      const name = isRelay
        ? (lane.name && lane.name.trim() ? lane.name.trim() : `${team} 단체조`)
        : (lane.name || "").trim();

      const eventCategoryKey = isRelay
        ? `RELAY|${race.gender}|${race.stroke}|${race.distance}`
        : `INDIV|${gender}|${group}|${race.stroke}`;

      list.push({
        entryKey,
        raceIndex: race.race_index,
        primaryMatchNo: String(race.primary_match_no),
        matchNo,
        isRelay,
        strokeRaw: race.stroke,
        strokeDisplay,
        distance: race.distance || "50m",
        gender,
        genderShort,
        group,
        groupNum,
        lane: lane.lane,
        name,
        team,
        isOurTeam: OUR_TEAMS.has(team),
        eventCategoryKey
      });
    }
  }

  adultScheduleEntriesCache = list;
  return list;
}

/**
 * 입력된 기록 문자열(예: "28.45", "28\"45", "00'28\"45", "2:15.30")을 초(number)로 변환
 */
function parseAdultRecordInputToSeconds(rawStr) {
  const s = String(rawStr ?? "").trim();
  if (!s || s === "99'99\"99" || s === "88'88\"88") return null;

  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const val = parseFloat(s);
    return val > 0 ? val : null;
  }

  const mFull = s.match(/^(\d+)[':분]\s*(\d{1,2})(?:["초.](\d{1,2}))?$/);
  if (mFull) {
    const mins = parseInt(mFull[1], 10);
    const secs = parseInt(mFull[2], 10);
    const hundredths = mFull[3] ? parseInt(mFull[3].padEnd(2, "0"), 10) : 0;
    const total = mins * 60 + secs + hundredths / 100;
    return total > 0 ? total : null;
  }

  const mSecQuote = s.match(/^(\d{1,3})"(\d{1,2})$/);
  if (mSecQuote) {
    const secs = parseInt(mSecQuote[1], 10);
    const hundredths = parseInt(mSecQuote[2].padEnd(2, "0"), 10);
    const total = secs + hundredths / 100;
    return total > 0 ? total : null;
  }

  return null;
}

function isAdultNoteExcludedFromRanking(noteStr, rawSecStr = "") {
  const s = String(rawSecStr ?? "").trim();
  if (s === "88'88\"88" || s === "99'99\"99") return true;
  const n = String(noteStr ?? "").trim().toLowerCase();
  if (!n) return false;
  return (
    n.includes("실격") ||
    n.includes("불참") ||
    n.includes("기권") ||
    n.includes("번외") ||
    n.includes("오픈") ||
    n.includes("참고") ||
    n.includes("dq") ||
    n.includes("dns")
  );
}

/**
 * 전체 492개 엔트리에 대해 실시간 등수·점수 및 10개 클럽(`개인` 제외) 점수 순위를 계산
 */
function computeAdultCalculatedResults(maxRaceIndex = ADULT_TOTAL_RACES) {
  const baseList = buildAdultScheduleEntriesBase();
  const INDIV_PTS = [7, 5, 4, 3, 2, 1];
  const RELAY_PTS = [14, 10, 8, 6, 4, 2];

  const calcMap = new Map();
  const categoryGroups = new Map();

  let enteredCount = 0;

  for (const item of baseList) {
    const userInp = adultResultInputs[item.entryKey] || { sec: "", note: "" };
    const rawSec = String(userInp.sec ?? "");
    const rawNote = String(userInp.note ?? "");
    const secNum = parseAdultRecordInputToSeconds(rawSec);
    const isExcluded = isAdultNoteExcludedFromRanking(rawNote, rawSec);

    if (rawSec.trim() !== "" || rawNote.trim() !== "") {
      enteredCount++;
    }

    const rowState = {
      ...item,
      rawSec,
      rawNote,
      secNum,
      isExcluded,
      rank: null,
      points: 0
    };

    calcMap.set(item.entryKey, rowState);

    if (item.raceIndex <= maxRaceIndex) {
      if (!categoryGroups.has(item.eventCategoryKey)) {
        categoryGroups.set(item.eventCategoryKey, []);
      }
      categoryGroups.get(item.eventCategoryKey).push(rowState);
    }
  }

  for (const groupItems of categoryGroups.values()) {
    const validRunners = groupItems.filter(r => !r.isExcluded && r.secNum !== null && r.secNum > 0);
    validRunners.sort((a, b) => a.secNum - b.secNum);

    let currentRank = 1;
    for (let i = 0; i < validRunners.length; i++) {
      if (i > 0 && Math.abs(validRunners[i].secNum - validRunners[i - 1].secNum) > 1e-6) {
        currentRank = i + 1;
      }
      const runner = validRunners[i];
      runner.rank = currentRank;
      const ptsTable = runner.isRelay ? RELAY_PTS : INDIV_PTS;
      runner.points = currentRank >= 1 && currentRank <= 6 ? ptsTable[currentRank - 1] : 0;
    }
  }

  const adultDivData = getDivisionData("adult");
  const clubMap = new Map();

  for (const t of adultDivData.teams) {
    if (t.team === "개인") continue;
    clubMap.set(t.team, {
      team: t.team,
      isOurTeam: OUR_TEAMS.has(t.team),
      expectedPoints: t.expectedPoints || 0,
      totalEntries: t.indivEntries + t.relayEntries,
      enteredEntries: 0,
      gold: 0,
      silver: 0,
      bronze: 0,
      rank4to6: 0,
      top6Total: 0,
      indivWins: 0,
      relayWins: 0,
      indivPoints: 0,
      relayPoints: 0,
      totalPoints: 0
    });
  }

  for (const r of calcMap.values()) {
    if (r.team === "개인") continue;
    if (r.raceIndex > maxRaceIndex) continue;

    if (!clubMap.has(r.team)) {
      clubMap.set(r.team, {
        team: r.team,
        isOurTeam: OUR_TEAMS.has(r.team),
        expectedPoints: 0,
        totalEntries: 0,
        enteredEntries: 0,
        gold: 0,
        silver: 0,
        bronze: 0,
        rank4to6: 0,
        top6Total: 0,
        indivWins: 0,
        relayWins: 0,
        indivPoints: 0,
        relayPoints: 0,
        totalPoints: 0
      });
    }
    const c = clubMap.get(r.team);
    if (r.rawSec.trim() !== "" || r.rawNote.trim() !== "") {
      c.enteredEntries++;
    }
    if (r.rank === 1) {
      c.gold++;
      if (r.isRelay) c.relayWins++;
      else c.indivWins++;
    } else if (r.rank === 2) {
      c.silver++;
    } else if (r.rank === 3) {
      c.bronze++;
    } else if (r.rank && r.rank >= 4 && r.rank <= 6) {
      c.rank4to6++;
    }

    if (r.rank && r.rank >= 1 && r.rank <= 6) {
      c.top6Total++;
    }
    if (r.points > 0) {
      c.totalPoints += r.points;
      if (r.isRelay) c.relayPoints += r.points;
      else c.indivPoints += r.points;
    }
  }

  const clubStandings = [...clubMap.values()].sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.gold !== a.gold) return b.gold - a.gold;
    if (b.silver !== a.silver) return b.silver - a.silver;
    if (b.bronze !== a.bronze) return b.bronze - a.bronze;
    if (b.top6Total !== a.top6Total) return b.top6Total - a.top6Total;
    return b.expectedPoints - a.expectedPoints;
  });

  return {
    calcMap,
    clubStandings,
    enteredCount,
    totalCount: baseList.length
  };
}

function getAdultCalculatedAtRace(raceIdx) {
  const clamped = Math.max(0, Math.min(ADULT_TOTAL_RACES, Math.floor(Number(raceIdx) || 0)));
  if (!adultStandingsByRaceCache.has(clamped)) {
    adultStandingsByRaceCache.set(clamped, computeAdultCalculatedResults(clamped));
  }
  return adultStandingsByRaceCache.get(clamped);
}

function getAdultFinalMaxInfo() {
  const { clubStandings: finalStandings } = getAdultCalculatedAtRace(ADULT_TOTAL_RACES);
  let maxPts = 1;
  let topClub = "";
  for (const c of finalStandings) {
    if (c.totalPoints > maxPts) {
      maxPts = c.totalPoints;
      topClub = c.team;
    }
  }
  return { maxPts, topClub };
}

function getAdultPlaybackRaceLabel(raceIdx) {
  const idx = Math.max(0, Math.min(ADULT_TOTAL_RACES, Math.floor(Number(raceIdx) ?? ADULT_TOTAL_RACES)));
  if (idx === 0) {
    return `경기 시작 전 · 초기 상태 (0 / ${ADULT_TOTAL_RACES}경기)`;
  }
  const race = ADULT_RACES_DATA[idx - 1];
  if (!race) return `전체 완료 (${ADULT_TOTAL_RACES} / ${ADULT_TOTAL_RACES}경기)`;
  const shortTitle = String(race.title || "").replace(/^성인부\s*/, "");
  return `경기 #${race.primary_match_no} · ${shortTitle} (${idx} / ${ADULT_TOTAL_RACES})`;
}

function updateAdultPlaybackControlsDOM() {
  const playBtn = document.getElementById("btnAdultPlaybackToggle");
  const prevBtn = document.getElementById("btnAdultPlaybackPrev");
  const nextBtn = document.getElementById("btnAdultPlaybackNext");
  const slider = document.getElementById("adultPlaybackSlider");
  const infoEl = document.getElementById("adultPlaybackMatchInfo");

  if (playBtn) {
    playBtn.classList.toggle("is-playing", isAdultPlaybackRunning);
    playBtn.innerHTML = isAdultPlaybackRunning ? "⏸ 일시정지" : "▶ 재생";
  }
  if (prevBtn) {
    prevBtn.disabled = adultPlaybackRaceIndex <= 0;
  }
  if (nextBtn) {
    nextBtn.disabled = adultPlaybackRaceIndex >= ADULT_TOTAL_RACES;
  }
  if (slider && Number(slider.value) !== adultPlaybackRaceIndex) {
    slider.value = String(adultPlaybackRaceIndex);
  }
  if (infoEl) {
    infoEl.textContent = getAdultPlaybackRaceLabel(adultPlaybackRaceIndex);
  }
}

function stopAdultPlayback() {
  if (adultPlaybackRafId) {
    cancelAnimationFrame(adultPlaybackRafId);
    adultPlaybackRafId = null;
  }
  isAdultPlaybackRunning = false;
  const hbarBox = document.getElementById("adultTeamScoreHBarContainer");
  if (hbarBox) hbarBox.classList.remove("is-raf-playing");
  updateAdultPlaybackControlsDOM();
}

function startAdultPlayback() {
  if (adultPlaybackRafId) {
    cancelAnimationFrame(adultPlaybackRafId);
    adultPlaybackRafId = null;
  }
  if (adultPlaybackProgress >= ADULT_TOTAL_RACES - 0.001) {
    adultPlaybackProgress = 0;
    adultPlaybackRaceIndex = 0;
  }
  isAdultPlaybackRunning = true;
  adultPlaybackLastTs = performance.now();

  const hbarBox = document.getElementById("adultTeamScoreHBarContainer");
  if (hbarBox) hbarBox.classList.add("is-raf-playing");

  updateAdultHBarChartSmooth(adultPlaybackProgress);
  renderAdultMedalTableAtRace(adultPlaybackRaceIndex);
  updateAdultPlaybackControlsDOM();

  const stepFrame = (now) => {
    if (!isAdultPlaybackRunning) return;
    const dt = Math.min(64, Math.max(0, now - adultPlaybackLastTs));
    adultPlaybackLastTs = now;

    adultPlaybackProgress = Math.min(
      ADULT_TOTAL_RACES,
      adultPlaybackProgress + dt / ADULT_MS_PER_RACE
    );

    const nextIntIdx = Math.floor(adultPlaybackProgress + 1e-6);
    const indexChanged = nextIntIdx !== adultPlaybackRaceIndex;
    adultPlaybackRaceIndex = nextIntIdx;

    updateAdultHBarChartSmooth(adultPlaybackProgress);
    if (indexChanged) {
      renderAdultMedalTableAtRace(adultPlaybackRaceIndex);
      updateAdultPlaybackControlsDOM();
    }

    if (adultPlaybackProgress < ADULT_TOTAL_RACES - 1e-6) {
      adultPlaybackRafId = requestAnimationFrame(stepFrame);
    } else {
      adultPlaybackProgress = ADULT_TOTAL_RACES;
      adultPlaybackRaceIndex = ADULT_TOTAL_RACES;
      updateAdultHBarChartSmooth(ADULT_TOTAL_RACES);
      renderAdultMedalTableAtRace(ADULT_TOTAL_RACES);
      stopAdultPlayback();
    }
  };

  adultPlaybackRafId = requestAnimationFrame(stepFrame);
}

function updateAdultHBarChartSmooth(progressVal) {
  const hbarBox = document.getElementById("adultTeamScoreHBarContainer");
  if (!hbarBox) return;

  const { maxPts: finalMaxPts, topClub } = getAdultFinalMaxInfo();

  const scaleEl = document.getElementById("adultHBarScaleTicks");
  if (scaleEl && scaleEl.dataset.maxPts !== String(finalMaxPts)) {
    scaleEl.dataset.maxPts = String(finalMaxPts);
    const p25 = Math.round(finalMaxPts * 0.25);
    const p50 = Math.round(finalMaxPts * 0.5);
    const p75 = Math.round(finalMaxPts * 0.75);
    scaleEl.innerHTML = `
      <span class="adult-hbar-scale-tick is-start">0점</span>
      <span class="adult-hbar-scale-tick" style="left:25%;">${p25}점</span>
      <span class="adult-hbar-scale-tick" style="left:50%;">${p50}점</span>
      <span class="adult-hbar-scale-tick" style="left:75%;">${p75}점</span>
      <span class="adult-hbar-scale-tick is-end">최종 최대 ${finalMaxPts}점 (${escapeHtml(topClub)})</span>
    `;
  }

  const maxLabelEl = document.getElementById("adultHBarScaleMaxLabel");
  if (maxLabelEl) {
    maxLabelEl.textContent = `최대 ${finalMaxPts}점`;
  }

  const r0 = Math.max(0, Math.min(ADULT_TOTAL_RACES, Math.floor(progressVal)));
  const r1 = Math.min(ADULT_TOTAL_RACES, r0 + 1);
  const alpha = progressVal - r0;

  const res0 = getAdultCalculatedAtRace(r0);
  const res1 = r1 === r0 ? res0 : getAdultCalculatedAtRace(r1);
  const displayStandings = buildInterpolatedStandings(res0.clubStandings, res1.clubStandings, alpha);

  const totalHeight = Math.max(0, displayStandings.length * HBAR_ROW_STRIDE - 7);
  hbarBox.style.height = `${totalHeight}px`;

  const existingRows = hbarBox.querySelectorAll(".adult-hbar-row[data-adult-vbar-team]");
  if (existingRows.length !== displayStandings.length) {
    hbarBox.innerHTML = displayStandings.map((c, idx) => {
      const rowHighlight = c.isOurTeam ? "background:#fff7ed; border:1px solid #fdba74;" : "";
      const teamColor = c.isOurTeam ? "#c2410c" : "#0f172a";
      const scoreColor = c.isOurTeam ? "#c2410c" : "#0f172a";
      const barColorCls = c.isOurTeam ? "is-our-orange" : "is-blue";
      return `
        <div class="adult-hbar-row" style="${rowHighlight} transform:translate3d(0, ${idx * HBAR_ROW_STRIDE}px, 0);" data-adult-vbar-team="${escapeHtml(c.team)}">
          <span class="adult-hbar-team" data-role="team-label" style="color:${teamColor};"></span>
          <div class="adult-hbar-track">
            <div class="adult-hbar-fill ${barColorCls}" data-role="bar-fill" style="width:0%;"></div>
          </div>
          <span class="adult-hbar-score" data-role="score-label" style="color:${scoreColor};">0점</span>
        </div>
      `;
    }).join("");
  }

  const rowMap = new Map();
  hbarBox.querySelectorAll(".adult-hbar-row[data-adult-vbar-team]").forEach(el => {
    rowMap.set(el.dataset.adultVbarTeam, el);
  });

  displayStandings.forEach((c, idx) => {
    const rowEl = rowMap.get(c.team);
    if (!rowEl) return;

    const widthPct = c.interpPoints > 0
      ? Math.min(100, Math.max(0.35, (c.interpPoints / finalMaxPts) * 100))
      : 0;
    const barColorCls = c.isOurTeam ? "is-our-orange" : "is-blue";

    rowEl.style.transform = `translate3d(0, ${idx * HBAR_ROW_STRIDE}px, 0)`;
    rowEl.classList.toggle("is-active-filter", adultResTeamFilter === c.team);

    const teamLabelEl = rowEl.querySelector('[data-role="team-label"]');
    if (teamLabelEl) {
      teamLabelEl.textContent = `${idx + 1}. ${c.isOurTeam ?"" : ""}${c.team}`;
    }

    const fillEl = rowEl.querySelector('[data-role="bar-fill"]');
    if (fillEl) {
      fillEl.className = `adult-hbar-fill ${barColorCls}`;
      fillEl.style.width = `${widthPct.toFixed(3)}%`;
    }

    const scoreEl = rowEl.querySelector('[data-role="score-label"]');
    if (scoreEl) {
      scoreEl.textContent = `${c.displayPoints}점`;
    }
  });
}

function renderAdultMedalTableAtRace(raceIdx) {
  const { clubStandings, enteredCount, totalCount } = getAdultCalculatedAtRace(raceIdx);
  const progressBadge = document.getElementById("adultResultEnteredProgressBadge");
  if (progressBadge) {
    const pct = totalCount > 0 ? ((enteredCount / totalCount) * 100).toFixed(1) : "0.0";
    progressBadge.textContent = `기록 입력: ${enteredCount} / ${totalCount}건 (${pct}%)`;
  }

  const medalTbody = document.getElementById("adultTeamMedalTableBody");
  if (!medalTbody) return;

  medalTbody.innerHTML = clubStandings.map((c, idx) => {
    const rowCls = c.team === "거제몽꾸"
      ? "team-power-row row-team-mongkku"
      : c.team === "거제야르"
        ? "team-power-row row-team-yareu"
        : "team-power-row";
    const teamTextColor = c.team === "거제몽꾸"
      ? "#c2410c"
      : c.team === "거제야르"
        ? "#0369a1"
        : "#334155";

    return `
      <tr class="${rowCls}" data-adult-vbar-team="${escapeHtml(c.team)}">
        <td style="text-align:center; font-weight:800; color:#475569; font-variant-numeric:tabular-nums;">${idx + 1}</td>
        <td style="text-align:left; font-weight:${c.isOurTeam ? "900" : "700"}; color:${teamTextColor};">${escapeHtml(c.team)}</td>
        <td style="text-align:center; font-weight:800; color:${c.gold > 0 ? "#b45309" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.gold}</td>
        <td style="text-align:center; font-weight:800; color:${c.silver > 0 ? "#334155" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.silver}</td>
        <td style="text-align:center; font-weight:800; color:${c.bronze > 0 ? "#9a3412" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.bronze}</td>
        <td style="text-align:center; font-weight:700; color:${c.rank4to6 > 0 ? "#0284c7" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.rank4to6}</td>
        <td style="text-align:center; font-weight:800; color:${c.indivWins > 0 ? "#0f172a" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.indivWins}</td>
        <td style="text-align:center; font-weight:800; color:${c.relayWins > 0 ? "#7c3aed" : "#cbd5e1"}; font-variant-numeric:tabular-nums;">${c.relayWins}</td>
        <td style="text-align:center; font-weight:800; color:#0284c7; font-variant-numeric:tabular-nums;">${c.indivPoints}</td>
        <td style="text-align:center; font-weight:800; color:#7c3aed; font-variant-numeric:tabular-nums;">${c.relayPoints}</td>
        <td style="text-align:center; font-weight:900; font-size:14px; color:${c.totalPoints > 0 ? "#0f172a" : "#94a3b8"}; font-variant-numeric:tabular-nums;">${c.totalPoints}</td>
      </tr>
    `;
  }).join("");
}

function renderAdultStandingsAndChartForCurrentStep() {
  adultPlaybackProgress = adultPlaybackRaceIndex;
  updateAdultHBarChartSmooth(adultPlaybackProgress);
  renderAdultMedalTableAtRace(adultPlaybackRaceIndex);
}

// ==========================================================================
//  유튜브용 Full HD (1920×1080 · 16:9 · 60fps) MP4 애니메이션 생성 및 다운로드 엔진
// ==========================================================================
let isMp4Exporting = false;
let mp4MuxerModPromise = null;

function loadMp4MuxerModule() {
  if (!mp4MuxerModPromise) {
    mp4MuxerModPromise = import("https://cdn.jsdelivr.net/npm/mp4-muxer@5.1.3/+esm").catch(err => {
      mp4MuxerModPromise = null;
      throw err;
    });
  }
  return mp4MuxerModPromise;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * 1920×1080 (16:9 Full HD) 가상 좌표계 기준 고화질 프레임 렌더링
 */
function renderBarRaceFrameToCanvas(ctx, cfg) {
  const {
    scale,
    isAdult,
    progress,
    totalRaces,
    finalMaxPts,
    topClub,
    raceLabel,
    displayStandings,
    animYMap,
    smoothingFactor
  } = cfg;

  const W = 1920;
  const H = 1080;
  const fontStack = "'Pretendard', 'Malgun Gothic', -apple-system, BlinkMacSystemFont, sans-serif";

  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  // 1. 전체 배경 (1920x1080)
  ctx.fillStyle = "#f1f5f9";
  ctx.fillRect(0, 0, W, H);

  // 내부 메인 카드 배경
  drawRoundedRectPath(ctx, 24, 20, W - 48, H - 40, 22);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#cbd5e1";
  ctx.stroke();

  // 2. 상단 타이틀 & 현재 진행 경기 배지
  ctx.fillStyle = "#0f172a";
  ctx.font = `900 30px ${fontStack}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const mainTitle = isAdult
    ? "2026 제19회 거제시장배 전국마스터즈 — 성인부(10.25) 클럽 점수 추이"
    : "2026 제19회 거제시장배 전국마스터즈 — 학생부(10.24) 클럽 점수 추이";
  ctx.fillText(mainTitle, 56, 64);

  // 우측 경기 진행 상태 배지
  ctx.font = `800 22px ${fontStack}`;
  const badgeText = raceLabel;
  const badgeW = Math.min(760, Math.max(320, ctx.measureText(badgeText).width + 44));
  const badgeX = W - 56 - badgeW;
  drawRoundedRectPath(ctx, badgeX, 40, badgeW, 48, 12);
  ctx.fillStyle = "#f0f9ff";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#7dd3fc";
  ctx.stroke();
  ctx.fillStyle = "#0369a1";
  ctx.textAlign = "center";
  ctx.fillText(badgeText, badgeX + badgeW / 2, 65);

  // 3. 경기 진행률 프로그레스 바
  const progX = 56;
  const progY = 104;
  const progW = W - 112;
  const progH = 12;
  drawRoundedRectPath(ctx, progX, progY, progW, progH, 6);
  ctx.fillStyle = "#e2e8f0";
  ctx.fill();

  const progRatio = totalRaces > 0 ? Math.max(0, Math.min(1, progress / totalRaces)) : 1;
  if (progRatio > 0) {
    drawRoundedRectPath(ctx, progX, progY, Math.max(12, progW * progRatio), progH, 6);
    const progGrad = ctx.createLinearGradient(progX, 0, progX + progW, 0);
    progGrad.addColorStop(0, "#0284c7");
    progGrad.addColorStop(1, "#2563eb");
    ctx.fillStyle = progGrad;
    ctx.fill();
  }

  // 4. 고정 최대값 스케일 헤더 & 세로 점선 가이드라인
  const labelColX = 56;
  const trackX = 330;
  const trackW = W - 330 - 180; // 우측 점수 영역 180px 확보 (트랙 폭 1410px)
  const scoreColRightX = W - 56;
  const scaleY = 146;

  ctx.font = `800 20px ${fontStack}`;
  ctx.fillStyle = "#64748b";
  ctx.textAlign = "left";
  ctx.fillText(isAdult ? "순위 · 소속팀" : "순위 · 클럽명", labelColX, scaleY);

  ctx.textAlign = "right";
  ctx.fillStyle = "#0284c7";
  ctx.fillText(`최대 ${finalMaxPts}점`, scoreColRightX, scaleY);

  const ticks = [
    { ratio: 0,    label: "0점", align: "left", color: "#64748b" },
    { ratio: 0.25, label: `${Math.round(finalMaxPts * 0.25)}점`, align: "center", color: "#64748b" },
    { ratio: 0.50, label: `${Math.round(finalMaxPts * 0.50)}점`, align: "center", color: "#64748b" },
    { ratio: 0.75, label: `${Math.round(finalMaxPts * 0.75)}점`, align: "center", color: "#64748b" },
    { ratio: 1.0,  label: `최종 최대 ${finalMaxPts}점 (${topClub})`, align: "right", color: "#0284c7" }
  ];

  const rowsStartY = 186;
  const numClubs = Math.max(1, displayStandings.length);
  const availRowsH = H - rowsStartY - 38; // 약 856px
  const rowStride = isAdult
    ? Math.floor(availRowsH / numClubs) // 성인부 10팀: 약 85px
    : Math.floor(availRowsH / numClubs); // 학생부 19팀: 약 45px
  const barHeight = isAdult ? 52 : 31;
  const rowsEndY = rowsStartY + numClubs * rowStride - (rowStride - barHeight);

  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2;
  ticks.forEach(tk => {
    const tx = trackX + trackW * tk.ratio;
    ctx.beginPath();
    ctx.moveTo(tx, rowsStartY - 10);
    ctx.lineTo(tx, rowsEndY + 6);
    ctx.stroke();

    ctx.font = `${tk.ratio === 1 ? "900" : "700"} 19px ${fontStack}`;
    ctx.fillStyle = tk.color;
    ctx.textAlign = tk.align;
    ctx.fillText(tk.label, tx, scaleY);
  });
  ctx.restore();

  // 헤더 구분선
  ctx.beginPath();
  ctx.moveTo(56, 168);
  ctx.lineTo(W - 56, 168);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  ctx.stroke();

  // 5. 각 클럽 행 렌더링 (순위 변동 시 Y좌표 부드러운 지수 보간)
  const drawItems = displayStandings.map((c, idx) => {
    const targetY = rowsStartY + idx * rowStride;
    let currY = animYMap.get(c.team);
    if (currY === undefined) {
      currY = targetY;
    } else {
      currY = currY + (targetY - currY) * smoothingFactor;
      if (Math.abs(targetY - currY) < 0.2) currY = targetY;
    }
    animYMap.set(c.team, currY);
    return { c, idx, currY };
  });

  const fontSizeLabel = isAdult ? 24 : 20;
  const fontSizeScore = isAdult ? 25 : 20.5;
  const barRadius = isAdult ? 10 : 7;

  // 상위 랭크가 위에 그려지도록 역순 렌더링
  for (let i = drawItems.length - 1; i >= 0; i--) {
    const { c, idx, currY } = drawItems[i];
    const rowPad = isAdult ? 8 : 4;
    const rowH = barHeight + rowPad * 2;

    // 우리팀(거제몽꾸·거제야르) 행 주황색 하이라이트 배경
    if (c.isOurTeam) {
      drawRoundedRectPath(ctx, 42, currY - rowPad, W - 84, rowH, 10);
      ctx.fillStyle = "#fff7ed";
      ctx.fill();
      ctx.strokeStyle = "#fdba74";
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    const centerY = currY + barHeight / 2;

    // 클럽명 텍스트 (우리팀 주황색 하이라이트 / 다른 팀 기본 진회색)
    ctx.font = `${c.isOurTeam ? "900" : "800"} ${fontSizeLabel}px ${fontStack}`;
    ctx.fillStyle = c.isOurTeam ? "#c2410c" : "#0f172a";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const teamLabel = `${idx + 1}. ${c.team}`;
    ctx.fillText(teamLabel, labelColX, centerY, trackX - labelColX - 16);

    // 트랙 배경
    drawRoundedRectPath(ctx, trackX, currY, trackW, barHeight, barRadius);
    ctx.fillStyle = "#e2e8f0";
    ctx.fill();

    // 막대 채우기 (우리팀: 주황색 / 다른 팀: 파란색 통일)
    const ratio = finalMaxPts > 0 ? Math.max(0, Math.min(1, c.interpPoints / finalMaxPts)) : 0;
    const fillW = c.interpPoints > 0 ? Math.max(6, trackW * ratio) : 0;
    if (fillW > 0) {
      const grad = ctx.createLinearGradient(trackX, 0, trackX + fillW, 0);
      if (c.isOurTeam) {
        grad.addColorStop(0, "#ea580c");
        grad.addColorStop(1, "#f97316");
      } else {
        grad.addColorStop(0, "#1d4ed8");
        grad.addColorStop(1, "#3b82f6");
      }
      drawRoundedRectPath(ctx, trackX, currY, fillW, barHeight, barRadius);
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // 점수 텍스트
    ctx.font = `900 ${fontSizeScore}px ${fontStack}`;
    ctx.fillStyle = c.isOurTeam ? "#c2410c" : "#0f172a";
    ctx.textAlign = "right";
    ctx.fillText(`${c.displayPoints}점`, scoreColRightX, centerY);
  }

  ctx.restore();
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function exportStandingsAnimationMp4(divisionKey = "student") {
  if (isMp4Exporting) return;
  isMp4Exporting = true;

  const isAdult = divisionKey === "adult";
  const btnId = isAdult ? "btnAdultDownloadMp4" : "btnStudentDownloadMp4";
  const getBtn = () => document.getElementById(btnId);

  const setBtnState = (label, disabled) => {
    const b = getBtn();
    if (b) {
      // 아이콘(<svg>)이 든 문구는 코드에 적힌 고정 문구뿐이므로 HTML 로 넣는다 (글자로 넣으면 코드가 그대로 보인다)
      if (/^<svg[\s>]/.test(label)) b.innerHTML = label;
      else b.textContent = label;
      b.disabled = Boolean(disabled);
    }
  };

  setBtnState("⏳ 1080p HD 준비 중...", true);

  try {
    const totalRaces = isAdult ? ADULT_TOTAL_RACES : STUDENT_TOTAL_RACES;
    const { maxPts: finalMaxPts, topClub } = isAdult ? getAdultFinalMaxInfo() : getStudentFinalMaxInfo();

    // 기본 목표: 유튜브 표준 Full HD 1920x1080 (16:9) @ 60fps, 5Mbps 고화질
    let canvasW = 1920;
    let canvasH = 1080;
    let fps = 60;
    let targetBitrate = 5_000_000; // 5 Mbps (유튜브 1080p60 선명한 텍스트·그래픽 품질)

    const canvas = document.createElement("canvas");
    const animYMap = new Map();

    let mp4Blob = null;
    let fileExt = "mp4";

    if (typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined") {
      try {
        const { Muxer, ArrayBufferTarget } = await loadMp4MuxerModule();

        // 1순위: 1920x1080 @ 60fps (Level 4.2: 2a) -> 2순위: 1920x1080 @ 30fps (Level 4.0: 28) -> 3순위: 1280x720 (Level 3.1/4.0)
        const profileCandidates = [
          { w: 1920, h: 1080, fps: 60, bitrate: 5_000_000, codecs: ["avc1.64002a", "avc1.4d002a", "avc1.42002a"] },
          { w: 1920, h: 1080, fps: 30, bitrate: 4_000_000, codecs: ["avc1.640028", "avc1.4d0028", "avc1.420028", "avc1.64002a"] },
          { w: 1280, h: 720,  fps: 60, bitrate: 3_500_000, codecs: ["avc1.640020", "avc1.4d0020", "avc1.420020", "avc1.640028"] },
          { w: 1280, h: 720,  fps: 30, bitrate: 2_800_000, codecs: ["avc1.64001f", "avc1.4d001f", "avc1.42001f"] }
        ];

        let supportedConfig = null;
        for (const cand of profileCandidates) {
          for (const codecStr of cand.codecs) {
            const cfg = {
              codec: codecStr,
              width: cand.w,
              height: cand.h,
              bitrate: cand.bitrate,
              framerate: cand.fps
            };
            const check = await VideoEncoder.isConfigSupported(cfg);
            if (check && check.supported) {
              supportedConfig = check.config || cfg;
              canvasW = cand.w;
              canvasH = cand.h;
              fps = cand.fps;
              targetBitrate = cand.bitrate;
              break;
            }
          }
          if (supportedConfig) break;
        }

        if (supportedConfig) {
          canvas.width = canvasW;
          canvas.height = canvasH;
          const ctx = canvas.getContext("2d", { alpha: false });
          const scale = canvasW / 1920;

          const introFrames = Math.round(fps * 0.5);  // 0.5초 초기(0점) 대기
          const playFrames = Math.round(fps * 14.0);  // 14.0초 본 경기 진행
          const outroFrames = Math.round(fps * 2.0);  // 2.0초 최종 결과 홀드
          const totalFrames = introFrames + playFrames + outroFrames; // 16.5초 (60fps 기준 990프레임)
          const smoothingFactor = fps >= 60 ? 0.16 : 0.28;

          const drawStepFrame = (frameIndex) => {
            let progress = 0;
            if (frameIndex < introFrames) {
              progress = 0;
            } else if (frameIndex < introFrames + playFrames) {
              const ratio = (frameIndex - introFrames) / (playFrames - 1);
              progress = ratio * totalRaces;
            } else {
              progress = totalRaces;
            }

            const r0 = Math.max(0, Math.min(totalRaces, Math.floor(progress)));
            const r1 = Math.min(totalRaces, r0 + 1);
            const alpha = progress - r0;

            let standings0;
            let standings1;
            if (isAdult) {
              standings0 = getAdultCalculatedAtRace(r0).clubStandings;
              standings1 = r1 === r0 ? standings0 : getAdultCalculatedAtRace(r1).clubStandings;
            } else {
              standings0 = getStudentStandingsAtRace(r0);
              standings1 = r1 === r0 ? standings0 : getStudentStandingsAtRace(r1);
            }

            const displayStandings = buildInterpolatedStandings(standings0, standings1, alpha);
            const intRaceIdx = Math.floor(progress + 1e-6);
            const raceLabel = isAdult
              ? getAdultPlaybackRaceLabel(intRaceIdx)
              : getStudentPlaybackRaceLabel(intRaceIdx);

            renderBarRaceFrameToCanvas(ctx, {
              scale,
              isAdult,
              progress,
              totalRaces,
              finalMaxPts,
              topClub,
              raceLabel,
              displayStandings,
              animYMap,
              smoothingFactor
            });
          };

          const target = new ArrayBufferTarget();
          const muxer = new Muxer({
            target,
            video: {
              codec: "avc",
              width: canvasW,
              height: canvasH
            },
            fastStart: "in-memory"
          });

          let encodeError = null;
          const encoder = new VideoEncoder({
            output: (chunk, meta) => {
              muxer.addVideoChunk(chunk, meta);
            },
            error: (err) => {
              encodeError = err;
            }
          });

          encoder.configure(supportedConfig);

          for (let f = 0; f < totalFrames; f++) {
            if (encodeError) throw encodeError;
            drawStepFrame(f);

            const timestampUs = Math.round((f * 1_000_000) / fps);
            const durationUs = Math.round(1_000_000 / fps);
            const videoFrame = new VideoFrame(canvas, {
              timestamp: timestampUs,
              duration: durationUs
            });
            encoder.encode(videoFrame, { keyFrame: f % (fps * 2) === 0 });
            videoFrame.close();

            if (f % 20 === 0 || f === totalFrames - 1) {
              const pct = Math.round(((f + 1) / totalFrames) * 100);
              setBtnState(`⏳ ${canvasH}p HD 생성 중... (${pct}%)`, true);
              while (encoder.encodeQueueSize > 14) {
                await new Promise(r => setTimeout(r, 4));
              }
              await new Promise(r => setTimeout(r, 0));
            }
          }

          await encoder.flush();
          encoder.close();
          muxer.finalize();

          mp4Blob = new Blob([target.buffer], { type: "video/mp4" });
          fileExt = "mp4";
        }
      } catch (webCodecsErr) {
        console.warn("[MP4Export] WebCodecs path fallback to MediaRecorder:", webCodecsErr);
      }
    }

    // 2순위 폴백: MediaRecorder 스트림 캡처 (1920x1080 Full HD)
    if (!mp4Blob) {
      canvasW = 1920;
      canvasH = 1080;
      fps = 30;
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext("2d", { alpha: false });
      const scale = 1.0;

      const stream = canvas.captureStream(fps);
      const mimeCandidates = [
        "video/mp4;codecs=avc1",
        "video/mp4",
        "video/webm;codecs=vp9",
        "video/webm"
      ];
      const chosenMime = mimeCandidates.find(m => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) || "";
      fileExt = chosenMime.includes("mp4") ? "mp4" : "webm";

      const chunks = [];
      const recorder = new MediaRecorder(stream, {
        ...(chosenMime ? { mimeType: chosenMime } : {}),
        videoBitsPerSecond: 4_500_000
      });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const stoppedPromise = new Promise((resolve) => {
        recorder.onstop = () => resolve();
      });

      recorder.start(200);
      const fallbackFrames = 360; // 12초
      for (let f = 0; f < fallbackFrames; f++) {
        const progress = (f / (fallbackFrames - 1)) * totalRaces;
        const r0 = Math.max(0, Math.min(totalRaces, Math.floor(progress)));
        const r1 = Math.min(totalRaces, r0 + 1);
        const alpha = progress - r0;
        const standings0 = isAdult ? getAdultCalculatedAtRace(r0).clubStandings : getStudentStandingsAtRace(r0);
        const standings1 = r1 === r0 ? standings0 : (isAdult ? getAdultCalculatedAtRace(r1).clubStandings : getStudentStandingsAtRace(r1));
        const displayStandings = buildInterpolatedStandings(standings0, standings1, alpha);
        const intRaceIdx = Math.floor(progress + 1e-6);
        const raceLabel = isAdult ? getAdultPlaybackRaceLabel(intRaceIdx) : getStudentPlaybackRaceLabel(intRaceIdx);

        renderBarRaceFrameToCanvas(ctx, {
          scale,
          isAdult,
          progress,
          totalRaces,
          finalMaxPts,
          topClub,
          raceLabel,
          displayStandings,
          animYMap,
          smoothingFactor: 0.25
        });

        if (f % 10 === 0) {
          const pct = Math.round(((f + 1) / fallbackFrames) * 100);
          setBtnState(`⏳ 1080p HD 녹화 중... (${pct}%)`, true);
        }
        await new Promise(r => setTimeout(r, 1000 / fps));
      }
      recorder.stop();
      await stoppedPromise;
      mp4Blob = new Blob(chunks, { type: chosenMime || "video/mp4" });
    }

    const sizeMb = (mp4Blob.size / (1024 * 1024)).toFixed(2);
    const filename = isAdult
      ? `2026_거제시장배_성인부_팀점수추이_${canvasH}p_HD.${fileExt}`
      : `2026_거제시장배_학생부_클럽점수추이_${canvasH}p_HD.${fileExt}`;

    triggerBlobDownload(mp4Blob, filename);
    setBtnState(`<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg> ${canvasH}p HD 완료 (${sizeMb}MB)`, false);
    setTimeout(() => {
      if (!isMp4Exporting) {
        setBtnState("<svg class='ui-svg-icon' width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><rect x='3' y='3' width='18' height='18' rx='2'/><circle cx='8.5' cy='8.5' r='1.5'/><polyline points='21 15 16 10 5 21'/></svg> HD MP4 저장 (1080p)", false);
      }
    }, 3200);
  } catch (err) {
    console.error("[MP4Export] Error:", err);
    alert("HD MP4 영상 생성 중 오류가 발생했습니다: " + (err?.message || err));
    setBtnState("<svg class='ui-svg-icon' width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><rect x='3' y='3' width='18' height='18' rx='2'/><circle cx='8.5' cy='8.5' r='1.5'/><polyline points='21 15 16 10 5 21'/></svg> HD MP4 저장 (1080p)", false);
  } finally {
    isMp4Exporting = false;
  }
}

function renderAdultPodiumCardsDOM() {
  const box = document.getElementById("adultPodiumCardsContainer");
  if (!box) return;
  const allItems = OUR_TEAM_ADULT_HIGHLIGHTS.podiumAndScoringList || [];
  let list = allItems;
  if (adultPodiumFilterMode === "medal") {
    list = allItems.filter(it => ["1위", "2위", "3위"].includes(it.rank));
  } else if (adultPodiumFilterMode === "거제몽꾸" || adultPodiumFilterMode === "거제야르") {
    list = allItems.filter(it => it.team === adultPodiumFilterMode);
  }

  box.innerHTML = list.map(item => {
    const cardCls = item.rank === "1위"
      ? "is-gold"
      : item.rank === "2위"
        ? "is-silver"
        : item.rank === "3위"
          ? "is-bronze"
          : "is-top6";
    const teamPill = item.team === "거제몽꾸"
      ? `<span class="team-tag-pill mongkku"><span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:#f97316;vertical-align:middle;margin-right:3px;"></span> 거제몽꾸</span>`
      : `<span class="team-tag-pill yareu"><span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:#0284c7;vertical-align:middle;margin-right:3px;"></span> 거제야르</span>`;

    return `
      <div class="podium-spot-card ${cardCls}">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
          <div style="display:inline-flex; align-items:center; gap:6px;">
            <span class="result-rank-badge ${item.badgeClass}">${escapeHtml(item.medal)}</span>
            ${teamPill}
          </div>
          <span class="result-pts-pill">+${item.points}점</span>
        </div>
        <div style="display:flex; align-items:baseline; justify-content:space-between; gap:8px; margin-top:2px;">
          <strong style="font-size:15px; font-weight:900; color:#0f172a;">${escapeHtml(item.name)}</strong>
          <span style="font-size:14.5px; font-weight:900; color:#0284c7; font-variant-numeric:tabular-nums;">${escapeHtml(item.record)}</span>
        </div>
        <div style="font-size:12px; font-weight:700; color:#334155;">
          ${escapeHtml(item.gender)} · ${escapeHtml(item.group)} · ${escapeHtml(item.event)} <span style="color:#64748b;">(#${escapeHtml(item.matchNo)} · ${item.lane}레인)</span>
        </div>
        <div style="font-size:11.5px; font-weight:600; color:#475569; line-height:1.45; border-top:1px dashed #e2e8f0; padding-top:5px;">
          ${escapeHtml(item.note)}
        </div>
      </div>
    `;
  }).join("");
}

function getAdultRankCellInnerHtml(rowState) {
  if (rowState.isExcluded) {
    return `<span style="color:#be123c; font-weight:800; font-size:12px;">-</span>`;
  }
  if (rowState.rank !== null && rowState.rank > 0) {
    const r = rowState.rank;
    const color = r === 1 ? "#b45309" : r === 2 ? "#334155" : r === 3 ? "#9a3412" : r <= 6 ? "#0284c7" : "#475569";
    return `<span style="font-weight:${r <= 6 ? "900" : "700"}; color:${color}; font-variant-numeric:tabular-nums;">${r}</span>`;
  }
  return `<span style="color:#cbd5e1;">-</span>`;
}

function getAdultPointsCellInnerHtml(rowState) {
  if (rowState.isExcluded) {
    return `<span style="color:#cbd5e1;">0</span>`;
  }
  if (rowState.rank !== null && rowState.rank > 0) {
    const pts = rowState.points;
    return `<span style="font-weight:${pts > 0 ? "900" : "600"}; color:${pts > 0 ? "#1d4ed8" : "#94a3b8"}; font-variant-numeric:tabular-nums;">${pts}</span>`;
  }
  return `<span style="color:#cbd5e1;">-</span>`;
}

function recalculateAndPatchAdultResultsDOM() {
  adultStandingsByRaceCache.clear();
  const { calcMap } = getAdultCalculatedAtRace(ADULT_TOTAL_RACES);
  renderAdultStandingsAndChartForCurrentStep();

  const tbody = document.getElementById("adultResultScheduleTableBody");
  if (!tbody) return;

  const trList = [...tbody.querySelectorAll("tr[data-adult-entry-key]")];
  let displayedRankByRowState = null;
  if (adultResRecordSortMode !== "default") {
    const displayedStates = trList.map(tr => calcMap.get(tr.dataset.adultEntryKey)).filter(Boolean);
    displayedRankByRowState = computeDisplayedTableRankMap(
      displayedStates,
      (r) => (!r.isExcluded && r.secNum !== null && r.secNum > 0 ? r.secNum : null)
    );
  }

  trList.forEach(tr => {
    const key = tr.dataset.adultEntryKey;
    const st = calcMap.get(key);
    if (!st) return;

    const rankCell = tr.querySelector("[data-adult-rank-cell]");
    if (rankCell) {
      const rankState = displayedRankByRowState
        ? { isExcluded: st.isExcluded, rank: displayedRankByRowState.get(st) ?? null }
        : st;
      rankCell.innerHTML = getAdultRankCellInnerHtml(rankState);
    }

    const ptsCell = tr.querySelector("[data-adult-pts-cell]");
    if (ptsCell) {
      ptsCell.innerHTML = getAdultPointsCellInnerHtml(st);
    }

    const secInput = tr.querySelector("input[data-adult-sec]");
    if (secInput) {
      secInput.classList.toggle("has-value", st.secNum !== null && st.secNum > 0);
    }

    const noteInput = tr.querySelector("input[data-adult-note]");
    if (noteInput) {
      noteInput.classList.toggle("is-excluded-note", st.isExcluded);
    }
  });
}

function patchAdultInputsAndResultsFromState() {
  const tbody = document.getElementById("adultResultScheduleTableBody");
  if (tbody) {
    tbody.querySelectorAll("tr[data-adult-entry-key]").forEach(tr => {
      const key = tr.dataset.adultEntryKey;
      const inp = adultResultInputs[key] || { sec: "", note: "" };
      const secEl = tr.querySelector("input[data-adult-sec]");
      if (secEl && document.activeElement !== secEl && secEl.value !== String(inp.sec ?? "")) {
        secEl.value = String(inp.sec ?? "");
      }
      const noteEl = tr.querySelector("input[data-adult-note]");
      if (noteEl && document.activeElement !== noteEl && noteEl.value !== String(inp.note ?? "")) {
        noteEl.value = String(inp.note ?? "");
      }
    });
  }
  recalculateAndPatchAdultResultsDOM();
}

function renderAdultScheduleTableRows() {
  const thead = document.getElementById("adultResultScheduleTableHead");
  const tbody = document.getElementById("adultResultScheduleTableBody");
  const titleEl = document.getElementById("adultResultTableTitle");
  if (!thead || !tbody) return;

  adultStandingsByRaceCache.clear();
  const { calcMap, totalCount } = getAdultCalculatedAtRace(ADULT_TOTAL_RACES);
  renderAdultStandingsAndChartForCurrentStep();
  updateAdultPlaybackControlsDOM();

  const activeCols = ADULT_RESULT_COLUMNS.filter(c => visibleAdultResultCols.has(c.key));
  thead.innerHTML = `
    <tr>
      ${activeCols.map(c => {
        if (c.key === "stroke") {
          const strokeHdr = isStrokeShortMode ? "종목*" : c.label;
          const w = isStrokeShortMode ? "64px" : c.width;
          return `<th class="th-clickable-stroke ${isStrokeShortMode ? "is-short-mode" : ""}" data-toggle-stroke-short="1" style="width:${w}; text-align:${c.align};" title="클릭하여 종목 단축모드(종목*) 토글">${escapeHtml(strokeHdr)}</th>`;
        }
        if (c.key === "sec") {
          const isSorted = adultResRecordSortMode !== "default";
          const lbl = getRecordSortHeaderLabel(c.label, adultResRecordSortMode);
          return `<th class="th-sortable-record ${isSorted ? "is-sorted" : ""}" data-adult-record-sort-th="1" style="width:${c.width}; text-align:${c.align};" title="클릭하여 기록순 정렬 (오름차순 ▲ / 내림차순 ▼ / 기본순)">${escapeHtml(lbl)}</th>`;
        }
        if (c.key === "rank" && adultResRecordSortMode !== "default") {
          return `<th class="th-dynamic-rank" style="width:${c.width}; text-align:${c.align};" title="기록 정렬 적용 중: 현재 표시된 테이블 내 랭킹을 표시합니다">등수*</th>`;
        }
        return `<th style="width:${c.width}; text-align:${c.align};">${escapeHtml(c.label)}</th>`;
      }).join("")}
    </tr>
  `;

  const adultSortSel = document.getElementById("adultResSortSelect");
  if (adultSortSel && adultSortSel.value !== adultResRecordSortMode) {
    adultSortSel.value = adultResRecordSortMode;
  }

  let list = [...calcMap.values()];

  if (adultResStrokeFilter !== "all") {
    if (adultResStrokeFilter === "RELAY_ALL") {
      list = list.filter(r => r.isRelay);
    } else {
      list = list.filter(r => r.strokeRaw === adultResStrokeFilter);
    }
  }
  if (adultResGroupFilter !== "all") {
    list = list.filter(r => r.group === adultResGroupFilter);
  }
  if (adultResGenderFilter !== "all") {
    list = list.filter(r => r.gender === adultResGenderFilter);
  }
  if (adultResTeamFilter !== "all") {
    if (adultResTeamFilter === "OUR_ALL") {
      list = list.filter(r => r.isOurTeam);
    } else {
      list = list.filter(r => r.team === adultResTeamFilter);
    }
  }
  if (adultResStatusFilter === "entered") {
    list = list.filter(r => r.rawSec.trim() !== "" || r.rawNote.trim() !== "");
  } else if (adultResStatusFilter === "pending") {
    list = list.filter(r => r.rawSec.trim() === "" && r.rawNote.trim() === "");
  } else if (adultResStatusFilter === "top6") {
    list = list.filter(r => r.rank !== null && r.rank >= 1 && r.rank <= 6);
  } else if (adultResStatusFilter === "medal") {
    list = list.filter(r => r.rank !== null && r.rank >= 1 && r.rank <= 3);
  } else if (adultResStatusFilter === "dq_dns") {
    list = list.filter(r => r.isExcluded);
  }

  if (adultResSearchQuery.trim() !== "") {
    const q = adultResSearchQuery.trim().toLowerCase();
    list = list.filter(r =>
      r.name.toLowerCase().includes(q) ||
      r.team.toLowerCase().includes(q) ||
      r.matchNo.toLowerCase().includes(q) ||
      r.strokeDisplay.toLowerCase().includes(q) ||
      r.group.toLowerCase().includes(q) ||
      r.rawNote.toLowerCase().includes(q)
    );
  }

  const getAdultSecForSort = (r) => (!r.isExcluded && r.secNum !== null && r.secNum > 0 ? r.secNum : null);
  list = sortRowsByRecordMode(
    list,
    adultResRecordSortMode,
    getAdultSecForSort
  );
  const adultTableRankMap = adultResRecordSortMode !== "default"
    ? computeDisplayedTableRankMap(list, getAdultSecForSort)
    : null;

  if (titleEl) {
    titleEl.textContent = `성인부 공식 기록지 원문 전체 데이터 조회 (${list.length}건 표시 중 / 전체 ${totalCount}건)`;
  }

  if (activeCols.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td style="text-align:center; padding:32px 16px; color:#64748b; font-weight:600;">
          표시할 열(항목)을 최소 1개 이상 선택해 주세요.
        </td>
      </tr>
    `;
    return;
  }

  if (list.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${activeCols.length}" style="text-align:center; padding:32px 16px; color:#64748b; font-weight:600;">
          선택한 필터 조건에 해당하는 성인부 대진표 엔트리가 없습니다.
        </td>
      </tr>
    `;
    return;
  }

  const canEditAdult = isCurrentUserAdmin && isAdultEditMode;

  tbody.innerHTML = list.map(r => {
    const rankDisplayState = adultTableRankMap
      ? { isExcluded: r.isExcluded, rank: adultTableRankMap.get(r) ?? null }
      : r;
    const rowCls = r.team === "거제몽꾸"
      ? "team-power-row row-team-mongkku"
      : r.team === "거제야르"
        ? "team-power-row row-team-yareu"
        : "";
    const teamColor = r.team === "거제몽꾸"
      ? "#c2410c"
      : r.team === "거제야르"
        ? "#0369a1"
        : "#334155";

    const strokeLabel = formatStrokeTableLabel(r.strokeDisplay, isStrokeShortMode);
    const secPlainHtml = (!r.rawSec || !r.rawSec.trim())
      ? `<span style="color:#cbd5e1;">-</span>`
      : (r.rawSec === "99'99\"99" || r.rawSec === "88'88\"88")
        ? `<span style="color:#94a3b8; font-size:12px;">${escapeHtml(r.rawSec)}</span>`
        : `<strong style="color:#0f172a; font-variant-numeric:tabular-nums;">${escapeHtml(r.rawSec)}</strong>`;
    const secCellHtml = canEditAdult
      ? `<input type="text" inputmode="decimal" class="adult-sec-input ${r.secNum !== null && r.secNum > 0 ? "has-value" : ""}" data-adult-sec="${escapeHtml(r.entryKey)}" value="${escapeHtml(r.rawSec)}" placeholder="초 (예:28.45)" autocomplete="off">`
      : secPlainHtml;

    const notePlainText = (r.rawNote && r.rawNote.trim()) ? r.rawNote.trim() : "-";
    const notePlainHtml = `<span style="font-size:12px; color:${r.isExcluded ? "#be123c" : "#475569"}; font-weight:${r.isExcluded || r.points > 0 ? "700" : "500"};">${escapeHtml(notePlainText)}</span>`;
    const noteCellHtml = canEditAdult
      ? `<input type="text" class="adult-note-input ${r.isExcluded ? "is-excluded-note" : ""}" data-adult-note="${escapeHtml(r.entryKey)}" value="${escapeHtml(r.rawNote)}" placeholder="실격/불참/비고" autocomplete="off">`
      : notePlainHtml;

    const cellMap = {
      matchNo: `<td style="text-align:center; font-weight:800; color:#0284c7; font-variant-numeric:tabular-nums;">#${escapeHtml(r.matchNo)}</td>`,
      stroke:  `<td style="text-align:center; font-weight:700; color:#334155; white-space:nowrap;">${escapeHtml(strokeLabel)}</td>`,
      gender:  `<td style="text-align:center; font-weight:700; color:#334155;">${escapeHtml(r.genderShort)}</td>`,
      group:   `<td style="text-align:center; font-weight:700; color:#334155; font-variant-numeric:tabular-nums;">${escapeHtml(r.groupNum)}</td>`,
      lane:    `<td style="text-align:center; font-weight:800; color:#334155; font-variant-numeric:tabular-nums;">${r.lane}</td>`,
      name:    `<td class="td-swimmer-name" style="text-align:left; font-weight:${r.isOurTeam ? "900" : "700"}; color:#0f172a;">${formatTableSwimmerNameHtml(r.name, r.isRelay)}</td>`,
      team:    `<td style="text-align:center; font-weight:${r.isOurTeam ? "900" : "700"}; color:${teamColor};">${escapeHtml(r.team)}</td>`,
      sec:     `<td style="text-align:center;">${secCellHtml}</td>`,
      rank:    `<td style="text-align:center;" data-adult-rank-cell="${escapeHtml(r.entryKey)}">${getAdultRankCellInnerHtml(rankDisplayState)}</td>`,
      points:  `<td style="text-align:center;" data-adult-pts-cell="${escapeHtml(r.entryKey)}">${getAdultPointsCellInnerHtml(r)}</td>`,
      note:    `<td style="text-align:left;">${noteCellHtml}</td>`
    };

    return `
      <tr class="${rowCls}" data-adult-entry-key="${escapeHtml(r.entryKey)}" data-row-stroke="${escapeHtml(r.strokeRaw)}" data-row-match="${escapeHtml(r.matchNo)}">
        ${activeCols.map(c => cellMap[c.key]).join("")}
      </tr>
    `;
  }).join("");
  if (currentSubTab === "records") {
    updateRecordsDbPanelsAndIconsDOM();
  }
}

function renderAdultResultAnalysisView(container) {
  startAdultResultsFirestoreListener();

  const adultDivData = getDivisionData("adult");
  const allTeamNames = adultDivData.teams.map(t => t.team);

  const ourColToggleChipsHtml = OUR_TEAM_COLUMNS.map(col => {
    const isChecked = visibleOurTeamCols.has(col.key);
    return `
      <label class="col-toggle-chip ${isChecked ? "is-checked" : ""}">
        <input type="checkbox" data-our-col-key="${col.key}" ${isChecked ? "checked" : ""}>
        <span>${escapeHtml(col.label)}</span>
      </label>
    `;
  }).join("");

  const colToggleChipsHtml = ADULT_RESULT_COLUMNS.map(col => {
    const isChecked = visibleAdultResultCols.has(col.key);
    return `
      <label class="col-toggle-chip ${isChecked ? "is-checked" : ""}">
        <input type="checkbox" data-adult-col-key="${col.key}" ${isChecked ? "checked" : ""}>
        <span>${escapeHtml(col.label)}</span>
      </label>
    `;
  }).join("");

  container.innerHTML = `
    <!-- =============================================================== -->
    <!-- 1. 성인부 팀별 점수 및 메달·우승 집계 (경기 진행 재생 지원)      -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg> 1. 성인부 팀별 점수 및 메달·우승 집계 (전 경기 141레이스 · 492엔트리 공식 결과)</h3>
          <span class="progress-sec-sub">재생 버튼을 누르면 경기번호가 진행됨(1~141경기)에 따라 팀별 점수 변화를 보여주며, 우리팀(거제몽꾸·거제야르)은 주황색 하이라이트, 다른 팀은 파란색 막대로 표시됩니다.</span>
        </div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span id="adultResultEnteredProgressBadge" class="adult-sync-badge" style="background:#eff6ff; border-color:#bfdbfe; color:#1d4ed8;">기록 입력: 492 / 492건 (100.0%)</span>
          <span id="adultResultSyncBadge" class="adult-sync-badge is-synced"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg> 공식 기록지 492 / 492건 완비 · 실시간 동기화</span>
        </div>
      </div>

      <!-- 경기번호 진행 재생(Playback) 컨트롤 바 -->
      <div class="adult-playback-bar">
        <div class="adult-playback-controls">
          <button type="button" class="btn-adult-play" id="btnAdultPlaybackToggle">▶ 재생</button>
          <button type="button" class="btn-adult-step" id="btnAdultPlaybackReset" title="0번 초기 상태로 이동">⏮ 처음</button>
          <button type="button" class="btn-adult-step" id="btnAdultPlaybackPrev" title="한 스텝(1경기) 이전으로 이동">◀ 이전</button>
          <button type="button" class="btn-adult-step" id="btnAdultPlaybackNext" title="한 스텝(1경기) 이후로 이동">다음 ▶</button>
          <button type="button" class="btn-adult-step" id="btnAdultPlaybackEnd" title="최종 경기로 이동">⏭ 최종</button>
          <button type="button" class="btn-adult-mp4" id="btnAdultDownloadMp4" title="유튜브 업로드용 Full HD(1920×1080, 16:9, 60fps) 고화질 MP4 영상으로 다운로드합니다"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg> HD MP4 저장 (1080p)</button>
        </div>
        <div class="adult-playback-slider-wrap">
          <input type="range" class="adult-race-slider" id="adultPlaybackSlider" min="0" max="${ADULT_TOTAL_RACES}" value="${adultPlaybackRaceIndex}">
          <span class="adult-playback-match-info" id="adultPlaybackMatchInfo">${escapeHtml(getAdultPlaybackRaceLabel(adultPlaybackRaceIndex))}</span>
        </div>
      </div>

      <!-- 팀명 · 가로막대그래프(1·2·3위 금은동 / 나머지 파란색) · 총점 -->
      <div class="adult-hbar-wrap">
        <div class="adult-hbar-scale-header">
          <span>순위 · 소속팀</span>
          <div class="adult-hbar-scale-ticks" id="adultHBarScaleTicks"></div>
          <span style="text-align:right; color:#0284c7;" id="adultHBarScaleMaxLabel">최대 303점</span>
        </div>
        <div class="adult-hbar-list" id="adultTeamScoreHBarContainer"></div>
      </div>

      <!-- 메달 개수 및 개인·단체전 우승 횟수·점수 집계표 -->
      <div class="table-responsive">
        <table class="record-table">
          <thead>
            <tr>
              <th style="width: 56px; text-align: center;">순위</th>
              <th style="min-width: 120px; text-align: left;">소속팀</th>
              <th style="width: 68px; text-align: center;">1위  금</th>
              <th style="width: 68px; text-align: center;">2위  은</th>
              <th style="width: 68px; text-align: center;">3위  동</th>
              <th style="width: 72px; text-align: center;">4~6위</th>
              <th style="width: 92px; text-align: center;">개인전 우승</th>
              <th style="width: 92px; text-align: center;">단체전 우승</th>
              <th style="width: 88px; text-align: center;">개인전 점수</th>
              <th style="width: 88px; text-align: center;">단체전 점수</th>
              <th style="width: 88px; text-align: center;">총점</th>
            </tr>
          </thead>
          <tbody id="adultTeamMedalTableBody"></tbody>
        </table>
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 2. 성인부 영법별 · 연령대 그룹별 1위 기록 추이 (6종목 그리드)    -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg> 2. 성인부 영법별 · 연령대 그룹별 1위 기록 추이 (단위: 초)</h3>
          <span class="progress-sec-sub">가로축: 연령대(1그룹~6그룹) · 세로축: 1위 기록(초) · 노란색 강조 점은 우리팀(거제몽꾸) 선수가 그룹 1위를 차지한 종목입니다.</span>
        </div>
      </div>
      <div class="stroke-linecharts-grid">
        ${renderStrokeFirstPlaceLineChartsHtml("adult")}
      </div>
    </section>

    <!-- =============================================================== -->
    <!-- 3. 우리팀 (거제몽꾸 · 거제야르) 성인부 대회 결과 종합 요약       -->
    <!-- =============================================================== -->
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 3. 우리팀 (거제몽꾸 · 거제야르) 성인부 대회 결과 종합 요약 & 명예의 전당</h3>
          <span class="progress-sec-sub">${escapeHtml(ADULT_SHEET_META.scoringRuleIndiv)} / ${escapeHtml(ADULT_SHEET_META.scoringRuleRelay)}</span>
        </div>
      </div>

      <div class="kpi-grid-4">
        <div class="kpi-stat-card highlight-amber">
          <span class="kpi-label"><span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:#f97316;vertical-align:middle;margin-right:3px;"></span> 거제몽꾸 종합 성적</span>
          <span class="kpi-value">195점 (종합 준우승 2위 )</span>
          <span class="kpi-sub">개인 <strong>173점</strong> + 단체 <strong>22점</strong> (1위 10 · 2위 12 · 3위 4 · 4~6위 19건)</span>
        </div>
        <div class="kpi-stat-card highlight-blue">
          <span class="kpi-label"><span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:#0284c7;vertical-align:middle;margin-right:3px;"></span> 거제야르 종합 성적</span>
          <span class="kpi-value">33점 (클럽 9위)</span>
          <span class="kpi-sub">개인 <strong>25점</strong> + 단체 <strong>8점</strong> (2위 3 · 3위 2 · 4~6위 3건, 총 8건 입상)</span>
        </div>
        <div class="kpi-stat-card highlight-emerald">
          <span class="kpi-label"> 우리 클럽 합산(몽꾸+야르)</span>
          <span class="kpi-value">합산 228점 · 53입상</span>
          <span class="kpi-sub">1위 금 10 · 2위 은 15 · 3위 동 6 (총 메달 31개 · 입상률 60.9%)</span>
        </div>
        <div class="kpi-stat-card highlight-purple">
          <span class="kpi-label"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg> 개인전 2관왕(금2) 주인공</span>
          <span class="kpi-value">박슬우 · 이지호 · 송원자</span>
          <span class="kpi-sub">출전 2종목 모두 금메달 (각 14점 만점 획득!)</span>
        </div>
      </div>

      <!-- 우리팀 다득점 에이스 기여도 & 핵심 인사이트 (2열) -->
      <div class="charts-two-col">
        <div class="hbar-chart-box">
          <h4 class="hbar-chart-title">
            <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg> 우리팀 (거제몽꾸 · 거제야르) 주요 다득점 선수 Top 12</span>
            <span style="font-size:11.5px; color:#c2410c;">개인전 198점 + 단체전 30점 = 합산 228점</span>
          </h4>
          <div class="hbar-list">
            <div class="hbar-row">
              <span class="hbar-label">1위 1위  박슬우 (남1·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 100%; background:#eab308;"></div>
                <span class="hbar-bar-text">접영 1위(27"94) + 자유형 1위(25"06)</span>
              </div>
              <span class="hbar-val">14점 (2관왕)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">1위 1위  이지호 (여1·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 100%; background:#eab308;"></div>
                <span class="hbar-bar-text">접영 1위(45"38) + 핀자유형 1위(30"41)</span>
              </div>
              <span class="hbar-val">14점 (2관왕)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">1위 1위  송원자 (여6·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 100%; background:#eab308;"></div>
                <span class="hbar-bar-text">평영 1위(48"13) + 자유형 1위(40"93)</span>
              </div>
              <span class="hbar-val">14점 (2관왕)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">1위 2위  박봉권 (남6·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 85.7%; background:#f59e0b;"></div>
                <span class="hbar-bar-text">배영 1위(7점) + 평영 2위(5점)</span>
              </div>
              <span class="hbar-val">12점 (금1·은1)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">1위 2위  최지희 (여6·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 85.7%; background:#f59e0b;"></div>
                <span class="hbar-bar-text">핀자유형 1위(7점) + 자유형 2위(5점)</span>
              </div>
              <span class="hbar-val">12점 (금1·은1)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">1위 3위  성환용 (남6·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 78.6%; background:#d97706;"></div>
                <span class="hbar-bar-text">핀접영 1위(7점) + 핀자유형 3위(4점)</span>
              </div>
              <span class="hbar-val">11점 (금1·동1)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">1위 <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 박다유 (여4·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 71.4%; background:#ea580c;"></div>
                <span class="hbar-bar-text">배영 1위(7점) + 자유형 4위(3점)</span>
              </div>
              <span class="hbar-val">10점 (금1·4위)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">2위 2위  이지훈 (남1·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 71.4%; background:#0284c7;"></div>
                <span class="hbar-bar-text">접영 2위(5점) + 핀자유형 2위(5점)</span>
              </div>
              <span class="hbar-val">10점 (은2)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">2위 2위  노언영 (여3·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 71.4%; background:#0284c7;"></div>
                <span class="hbar-bar-text">평영 2위(5점) + 자유형 2위(5점)</span>
              </div>
              <span class="hbar-val">10점 (은2)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">2위 3위  안상준 (남4·몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 64.3%; background:#2563eb;"></div>
                <span class="hbar-bar-text">자유형 2위(5점) + 접영 3위(4점)</span>
              </div>
              <span class="hbar-val">9점 (+단체2)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">2위 3위  김애란 (여5·야르)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 64.3%; background:#0369a1;"></div>
                <span class="hbar-bar-text">자유형 2위(5점) + 배영 3위(4점)</span>
              </div>
              <span class="hbar-val">9점 (+단체2)</span>
            </div>
            <div class="hbar-row">
              <span class="hbar-label">2위 <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 이영경·박선화 (몽꾸)</span>
              <div class="hbar-track allow-overflow">
                <div class="hbar-fill" style="width: 57.1%; background:#4f46e5;"></div>
                <span class="hbar-bar-text">이영경(8점) · 박선화(8점) 각각 은1+4위</span>
              </div>
              <span class="hbar-val">각 8점</span>
            </div>
          </div>
        </div>

        <div class="hbar-chart-box" style="display:flex; flex-direction:column; justify-content:space-between; gap:10px;">
          <div>
            <h4 class="hbar-chart-title" style="margin-bottom:8px;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg> 성인부 공식 결과 핵심 인사이트</h4>
            <ul style="margin:0; padding-left:18px; font-size:12.8px; color:#334155; line-height:1.72; font-weight:600;">
              <li><strong>거제몽꾸 종합 준우승(2위 · 195점) 쾌거!</strong>: 3위 TYU(179점)를 16점 차, 4위 팀애옹(163점)을 32점 차로 따돌리며 당당히 <strong>성인부 종합 2위(준우승)</strong>를 차지했습니다. 특히 개인전 득점만 <strong>173점(금 10·은 12·동 4)</strong>을 기록했습니다.</li>
              <li><strong>1그룹·6그룹 절대 강세 및 2관왕 3명 배출</strong>: 1그룹 <strong>박슬우(남1 2관왕)·이지호(여1 2관왕)·이지훈(은2)·조성찬(은1·6위)</strong>과 6그룹 <strong>송원자(여6 2관왕)·박봉권(금1·은1)·최지희(금1·은1)·성환용(금1·동1)</strong>이 출전 종목마다 포디움을 석권했습니다.</li>
              <li><strong>거제야르 알짜배기 33점 (입상 8건)</strong>: 소수 정예로 출전한 <strong>거제야르</strong>는 <strong>김애란(자유형 은·배영 동, 9점)</strong>, <strong>심민경(배영 은, 5점)</strong>, <strong>권순용(자유형 은, 5점)</strong>, <strong>이은희(평영 동, 4점)</strong>, <strong>정서현(배영 5위, 2점)</strong> 및 여자 혼계영·혼성 핀계영(각 5위·4점씩 총 8점)으로 33점을 합작했습니다.</li>
            </ul>
          </div>
        </div>
      </div>

      <!-- 입상 명예의 전당 필터 & 카드 그리드 -->
      <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
        <div style="font-size:13.5px; font-weight:800; color:#0f172a;">
          <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg> 우리팀 (거제몽꾸 · 거제야르) 입상 및 득점 명예의 전당 (총 53건 · 228점)
        </div>
        <div class="result-filter-pills" id="adultPodiumFilterGroup">
          <button type="button" class="result-filter-pill ${adultPodiumFilterMode === "medal" ? "active" : ""}" data-adult-podium-filter="medal">1위 2위 3위  메달리스트 (31건)</button>
          <button type="button" class="result-filter-pill ${adultPodiumFilterMode === "all" ? "active" : ""}" data-adult-podium-filter="all"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg> 전체 입상 1~6위 (53건)</button>
          <button type="button" class="result-filter-pill ${adultPodiumFilterMode === "거제몽꾸" ? "active" : ""}" data-adult-podium-filter="거제몽꾸"><span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:#f97316;vertical-align:middle;margin-right:3px;"></span> 거제몽꾸 입상 (45건)</button>
          <button type="button" class="result-filter-pill ${adultPodiumFilterMode === "거제야르" ? "active" : ""}" data-adult-podium-filter="거제야르"><span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:#0284c7;vertical-align:middle;margin-right:3px;"></span> 거제야르 입상 (8건)</button>
        </div>
      </div>
      <div class="podium-grid-cards" id="adultPodiumCardsContainer"></div>
    </section>

  `;

  updateAdultSyncBadgeDOM();
  renderAdultPodiumCardsDOM();
  renderOurTeamResultRows();
  renderAdultStandingsAndChartForCurrentStep();
  updateAdultPlaybackControlsDOM();
}

// ==========================================================================
//  TAB 4: 기록지DB (학생부 843건 / 성인부 492건 공식 기록지 원문 전체 데이터 조회)
// 상단 ' 거제시장배 2026' 우측 아이콘 바 (열설정 / 필터 / 검색 / 관리자 수정모드)
// 한 번에 1개 패널만 열림 (기본: 모두 닫힘)
// ==========================================================================
let activeRecordsDbPanel = null; // null | 'columns' | 'filter' | 'search'
let isCurrentUserAdmin = false;

// 결과 DB를 바꾸는 버튼(OCR·엑셀 입력)은 관리자에게만 보이게 한다. 가상모드는 연습용 문서라 허용.
function syncCompAdminClass() {
  document.documentElement.classList.toggle("is-comp-admin", isCurrentUserAdmin || IS_VIRTUAL_OCR_MODE);
}
let isAdultEditMode = false;

function initCompResultAuthWatcher() {
  import("./auth.js?v=20261208v2").then(mod => {
    const applyAuth = () => {
      const nextAdmin = Boolean(mod.isAdmin());
      const changed = nextAdmin !== isCurrentUserAdmin;
      isCurrentUserAdmin = nextAdmin;
      syncCompAdminClass();
      if (!isCurrentUserAdmin && isAdultEditMode) {
        isAdultEditMode = false;
      }
      if (changed) {
        updateRecordsDbPanelsAndIconsDOM();
        if (currentSubTab === "records" && currentDivision === "adult") {
          renderAdultScheduleTableRows();
        }
      } else {
        postRecordsDbHeaderStateToParent();
      }
    };
    mod.initAuth({
      onAuthChange: () => applyAuth()
    });
    applyAuth();
  }).catch(() => {});
}

function getRecordsDbIndicatorFlags() {
  if (currentDivision === "adult") {
    const visibleColCount = visibleAdultResultCols.size;
    const totalColCount = ADULT_RESULT_COLUMNS.length;
    const hasCustomCols = visibleColCount !== totalColCount;
    const hasActiveFilter = (
      adultResStrokeFilter !== "all" ||
      adultResGroupFilter !== "all" ||
      adultResGenderFilter !== "all" ||
      adultResTeamFilter !== "all" ||
      adultResStatusFilter !== "all" ||
      adultResRecordSortMode !== "default"
    );
    const hasSearchQuery = adultResSearchQuery.trim() !== "";
    return { hasCustomCols, visibleColCount, totalColCount, hasActiveFilter, hasSearchQuery };
  }
  const visibleColCount = visibleRawSheetCols.size;
  const totalColCount = RAW_SHEET_COLUMNS.length;
  const hasCustomCols = visibleColCount !== totalColCount;
  const hasActiveFilter = (
    rawSheetStrokeFilter !== "all" ||
    rawSheetGroupFilter !== "all" ||
    rawSheetTeamFilter !== "all" ||
    rawSheetRankFilter !== "all" ||
    rawSheetRecordSortMode !== "default"
  );
  const hasSearchQuery = rawSheetSearchQuery.trim() !== "";
  return { hasCustomCols, visibleColCount, totalColCount, hasActiveFilter, hasSearchQuery };
}

function postRecordsDbHeaderStateToParent() {
  if (!window.parent || window.parent === window) return;
  const { hasCustomCols, visibleColCount, totalColCount, hasActiveFilter, hasSearchQuery } = getRecordsDbIndicatorFlags();
  try {
    window.parent.postMessage({
      type: "GMDC_RECORDS_DB_HEADER_STATE",
      // 거제 외 대회는 기록지DB 자체 검색창을 쓰므로 상위 화면의 열설정·필터·검색 아이콘을 띄우지 않는다
      isRecordsTab: currentSubTab === "records" && ACTIVE_COMP_ID === "geoje-2026",
      division: currentDivision,
      activePanel: activeRecordsDbPanel,
      isAdmin: isCurrentUserAdmin,
      isEditMode: isCurrentUserAdmin && isAdultEditMode,
      hasCustomCols,
      visibleColCount,
      totalColCount,
      hasActiveFilter,
      hasSearchQuery
    }, window.location.origin);
  } catch (e) {}
}

function isParentMobileHeaderVisible() {
  if (window.self === window.top) return false;
  try {
    const parentDoc = window.top.document;
    const mobileHdr = parentDoc && parentDoc.querySelector(".spa-mobile-header");
    if (mobileHdr) {
      return window.top.getComputedStyle(mobileHdr).display !== "none";
    }
    return window.top.innerWidth <= 900;
  } catch (e) {
    return false;
  }
}

function syncRecordsDbStickyOffset() {
  if (currentSubTab !== "records") return;
  const shell = document.getElementById("recordsDbStickyShell");
  if (!shell) return;
  const h = Math.ceil(shell.getBoundingClientRect().height + 24);
  document.documentElement.style.setProperty("--records-sticky-offset", `${Math.max(16, h)}px`);
}

function updateRecordsDbPanelsAndIconsDOM() {
  const isParentMobile = isParentMobileHeaderVisible();
  document.body.classList.toggle("is-parent-mobile", isParentMobile);

  const container = document.getElementById("viewContainerRecords");
  const { hasCustomCols, visibleColCount, totalColCount, hasActiveFilter, hasSearchQuery } = getRecordsDbIndicatorFlags();

  if (container) {
    container.querySelectorAll("[data-records-panel-box]").forEach(box => {
      const pName = box.getAttribute("data-records-panel-box");
      box.classList.toggle("is-open", pName === activeRecordsDbPanel);
    });

    container.querySelectorAll("[data-records-panel-btn]").forEach(btn => {
      const pName = btn.getAttribute("data-records-panel-btn");
      btn.classList.toggle("is-active", pName === activeRecordsDbPanel);
      if (pName === "columns") {
        btn.classList.toggle("has-indicator", hasCustomCols);
        const colBadge = btn.querySelector("[data-records-col-badge]");
        if (colBadge) {
          colBadge.style.display = hasCustomCols ? "inline-flex" : "none";
          colBadge.textContent = `${visibleColCount}/${totalColCount}`;
        }
      }
      if (pName === "filter") btn.classList.toggle("has-indicator", hasActiveFilter);
      if (pName === "search") btn.classList.toggle("has-indicator", hasSearchQuery);
    });

    const editBtn = container.querySelector("#btnRecordsDesktopEditToggle");
    if (editBtn) {
      const canShowEdit = currentDivision === "adult" && isCurrentUserAdmin;
      editBtn.style.display = canShowEdit ? "inline-flex" : "none";
      editBtn.classList.toggle("is-edit-active", isCurrentUserAdmin && isAdultEditMode);
    }

    const editBanner = container.querySelector("#recordsDbAdminEditBanner");
    if (editBanner) {
      editBanner.style.display = (currentDivision === "adult" && isCurrentUserAdmin && isAdultEditMode) ? "flex" : "none";
    }

    const shell = container.querySelector("#recordsDbStickyShell");
    if (shell) {
      const hasOpenContent = Boolean(activeRecordsDbPanel) || (currentDivision === "adult" && isCurrentUserAdmin && isAdultEditMode);
      shell.classList.toggle("is-empty-shell", isParentMobile && !hasOpenContent);
    }
  }

  postRecordsDbHeaderStateToParent();
  requestAnimationFrame(() => syncRecordsDbStickyOffset());
}

function toggleRecordsDbPanel(panelName) {
  if (!["columns", "filter", "search"].includes(panelName)) return;
  activeRecordsDbPanel = activeRecordsDbPanel === panelName ? null : panelName;
  updateRecordsDbPanelsAndIconsDOM();
  if (activeRecordsDbPanel === "search") {
    requestAnimationFrame(() => {
      const inp = document.getElementById(currentDivision === "adult" ? "adultResSearchInput" : "rawSheetSearchInput");
      inp?.focus();
    });
  }
}

function toggleAdultRecordsEditMode() {
  if (!isCurrentUserAdmin || currentDivision !== "adult") return;
  isAdultEditMode = !isAdultEditMode;
  updateRecordsDbPanelsAndIconsDOM();
  renderAdultScheduleTableRows();
}

function buildRecordsDbDesktopTopBarHtml() {
  const { hasCustomCols, visibleColCount, totalColCount, hasActiveFilter, hasSearchQuery } = getRecordsDbIndicatorFlags();
  const canShowEdit = currentDivision === "adult" && isCurrentUserAdmin;
  const isEditOn = canShowEdit && isAdultEditMode;

  return `
    <div class="records-db-desktop-bar">
      <span class="records-db-brand-title"><img src="logo-swimmer.svg?v=20261129v25" alt="" width="21" height="21" style="display:block;flex-shrink:0;"><span>${escapeHtml(ACTIVE_COMP.shortTitle || ACTIVE_COMP.title)}</span></span>
      <div class="records-db-icon-group">
        <button type="button" class="btn-records-top-icon ${activeRecordsDbPanel === "columns" ? "is-active" : ""} ${hasCustomCols ? "has-indicator" : ""}" data-records-panel-btn="columns" title="표시 열 설정 (현재 ${visibleColCount}/${totalColCount}개 열 표시 중)">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2"></rect>
            <line x1="9" y1="3" x2="9" y2="21"></line>
            <line x1="15" y1="3" x2="15" y2="21"></line>
          </svg>
          <span class="btn-icon-label">표시열</span>
          <span class="col-edit-badge" data-records-col-badge style="display: ${hasCustomCols ? "inline-flex" : "none"};">${visibleColCount}/${totalColCount}</span>
        </button>
        <button type="button" class="btn-records-top-icon ${activeRecordsDbPanel === "filter" ? "is-active" : ""} ${hasActiveFilter ? "has-indicator" : ""}" data-records-panel-btn="filter" title="조건 필터">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
          </svg>
          <span class="btn-icon-label">필터</span>
          <span class="icon-dot"></span>
        </button>
        <button type="button" class="btn-records-top-icon ${activeRecordsDbPanel === "search" ? "is-active" : ""} ${hasSearchQuery ? "has-indicator" : ""}" data-records-panel-btn="search" title="선수·팀·경기번호 검색">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <span class="btn-icon-label">검색</span>
          <span class="icon-dot"></span>
        </button>
        <button type="button" class="btn-records-top-icon ${isEditOn ? "is-edit-active" : ""}" id="btnRecordsDesktopEditToggle" data-records-edit-toggle="1" title="기록 수정모드 토글 (관리자 전용)" style="display: ${canShowEdit ? "inline-flex" : "none"};">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 20h9"></path>
            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
          </svg>
          <span class="btn-icon-label">수정모드</span>
        </button>
      </div>
    </div>
  `;
}

function renderRecordsDbView() {
  const container = document.getElementById("viewContainerRecords");
  if (!container) return;

  if (currentDivision === "adult") {
    startAdultResultsFirestoreListener();
    const adultDivData = getDivisionData("adult");
    const allTeamNames = adultDivData.teams.map(t => t.team);

    const colToggleChipsHtml = ADULT_RESULT_COLUMNS.map(col => {
      const isChecked = visibleAdultResultCols.has(col.key);
      return `
        <label class="col-toggle-chip ${isChecked ? "is-checked" : ""}">
          <input type="checkbox" data-adult-col-key="${col.key}" ${isChecked ? "checked" : ""}>
          <span>${escapeHtml(col.label)}</span>
        </label>
      `;
    }).join("");

    const canEditAdult = isCurrentUserAdmin && isAdultEditMode;

    container.innerHTML = `
      <section class="records-db-page-section" id="adultScheduleTableSection">
        <div class="records-db-sticky-shell" id="recordsDbStickyShell">
          ${buildRecordsDbDesktopTopBarHtml()}

          <div class="records-db-admin-edit-banner" id="recordsDbAdminEditBanner" style="display: ${canEditAdult ? "flex" : "none"};">
            <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg> 관리자 기록 수정모드 활성화 중 (기록·비고 입력 시 즉시 반영)</span>
            <button type="button" class="col-preset-btn" id="btnResetAdultOfficialRecords" title="공식 기록지 원문 기록으로 전체 복원"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> 공식 기록 원문 복원</button>
          </div>

          <!-- 1. 열설정 패널 -->
          <div class="records-db-single-panel ${activeRecordsDbPanel === "columns" ? "is-open" : ""}" data-records-panel-box="columns">
            <div class="records-db-panel-header">
              <span class="records-db-panel-title"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg> 표시 열 항목 설정</span>
              <button type="button" class="btn-records-panel-close" data-close-records-panel="1">닫기 ✕</button>
            </div>
            <div class="col-toggle-bar" id="adultResultColToggleBar">
              <div class="col-toggle-left">
                ${colToggleChipsHtml}
              </div>
              <div class="col-toggle-presets">
                <button type="button" class="col-preset-btn" data-adult-col-preset="all">전체 열 표시</button>
                <button type="button" class="col-preset-btn" data-adult-col-preset="compact">기본 열만 (6개)</button>
              </div>
            </div>
          </div>

          <!-- 2. 필터 패널 -->
          <div class="records-db-single-panel ${activeRecordsDbPanel === "filter" ? "is-open" : ""}" data-records-panel-box="filter">
            <div class="records-db-panel-header">
              <span class="records-db-panel-title"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 조건별 필터 및 정렬</span>
              <button type="button" class="btn-records-panel-close" data-close-records-panel="1">닫기 ✕</button>
            </div>
            <section class="toolbar">
              <div class="toolbar-left">
                <div class="filter-group">
                  <select id="adultResStrokeSelect" class="filter-select" aria-label="성인부 종목 필터">
                    <option value="all" ${adultResStrokeFilter === "all" ? "selected" : ""}>전체 종목</option>
                    <option value="핀접영" ${adultResStrokeFilter === "핀접영" ? "selected" : ""}>핀접영 50m</option>
                    <option value="배영" ${adultResStrokeFilter === "배영" ? "selected" : ""}>배영 50m</option>
                    <option value="접영" ${adultResStrokeFilter === "접영" ? "selected" : ""}>접영 50m</option>
                    <option value="핀자유형" ${adultResStrokeFilter === "핀자유형" ? "selected" : ""}>핀자유형 50m</option>
                    <option value="평영" ${adultResStrokeFilter === "평영" ? "selected" : ""}>평영 50m</option>
                    <option value="자유형" ${adultResStrokeFilter === "자유형" ? "selected" : ""}>자유형 50m</option>
                    <option value="RELAY_ALL" ${adultResStrokeFilter === "RELAY_ALL" ? "selected" : ""}>단체전 전체 (계영·혼계영·핀계영)</option>
                  </select>
                </div>

                <div class="filter-group">
                  <select id="adultResGroupSelect" class="filter-select" aria-label="성인부 그룹 필터">
                    <option value="all" ${adultResGroupFilter === "all" ? "selected" : ""}>모든 그룹</option>
                    ${ADULT_GROUPS.map(g => `<option value="${g}" ${adultResGroupFilter === g ? "selected" : ""}>${g}</option>`).join("")}
                    <option value="단체" ${adultResGroupFilter === "단체" ? "selected" : ""}>단체전</option>
                  </select>
                </div>

                <div class="filter-group">
                  <select id="adultResGenderSelect" class="filter-select" aria-label="성인부 성별 필터">
                    <option value="all" ${adultResGenderFilter === "all" ? "selected" : ""}>전체 성별</option>
                    <option value="남자" ${adultResGenderFilter === "남자" ? "selected" : ""}>남자</option>
                    <option value="여자" ${adultResGenderFilter === "여자" ? "selected" : ""}>여자</option>
                    <option value="혼성" ${adultResGenderFilter === "혼성" ? "selected" : ""}>혼성</option>
                  </select>
                </div>

                <div class="filter-group">
                  <select id="adultResTeamSelect" class="filter-select" aria-label="성인부 소속팀 필터">
                    <option value="all" ${adultResTeamFilter === "all" ? "selected" : ""}>모든 소속팀</option>
                    <option value="OUR_ALL" ${adultResTeamFilter === "OUR_ALL" ? "selected" : ""}>우리팀 전체 (거제몽꾸 + 거제야르)</option>
                    <option value="거제몽꾸" ${adultResTeamFilter === "거제몽꾸" ? "selected" : ""}>거제몽꾸</option>
                    <option value="거제야르" ${adultResTeamFilter === "거제야르" ? "selected" : ""}>거제야르</option>
                    ${allTeamNames.filter(t => !OUR_TEAMS.has(t)).map(t => `<option value="${escapeHtml(t)}" ${adultResTeamFilter === t ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
                  </select>
                </div>

                <div class="filter-group">
                  <select id="adultResStatusSelect" class="filter-select" aria-label="성인부 입력 상태 필터">
                    <option value="all" ${adultResStatusFilter === "all" ? "selected" : ""}>전체 엔트리 (492건)</option>
                    <option value="top6" ${adultResStatusFilter === "top6" ? "selected" : ""}>1~6위 입상(득점)자만</option>
                    <option value="medal" ${adultResStatusFilter === "medal" ? "selected" : ""}>1~3위 메달리스트만</option>
                    <option value="dq_dns" ${adultResStatusFilter === "dq_dns" ? "selected" : ""}>실격 · 불참만</option>
                  </select>
                </div>

                <div class="filter-group">
                  <select id="adultResSortSelect" class="filter-select" aria-label="성인부 정렬 방식">
                    <option value="default" ${adultResRecordSortMode === "default" ? "selected" : ""}>정렬: 경기번호순 (기본)</option>
                    <option value="record_asc" ${adultResRecordSortMode === "record_asc" ? "selected" : ""}><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> 기록 오름차순 (빠른순 ▲)</option>
                    <option value="record_desc" ${adultResRecordSortMode === "record_desc" ? "selected" : ""}><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> 기록 내림차순 (느린순 ▼)</option>
                  </select>
                </div>
              </div>
            </section>
          </div>

          <!-- 3. 검색 패널 -->
          <div class="records-db-single-panel ${activeRecordsDbPanel === "search" ? "is-open" : ""}" data-records-panel-box="search">
            <div class="records-db-panel-header">
              <span class="records-db-panel-title"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg> 선수명 · 소속팀 · 경기번호 검색</span>
              <button type="button" class="btn-records-panel-close" data-close-records-panel="1">닫기 ✕</button>
            </div>
            <section class="toolbar">
              <div class="toolbar-left" style="width: 100%;">
                <div class="search-box" style="flex: 1; max-width: 100%;">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="11" cy="11" r="8"></circle>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                  </svg>
                  <input type="text" id="adultResSearchInput" value="${escapeHtml(adultResSearchQuery)}" placeholder="선수명, 소속팀, 경기번호(#1, #3-1) 검색..." autocomplete="off">
                </div>
              </div>
            </section>
            <div style="display:flex;align-items:center;gap:8px;margin-top:8px;padding-top:8px;border-top:1px dashed #e2e8f0;flex-wrap:wrap;">
              <button type="button" data-open-records-ocr="1" style="flex:1;min-width:130px;padding:8px 12px;border-radius:8px;border:none;background:#0284c7;color:#ffffff;font-size:12.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;">📷 OCR 촬영/입력</button>
              <button type="button" data-open-records-excel="1" style="flex:1;min-width:130px;padding:8px 12px;border-radius:8px;border:none;background:#059669;color:#ffffff;font-size:12.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;">📊 엑셀 입력</button>
            </div>
          </div>
        </div>

        <div class="table-responsive records-db-table-scroll" id="recordsDbTableScroll">
          <table class="record-table">
            <thead id="adultResultScheduleTableHead"></thead>
            <tbody id="adultResultScheduleTableBody"></tbody>
          </table>
        </div>
      </section>
    `;

    renderAdultScheduleTableRows();
    updateAdultSyncBadgeDOM();
    updateRecordsDbPanelsAndIconsDOM();
    return;
  }

  // 학생부 기록지DB (843건)
  const uniqueGroups = [...new Set(VERIFIED_SHEET_RESULTS.map(r => `${r.gender} ${r.group}`))];
  const uniqueTeams = [...new Set(VERIFIED_SHEET_RESULTS.map(r => r.team.replace("(중등)", "").trim()))].sort((a, b) => a.localeCompare(b, "ko"));

  const colToggleChipsHtml = RAW_SHEET_COLUMNS.map(col => {
    const isChecked = visibleRawSheetCols.has(col.key);
    return `
      <label class="col-toggle-chip ${isChecked ? "is-checked" : ""}">
        <input type="checkbox" data-raw-col-key="${col.key}" ${isChecked ? "checked" : ""}>
        <span>${escapeHtml(col.label)}</span>
      </label>
    `;
  }).join("");

  container.innerHTML = `
    <section class="records-db-page-section" id="studentRawSheetSection">
      <div class="records-db-sticky-shell" id="recordsDbStickyShell">
        ${buildRecordsDbDesktopTopBarHtml()}

        <!-- 1. 열설정 패널 -->
        <div class="records-db-single-panel ${activeRecordsDbPanel === "columns" ? "is-open" : ""}" data-records-panel-box="columns">
          <div class="records-db-panel-header">
            <span class="records-db-panel-title"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg> 표시 열 항목 설정</span>
            <button type="button" class="btn-records-panel-close" data-close-records-panel="1">닫기 ✕</button>
          </div>
          <div class="col-toggle-bar" id="rawSheetColToggleBar">
            <div class="col-toggle-left">
              ${colToggleChipsHtml}
            </div>
            <div class="col-toggle-presets">
              <button type="button" class="col-preset-btn" data-col-preset="all">전체 열 표시</button>
              <button type="button" class="col-preset-btn" data-col-preset="compact">기본 열만 (6개)</button>
            </div>
          </div>
        </div>

        <!-- 2. 필터 패널 -->
        <div class="records-db-single-panel ${activeRecordsDbPanel === "filter" ? "is-open" : ""}" data-records-panel-box="filter">
          <div class="records-db-panel-header">
            <span class="records-db-panel-title"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 조건별 필터 및 정렬</span>
            <button type="button" class="btn-records-panel-close" data-close-records-panel="1">닫기 ✕</button>
          </div>
          <section class="toolbar">
            <div class="toolbar-left">
              <div class="filter-group">
                <select id="rawSheetStrokeSelect" class="filter-select" aria-label="기록지 종목 필터">
                  <option value="all" ${rawSheetStrokeFilter === "all" ? "selected" : ""}>전체 종목 (6종목)</option>
                  <option value="계영 200m" ${rawSheetStrokeFilter === "계영 200m" ? "selected" : ""}>계영 200m (단체)</option>
                  <option value="접영" ${rawSheetStrokeFilter === "접영" ? "selected" : ""}>접영 50m</option>
                  <option value="배영" ${rawSheetStrokeFilter === "배영" ? "selected" : ""}>배영 50m</option>
                  <option value="평영" ${rawSheetStrokeFilter === "평영" ? "selected" : ""}>평영 50m</option>
                  <option value="자유형" ${rawSheetStrokeFilter === "자유형" ? "selected" : ""}>자유형 50m</option>
                  <option value="혼계영 200m" ${rawSheetStrokeFilter === "혼계영 200m" ? "selected" : ""}>혼계영 200m (단체)</option>
                </select>
              </div>

              <div class="filter-group">
                <select id="rawSheetGroupSelect" class="filter-select" aria-label="기록지 그룹 필터">
                  <option value="all" ${rawSheetGroupFilter === "all" ? "selected" : ""}>모든 성별·그룹</option>
                  ${uniqueGroups.map(g => `<option value="${escapeHtml(g)}" ${rawSheetGroupFilter === g ? "selected" : ""}>${escapeHtml(g)}</option>`).join("")}
                </select>
              </div>

              <div class="filter-group">
                <select id="rawSheetTeamSelect" class="filter-select" aria-label="기록지 소속팀 필터">
                  <option value="all" ${rawSheetTeamFilter === "all" ? "selected" : ""}>모든 소속팀</option>
                  <option value="거제야르" ${rawSheetTeamFilter === "거제야르" ? "selected" : ""}>거제야르 (우리팀)</option>
                  ${uniqueTeams.filter(t => t !== "거제야르").map(t => `<option value="${escapeHtml(t)}" ${rawSheetTeamFilter === t ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
                </select>
              </div>

              <div class="filter-group">
                <select id="rawSheetRankSelect" class="filter-select" aria-label="기록지 순위 필터">
                  <option value="all" ${rawSheetRankFilter === "all" ? "selected" : ""}>전체 순위 결과</option>
                  <option value="top6" ${rawSheetRankFilter === "top6" ? "selected" : ""}>1~6위 입상(득점)자만</option>
                  <option value="medal" ${rawSheetRankFilter === "medal" ? "selected" : ""}>1~3위 메달리스트만</option>
                  <option value="dq_dns" ${rawSheetRankFilter === "dq_dns" ? "selected" : ""}>실격 · 불참만</option>
                </select>
              </div>

              <div class="filter-group">
                <select id="rawSheetSortSelect" class="filter-select" aria-label="기록지 정렬 방식">
                  <option value="default" ${rawSheetRecordSortMode === "default" ? "selected" : ""}>정렬: 경기번호순 (기본)</option>
                  <option value="record_asc" ${rawSheetRecordSortMode === "record_asc" ? "selected" : ""}><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> 기록 오름차순 (빠른순 ▲)</option>
                  <option value="record_desc" ${rawSheetRecordSortMode === "record_desc" ? "selected" : ""}><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> 기록 내림차순 (느린순 ▼)</option>
                </select>
              </div>
            </div>
          </section>
        </div>

        <!-- 3. 검색 패널 -->
        <div class="records-db-single-panel ${activeRecordsDbPanel === "search" ? "is-open" : ""}" data-records-panel-box="search">
          <div class="records-db-panel-header">
            <span class="records-db-panel-title"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg> 선수명 · 소속팀 · 경기번호 검색</span>
            <button type="button" class="btn-records-panel-close" data-close-records-panel="1">닫기 ✕</button>
          </div>
          <section class="toolbar">
            <div class="toolbar-left" style="width: 100%;">
              <div class="search-box" style="flex: 1; max-width: 100%;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <circle cx="11" cy="11" r="8"></circle>
                  <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                </svg>
                <input type="text" id="rawSheetSearchInput" placeholder="선수 이름, 소속팀, 경기번호(예: 45-2) 검색..." autocomplete="off" value="${escapeHtml(rawSheetSearchQuery)}">
              </div>
            </div>
          </section>
          <div style="display:flex;align-items:center;gap:8px;margin-top:8px;padding-top:8px;border-top:1px dashed #e2e8f0;flex-wrap:wrap;">
            <button type="button" data-open-records-ocr="1" style="flex:1;min-width:130px;padding:8px 12px;border-radius:8px;border:none;background:#0284c7;color:#ffffff;font-size:12.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;">📷 OCR 촬영/입력</button>
            <button type="button" data-open-records-excel="1" style="flex:1;min-width:130px;padding:8px 12px;border-radius:8px;border:none;background:#059669;color:#ffffff;font-size:12.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;">📊 엑셀 입력</button>
          </div>
        </div>
      </div>

      <div class="table-responsive records-db-table-scroll" id="recordsDbTableScroll">
        <table class="record-table">
          <thead id="verifiedSheetTableHead"></thead>
          <tbody id="verifiedSheetTableBody"></tbody>
        </table>
      </div>
    </section>
  `;

  renderAllVerifiedSheetRows();
  updateRecordsDbPanelsAndIconsDOM();
}


function renderGenericNoDataCard(container, icon, title, desc) {
  if (!container) return;
  container.innerHTML = `
    <section class="progress-card-section" style="text-align:center; padding:64px 20px;">
      <div style="font-size:40px; margin-bottom:12px;">${icon}</div>
      <h3 style="margin:0 0 8px; font-size:20px; font-weight:900; color:#1e293b;">자료 없음</h3>
      <p style="margin:0; font-size:14px; color:#64748b; font-weight:600;">${escapeHtml(title)} — ${escapeHtml(desc)}</p>
    </section>
  `;
}

// ---- 진행요약 범위: 진행요약을 합친 대회(combinedProgress)는 전체 / 성인부 / 학생부 중 고른다 ----
const PROGRESS_SCOPE_LABEL = { all: "전체", adult: "성인부", student: "학생부" };
/** 진행요약 범위 이름: 대회가 부 이름을 따로 정했으면 그 이름 (예: 경남은 성인부 대신 '일반부' — 대진표와 같게) */
function progressScopeLabel(s) {
  if (s === "all") return "전체";
  return (ACTIVE_COMP.divisionLabels && ACTIVE_COMP.divisionLabels[s]) || PROGRESS_SCOPE_LABEL[s] || "";
}

function isCombinedProgress() {
  return Boolean(ACTIVE_COMP.combinedProgress) && currentSubTab === "progress" && ACTIVE_COMP_ID !== "geoje-2026";
}

function progressScopeNow() {
  return isCombinedProgress() ? progressScope : currentDivision;
}

function divisionsOfScope(scope) {
  return scope === "all" ? ["student", "adult"] : [scope];
}

/** 범위의 경기 목록 (전체면 대회 진행 순서: 전체 순서 번호가 있으면 그 순서, 없으면 학생부 → 성인부) */
function racesOfScope(scope) {
  const list = [];
  for (const div of divisionsOfScope(scope)) {
    const races = div === "adult" ? ADULT_RACES_DATA : STUDENT_RACES_DATA;
    races.forEach(r => list.push({ race: r, div }));
  }
  if (scope === "all" && list.every(x => typeof x.race.global_order === "number")) {
    list.sort((a, b) => a.race.global_order - b.race.global_order);
  }
  return list;
}

function renderDynamicProgressSummary(container, scope = currentDivision) {
  if (!container) return;
  const items = racesOfScope(scope);
  const races = items.map(x => x.race);
  const scopeLabel = progressScopeLabel(scope);
  const showDiv = scope === "all";
  const totalRaces = races.length;
  const totalLanes = races.reduce((acc, r) => acc + (r.lanes ? r.lanes.length : 0), 0);
  const ourItems = items.filter(x => (x.race.lanes || []).some(l => OUR_TEAMS.has(String(l.team || "").trim())));
  const teams = new Set();
  const byStroke = new Map();
  for (const r of races) {
    const sk = `${r.stroke} ${r.distance}`.trim();
    if (!byStroke.has(sk)) byStroke.set(sk, { stroke: sk, races: 0, entries: 0, isRelay: r.is_relay });
    const row = byStroke.get(sk);
    row.races += 1;
    row.entries += (r.lanes ? r.lanes.length : 0);
    for (const l of (r.lanes || [])) {
      if (l.team && !["개인", "개인출전"].includes(String(l.team).trim())) teams.add(l.team);   // 개인은 팀이 아니다
    }
  }
  const strokeRowsHtml = Array.from(byStroke.values()).map((s, idx) => `
    <tr>
      <td style="text-align:center; font-weight:700;">${idx + 1}</td>
      <td style="font-weight:800; color:#0f172a;">${escapeHtml(s.stroke)} ${s.isRelay ? '<span style="font-size:11px;color:#0284c7;background:#e0f2fe;padding:1px 6px;border-radius:999px;margin-left:4px;">단체</span>' : ''}</td>
      <td style="text-align:center; font-weight:700;">${s.races}경기</td>
      <td style="text-align:center;">${s.entries}명/팀</td>
    </tr>
  `).join("");

  const ourRowsHtml = ourItems.length > 0
    ? ourItems.map(({ race: r, div }) => {
        const names = (r.lanes || []).filter(l => OUR_TEAMS.has(String(l.team || "").trim())).map(l => `${l.lane}레인 ${l.name}`).join(", ");
        return `
          <tr>
            <td style="text-align:center; font-weight:800; color:#0284c7;">${showDiv ? `${progressScopeLabel(div)} ` : ""}#${r.race_index} (${escapeHtml(r.primary_match_no)})</td>
            <td style="font-weight:700;">${escapeHtml(r.title)}</td>
            <td style="font-weight:800; color:#c2410c;">${escapeHtml(names)}</td>
          </tr>
        `;
      }).join("")
    : `<tr><td colspan="3" style="text-align:center; color:#64748b; padding:20px;">출전 예정 경기가 없습니다.</td></tr>`;

  container.innerHTML = `
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3 style="margin:0; font-size:17px; font-weight:900;"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> ${escapeHtml(ACTIVE_COMP.shortTitle)} ${scopeLabel} 경기 구성</h3>
          <p style="margin:4px 0 0; font-size:13px; color:#64748b;">${escapeHtml(ACTIVE_COMP.dateRange)} · ${escapeHtml(ACTIVE_COMP.venue)}${ACTIVE_COMP.startTime ? ` · ${escapeHtml(ACTIVE_COMP.startTime)} 시작` : ""}</p>
        </div>
      </div>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:12px; margin:16px 0;">
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:14px;">
          <div style="font-size:12px; color:#64748b; font-weight:700;">총 경기 수</div>
          <div style="font-size:22px; font-weight:900; color:#0f172a; margin-top:4px;">${totalRaces}경기</div>
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:14px;">
          <div style="font-size:12px; color:#64748b; font-weight:700;">총 출전 엔트리</div>
          <div style="font-size:22px; font-weight:900; color:#0284c7; margin-top:4px;">${totalLanes}건</div>
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:14px;">
          <div style="font-size:12px; color:#64748b; font-weight:700;">참가 팀 수</div>
          <div style="font-size:22px; font-weight:900; color:#0f172a; margin-top:4px;">${teams.size}팀</div>
        </div>
        ${OUR_TEAMS.size ? `<div style="background:#fff7ed; border:1px solid #fdba74; border-radius:12px; padding:14px;">
          <div style="font-size:12px; color:#c2410c; font-weight:700;">우리 팀(${escapeHtml([...OUR_TEAMS].join('·'))}) 출전</div>
          <div style="font-size:22px; font-weight:900; color:#c2410c; margin-top:4px;">${ourItems.length}경기</div>
        </div>` : ""}
      </div>

      <h4 style="margin:20px 0 10px; font-size:15px; font-weight:800;">종목별 진행 순서 및 경기 수</h4>
      <div style="overflow-x:auto;">
        <table class="rules-table" style="width:100%;">
          <thead><tr><th style="width:60px;">순서</th><th>종목</th><th style="width:110px;">경기 수</th><th style="width:120px;">출전 규모</th></tr></thead>
          <tbody>${strokeRowsHtml}</tbody>
        </table>
      </div>

      ${OUR_TEAMS.size ? `<h4 style="margin:22px 0 10px; font-size:15px; font-weight:800;">우리 팀(${escapeHtml([...OUR_TEAMS].join('·'))}) 출전 경기</h4>
      <div style="overflow-x:auto;">
        <table class="rules-table" style="width:100%;">
          <thead><tr><th style="width:150px;">순번 (경기번호)</th><th>종목</th><th>출전 레인 / 선수</th></tr></thead>
          <tbody>${ourRowsHtml}</tbody>
        </table>
      </div>` : ""}
    </section>
  `;
}

// ==========================================================================
//  거제 외 대회 기록지DB (학생부·성인부 공통)
//  - 기록: competition_live_status/ocr_results_<대회>_<부> 의 entries["경기번호_레인"] = {sec, note}
//  - 종합순위: 같은 종목(같은 제목)의 모든 조를 합쳐 기록순
//  - 영상: race-videos.js 의 경기번호 → 구글 드라이브 링크 (중계 영상을 조마다 자른 파일)
// ==========================================================================
const genericRecords = { student: null, adult: null };   // 부 → entries
const genericRecordsListening = new Set();
let genericRecordsQuery = "";
let genericRecordsOurOnly = false;
let raceVideoLinks = null;

function loadRaceVideoLinks() {
  if (raceVideoLinks) return;
  raceVideoLinks = {};
  import(`./race-videos.js?t=${Date.now()}`)   // 업로드가 진행될수록 다시 만들어지는 자료라 매번 새로 받음
    .then(mod => {
      raceVideoLinks = (mod.RACE_VIDEO_LINKS && mod.RACE_VIDEO_LINKS[ACTIVE_COMP_ID]) || {};
      if (currentSubTab === "records") {
        renderGenericRecordsRows();
        maybeShowVideoUploadNotice();
      }
    })
    .catch(() => {});
}

// 기록지DB를 처음 열 때 한 번 안내한다: 공식 기록지가 없어 일부 기록이 빠짐, (영상이 덜 올라갔으면) 영상 업로드 중.
// 닫으면 이 기기에서는 다시 띄우지 않는다. 영상 링크가 전 경기에 채워지면 영상 문구는 빠진다.
function maybeShowVideoUploadNotice() {
  const key = `swimmers_records_notice_v2_closed_${ACTIVE_COMP_ID}`;   // 문구가 바뀌면 키를 바꿔 한 번 더 보여 준다
  try { if (localStorage.getItem(key)) return; } catch (e) { return; }
  if (document.getElementById("videoUploadNotice")) return;
  const total = ADULT_RACES_DATA.length + STUDENT_RACES_DATA.length;
  const have = Object.keys(raceVideoLinks || {}).length;
  const uploading = total > 0 && have < total;
  const overlay = document.createElement("div");
  overlay.id = "videoUploadNotice";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;padding:16px;";
  overlay.innerHTML = `
    <div style="background:#ffffff;border-radius:14px;max-width:360px;width:100%;padding:20px 20px 16px;box-shadow:0 12px 40px rgba(15,23,42,0.25);">
      <h3 style="margin:0 0 8px;font-size:16px;font-weight:900;color:#0f172a;">기록지 안내</h3>
      <p style="margin:0 0 6px;font-size:14px;line-height:1.6;color:#334155;font-weight:600;">공식 기록지가 아직 업로드되지 않아 일부 기록이 누락되어 있습니다. 기록지가 업로드되면 그때 다시 기록을 업로드하겠습니다.</p>
      ${uploading ? `<p style="margin:0 0 6px;font-size:14px;line-height:1.6;color:#334155;font-weight:600;">나머지 영상을 업로드 중에 있습니다.</p>
      <p style="margin:0 0 14px;font-size:12.5px;line-height:1.5;color:#64748b;">지금은 ${have}/${total}경기의 영상을 볼 수 있습니다. 업로드가 끝나면 '영상' 칸에 차례로 링크가 생깁니다.</p>` : `<div style="height:8px;"></div>`}
      <button type="button" id="btnCloseVideoUploadNotice" style="width:100%;height:40px;border:none;border-radius:10px;background:#0284c7;color:#ffffff;font-size:14px;font-weight:800;cursor:pointer;">확인</button>
    </div>`;
  const close = () => {
    try { localStorage.setItem(key, "1"); } catch (e) {}
    overlay.remove();
  };
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay || e.target.closest("#btnCloseVideoUploadNotice")) close();
  });
  document.body.appendChild(overlay);
  overlay.querySelector("#btnCloseVideoUploadNotice")?.focus();
}

function startGenericRecordsListener(div) {
  if (genericRecordsListening.has(div)) return;
  genericRecordsListening.add(div);
  const docId = `${IS_VIRTUAL_OCR_MODE ? "virtual_" : ""}ocr_results_${ACTIVE_COMP_ID}_${div}`;
  getAdultFirestoreDeps()
    .then(({ db, doc, onSnapshot }) => {
      onSnapshot(doc(db, "competition_live_status", docId), snap => {
        genericRecords[div] = snap.exists() ? (snap.data().entries || {}) : {};
        if (currentSubTab === "records" && currentDivision === div) renderGenericRecordsRows();
        if (currentSubTab === "result" && currentDivision === div) {
          renderGenericResultAnalysisView(document.getElementById("viewContainerResult"));
        }
      });
    })
    .catch(err => {
      genericRecordsListening.delete(div);
      console.warn("[Records] 기록 DB 구독 실패:", err);
    });
}

// 설정 > 기본 설정의 '경기명 줄여보기'(기본 켜짐)를 기록지DB·결과분석에도 쓴다. "남자 29세이하 자유형 50m 결승" → "남 29 자유"
// matchNo 를 주면 같은 경기명이 여러 조일 때 "-2" 처럼 조 번호를 붙인다.
const sameTitleCountCache = new Map();
function sameTitleCount(title) {
  const key = `${currentDivision}|${title}`;
  if (!sameTitleCountCache.has(key)) {
    const races = currentDivision === "adult" ? ADULT_RACES_DATA : STUDENT_RACES_DATA;
    const norm = t => String(t || "").replace(/\s+/g, " ").trim();
    sameTitleCountCache.set(key, races.filter(r => norm(r.title) === norm(title)).length);
  }
  return sameTitleCountCache.get(key);
}

function displayRaceTitle(title, matchNo) {
  if (getDisplayPrefs().compactEventName) {
    const short = shortenFullTitle(title);
    if (short) return matchNo ? withHeatSuffix(short, matchNo, sameTitleCount(title)) : short;
  }
  return title;
}

function onDisplayPrefsChanged(e) {
  if (e.key !== DISPLAY_PREFS_KEY || ACTIVE_COMP_ID === "geoje-2026") return;
  if (currentSubTab === "records" || currentSubTab === "result" || currentSubTab === "progress") {
    try { renderAll(); } catch (err) {}
  }
}
window.addEventListener("storage", onDisplayPrefsChanged);
try {
  if (window.top && window.top !== window) window.top.addEventListener("storage", onDisplayPrefsChanged);
} catch (e) {}

function buildGenericRecordRows(div) {
  const races = div === "adult" ? ADULT_RACES_DATA : STUDENT_RACES_DATA;
  const entries = genericRecords[div] || {};
  const rows = [];
  for (const race of races) {
    for (const lane of (race.lanes || [])) {
      const e = entries[`${race.primary_match_no}_${lane.lane}`] || {};
      // 기록은 숫자 초(도구가 올린 것)와 "01:05.33" 같은 글자(앱에서 넣은 것) 두 형식이 있다 — 둘 다 초로 읽는다
      const rawSec = parseAdultRecordInputToSeconds(e.sec);
      const note = String(e.note || "").trim();
      // 실격·불참·번외처럼 순위에서 빼는 비고가 있으면 시간이 적혀 있어도 기록(순위·1위·입상)으로 치지 않는다
      const excluded = rawSec != null && isAdultNoteExcludedFromRanking(note);
      const sec = excluded ? null : rawSec;
      rows.push({
        matchNo: String(race.primary_match_no),
        title: String(race.title || "").replace(/\s+/g, " ").trim(),
        lane: lane.lane,
        name: String(lane.name || "").replace(/\s+/g, " ").trim(),
        team: String(lane.team || "").trim(),
        sec: Number.isFinite(sec) && sec > 0 ? sec : null,
        excludedSec: excluded ? rawSec : null,   // 순위에서 뺀 기록 (표에는 비고와 함께 보여 준다)
        note,
        isOurTeam: OUR_TEAMS.has(String(lane.team || "").trim())
      });
    }
  }
  // 같은 종목(제목) 안에서 조를 합쳐 기록순 순위
  const byEvent = new Map();
  for (const r of rows) {
    if (r.sec == null) continue;
    if (!byEvent.has(r.title)) byEvent.set(r.title, []);
    byEvent.get(r.title).push(r);
  }
  for (const list of byEvent.values()) {
    for (const r of list) {
      r.rank = 1 + list.filter(o => o.sec < r.sec).length;
      r.eventSize = list.length;
    }
  }
  return rows;
}

// 기록 대신 남긴 비고: DNS(출발 안 함) → "-", DQ(실격) → 실격 기록에 취소선 (예: <del>44.36</del>)
function displayRecordNote(note) {
  const n = String(note || "").trim();
  if (!n) return "";
  if (/^DNS$/i.test(n)) return `<span title="출발하지 않음 (DNS)" style="color:#94a3b8;">-</span>`;
  const dq = n.match(/^DQ\s*(?:\(([^)]*)\))?/i);
  if (dq) return dq[1]
    ? `<del title="실격 (DQ)" style="color:#dc2626;">${escapeHtml(dq[1])}</del>`
    : `<span title="실격" style="color:#dc2626;">DQ</span>`;
  return escapeHtml(n);
}

// 순위에서 뺀 기록: 실격은 취소선, 그 밖(번외·기권 등)은 흐리게 시간을 보여 주고 비고를 붙인다
function excludedRecordHtml(r) {
  // 비고에 실격 기록이 이미 들어 있으면("DQ(44.36)") 그것만 보여 준다 — 같은 시간을 두 번 찍지 않게
  if (/^DQ\s*\(/i.test(r.note)) return displayRecordNote(r.note);
  const t = formatGenericRecord(r.excludedSec);
  const timeHtml = /dq|실격/i.test(r.note)
    ? `<del title="실격" style="color:#dc2626;">${t}</del>`
    : `<span style="color:#94a3b8;">${t}</span>`;
  return `${timeHtml} ${displayRecordNote(r.note)}`;
}

function formatGenericRecord(sec) {
  if (sec == null) return "";
  const m = Math.floor(sec / 60);
  const s = (sec - m * 60).toFixed(2).padStart(5, "0");
  return m > 0 ? `${m}:${s}` : (sec).toFixed(2);
}

function renderGenericRecordsDbView() {
  const container = document.getElementById("viewContainerRecords");
  if (!container) return;
  const div = currentDivision;
  startGenericRecordsListener(div);
  loadRaceVideoLinks();
  if (raceVideoLinks && Object.keys(raceVideoLinks).length) setTimeout(maybeShowVideoUploadNotice, 0);   // 링크를 이미 받았으면 바로, 아니면 받은 뒤 띄움
  container.innerHTML = `
    <section class="progress-card-section">
      <div class="progress-sec-header">
        <div>
          <h3 style="margin:0; font-size:17px; font-weight:900;">${escapeHtml(ACTIVE_COMP.shortTitle)} ${div === "adult" ? "성인부" : "학생부"} 기록지DB</h3>
          <p style="margin:4px 0 0; font-size:13px; color:#64748b;">중계 영상 전광판에서 읽은 기록입니다. 순위는 같은 종목의 모든 조를 합친 기록순, 영상은 그 조의 경기 장면입니다.</p>
        </div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin:12px 0;">
        <input type="search" id="genericRecordsSearch" placeholder="이름·소속·경기번호·종목 검색" value="${escapeHtml(genericRecordsQuery)}"
          style="flex:1; min-width:200px; padding:9px 12px; border:1px solid #cbd5e1; border-radius:10px; font-size:14px;">
        <label style="display:inline-flex; align-items:center; gap:5px; font-size:13px; font-weight:700; color:#c2410c;">
          <input type="checkbox" id="genericRecordsOurOnly" ${genericRecordsOurOnly ? "checked" : ""}> 우리 팀(${escapeHtml((ACTIVE_COMP.ourTeams || []).join("·"))})만
        </label>
        <span id="genericRecordsCount" style="font-size:12.5px; color:#64748b; font-weight:700;"></span>
      </div>
      <div style="display:flex; gap:8px; justify-content:flex-end; margin-bottom:8px;">
        <button type="button" data-open-records-excel="1" style="padding:6px 12px;border-radius:8px;border:none;background:#059669;color:#ffffff;font-size:12.5px;font-weight:800;cursor:pointer;">📊 엑셀 입력</button>
        <button type="button" data-open-records-ocr="1" style="padding:6px 12px;border-radius:8px;border:none;background:#0284c7;color:#ffffff;font-size:12.5px;font-weight:800;cursor:pointer;">📷 OCR 촬영/입력</button>
      </div>
      <div class="table-responsive">
        <table class="record-table">
          <thead><tr>
            <th style="width:70px; text-align:center;">경기번호</th>
            <th style="text-align:left; white-space:nowrap;">종목</th>
            <th style="width:46px; text-align:center;">레인</th>
            <th style="width:120px; text-align:left;">이름</th>
            <th style="width:120px; text-align:left;">소속</th>
            <th style="width:80px; text-align:center;">기록</th>
            <th style="width:64px; text-align:center;">순위</th>
            <th style="width:64px; text-align:center;">영상</th>
          </tr></thead>
          <tbody id="genericRecordsBody"></tbody>
        </table>
      </div>
    </section>
  `;
  container.querySelector("#genericRecordsSearch")?.addEventListener("input", (e) => {
    genericRecordsQuery = e.target.value;
    renderGenericRecordsRows();
  });
  container.querySelector("#genericRecordsOurOnly")?.addEventListener("change", (e) => {
    genericRecordsOurOnly = e.target.checked;
    renderGenericRecordsRows();
  });
  renderGenericRecordsRows();
}

function renderGenericRecordsRows() {
  const tbody = document.getElementById("genericRecordsBody");
  if (!tbody) return;
  const all = buildGenericRecordRows(currentDivision);
  const q = genericRecordsQuery.trim().toLowerCase();
  const list = all.filter(r =>
    (!genericRecordsOurOnly || r.isOurTeam) &&
    (!q || `${r.matchNo} ${r.title} ${displayRaceTitle(r.title, r.matchNo)} ${r.name} ${r.team}`.toLowerCase().includes(q)));
  const countEl = document.getElementById("genericRecordsCount");
  if (countEl) {
    const filled = all.filter(r => r.sec != null || r.note).length;
    countEl.textContent = `${list.length}건 표시 · 기록 입력 ${filled}/${all.length}건`;
  }
  const links = raceVideoLinks || {};
  tbody.innerHTML = list.slice(0, 600).map(r => {
    const url = links[r.matchNo];
    const video = url
      ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener" title="${escapeHtml(r.matchNo)} 경기 영상 (구글 드라이브)" style="font-weight:800; color:#0284c7; text-decoration:none;">▶ 영상</a>`
      : `<span style="color:#cbd5e1;">-</span>`;
    const rank = r.rank ? String(r.rank) : "";
    return `
      <tr${r.isOurTeam ? ' style="background:#fff7ed;"' : ""}>
        <td style="text-align:center; font-weight:700;">${escapeHtml(r.matchNo)}</td>
        <td title="${escapeHtml(r.title)}" style="white-space:nowrap;">${escapeHtml(displayRaceTitle(r.title, r.matchNo))}</td>
        <td style="text-align:center;">${r.lane}</td>
        <td style="font-weight:800;">${escapeHtml(r.name)}</td>
        <td title="${escapeHtml(r.team)}">${escapeHtml(displayTeamName(r.team))}</td>
        <td style="text-align:center; font-variant-numeric:tabular-nums; font-weight:700;">${r.sec != null ? formatGenericRecord(r.sec) : (r.excludedSec != null ? excludedRecordHtml(r) : displayRecordNote(r.note))}</td>
        <td style="text-align:center;">${rank}</td>
        <td style="text-align:center;">${video}</td>
      </tr>`;
  }).join("") || `<tr><td colspan="8" style="text-align:center; color:#64748b; padding:20px;">검색 결과가 없습니다.</td></tr>`;
}

// ==========================================================================
//  거제 외 대회 진행요약: 실시간 진행 문서(attendance/live_status_*)의 경기별 실제 출발 시각
// ==========================================================================
const liveProgressDocs = { student: undefined, adult: undefined };   // undefined: 불러오는 중, null: 없음
const liveProgressListening = new Set();

function startLiveProgressListener(div) {
  if (liveProgressListening.has(div)) return;
  liveProgressListening.add(div);
  const docId = (ACTIVE_COMP.liveDocIds && ACTIVE_COMP.liveDocIds[div]) || `live_status_${ACTIVE_COMP_ID}_${div}`;
  getAdultFirestoreDeps()
    .then(({ db, doc, onSnapshot }) => {
      onSnapshot(doc(db, "attendance", docId), snap => {
        liveProgressDocs[div] = snap.exists() ? snap.data() : null;
        if (currentSubTab === "progress") {        // 다른 부 기록도 그래프에 함께 그리므로 부와 상관없이 다시 그림
          renderLiveProgressView(document.getElementById("viewContainerProgress"));
        }
      });
    })
    .catch(err => {
      liveProgressListening.delete(div);
      console.warn("[Progress] 진행 기록 구독 실패:", err);
    });
}

function strokeKeyOfRace(race) {
  const m = String(race.title || "").match(/(자유형|배영|평영|접영|개인혼영|혼계영|계영|울트라핀)\s*(\d+m)/);
  return m ? `${m[1]} ${m[2]}` : `${race.stroke || ""} ${race.distance || ""}`.trim();
}

function fmtClock(d, withSec = true) {
  const p = n => String(n).padStart(2, "0");
  return withSec ? `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` : `${p(d.getHours())}:${p(d.getMinutes())}`;
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function buildLiveProgressChartSvg(series) {
  // series: [{label, color, starts: Date[]}]
  const all = series.flatMap(s => s.starts);
  if (!all.length) return "";
  const minT = Math.min(...all.map(d => d.getTime()));
  const maxT = Math.max(...all.map(d => d.getTime()));
  const h0 = new Date(minT); h0.setMinutes(0, 0, 0);
  const h1 = new Date(maxT); h1.setMinutes(0, 0, 0); h1.setHours(h1.getHours() + 1);
  const W = 760, H = 280, L = 44, B = 32, T = 14, R = 64;
  const X = t => L + (t - h0.getTime()) / (h1.getTime() - h0.getTime()) * (W - L - R);
  const Y = (i, n) => H - B - (i / n) * (H - B - T);
  const out = [`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="시각별 진행한 경기 비율">`];
  for (let t = h0.getTime(); t <= h1.getTime(); t += 3600000) {
    const x = X(t).toFixed(1);
    out.push(`<line x1="${x}" y1="${T}" x2="${x}" y2="${H - B}" stroke="#e2e8f0"/><text x="${x}" y="${H - B + 18}" font-size="11" fill="#64748b" text-anchor="middle">${new Date(t).getHours()}시</text>`);
  }
  for (const p of [0, 50, 100]) {
    const y = Y(p, 100).toFixed(1);
    out.push(`<line x1="${L}" y1="${y}" x2="${W - R}" y2="${y}" stroke="#e2e8f0"/><text x="${L - 6}" y="${(+y + 4).toFixed(1)}" font-size="11" fill="#64748b" text-anchor="end">${p}%</text>`);
  }
  for (const s of series) {
    const n = s.starts.length;
    const pts = s.starts.map((d, i) => `${X(d.getTime()).toFixed(1)},${Y(i + 1, n).toFixed(1)}`).join(" ");
    out.push(`<polyline points="${X(s.starts[0].getTime()).toFixed(1)},${Y(0, n).toFixed(1)} ${pts}" fill="none" stroke="${s.color}" stroke-width="${s.bold ? 2.6 : 1.6}" ${s.bold ? "" : 'stroke-dasharray="4 3"'}/>`);
    const last = s.starts[n - 1];
    out.push(`<text x="${(X(last.getTime()) + 6).toFixed(1)}" y="${(Y(n, n) + 4).toFixed(1)}" font-size="12" font-weight="800" fill="${s.color}">${escapeHtml(s.label)}</text>`);
  }
  out.push("</svg>");
  return out.join("");
}

// 부의 실제 진행 기록 → [{h, race, start, div}]
function liveRowsOf(div) {
  const live = liveProgressDocs[div];
  const races = div === "adult" ? ADULT_RACES_DATA : STUDENT_RACES_DATA;
  // 한 줄 순서 대회: 진행 기록은 두 부가 함께 쓰므로 이 부 경기(race_index 로 찾음)만 남긴다
  const has = idx => (ACTIVE_COMP.singleSequence ? Boolean(raceByIndex(div, idx)) : idx >= 1 && idx <= races.length);
  const hist = (live && Array.isArray(live.history) ? live.history : [])
    .filter(h => h && h.started_at && has(h.race_index));
  // history 에는 끝난 경기만 들어간다 — 지금 진행 중인 경기는 현재 경기 정보로 따로 넣는다 (없으면 '현재 경기'가 한 경기 늦게 보인다)
  const curIdx = live && live.status === "running" ? Number(live.current_race_index) || 0 : 0;
  if (has(curIdx) && live.current_race_started_at && !hist.some(h => h.race_index === curIdx)) {
    hist.push({ race_index: curIdx, started_at: live.current_race_started_at, is_running: true });
  }
  return hist
    .sort((a, b) => a.race_index - b.race_index)
    .map(h => ({ h, race: ACTIVE_COMP.singleSequence ? raceByIndex(div, h.race_index) : races[h.race_index - 1], start: new Date(h.started_at), div }));
}

// 실제 기록이 없을 때: 대진표의 부 시작 기준 누적 초(planned_offset_sec)로 예상 출발 시각
// onDay 를 주면 그 날짜에 맞춘다 (다른 부의 실제 기록과 같은 시간축에 그리기 위해)
function plannedStartsOf(div, onDay = null) {
  const races = div === "adult" ? ADULT_RACES_DATA : STUDENT_RACES_DATA;
  if (!races.length || !races.every(r => typeof r.planned_offset_sec === "number")) return [];
  const meta = getBracketMeta(ACTIVE_COMP_ID, div) || {};
  const [hh, mm] = String(meta.start || ACTIVE_COMP.startTime || "08:30").split(":").map(Number);
  const base = onDay ? new Date(onDay.getTime()) : new Date(`${ACTIVE_COMP.sortDate || "2026-01-01"}T00:00:00`);
  base.setHours(hh || 8, mm || 0, 0, 0);
  const breaks = Array.isArray(meta.breaks) ? meta.breaks.filter(b => typeof b.o === "number") : [];
  return races.map(r => {
    const extra = breaks.filter(b => b.o <= r.planned_offset_sec).reduce((s, b) => s + (Number(b.sec) || 0), 0);
    return new Date(base.getTime() + (r.planned_offset_sec + extra) * 1000);
  });
}

/** 진행 그래프: 전체·성인부·학생부가 함께 보는 한 장 (범위를 바꿔도 같은 그래프) */
function buildSharedProgressChartHtml() {
  if (ACTIVE_COMP.singleSequence) return buildSequenceProgressChartHtml();
  const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const liveByDiv = { student: liveRowsOf("student").map(r => r.start), adult: liveRowsOf("adult").map(r => r.start) };
  // 두 부의 실제 기록이 서로 다른 날짜면(리허설 기록이 남은 경우) 가장 최근 날짜 것만 그린다 — 시간축이 며칠로 늘어나지 않게
  const allLive = [...liveByDiv.student, ...liveByDiv.adult];
  const latest = allLive.length ? new Date(Math.max(...allLive.map(d => d.getTime()))) : null;
  let droppedOtherDay = false;
  if (latest) {
    for (const d of ["student", "adult"]) {
      const sameDay = liveByDiv[d].filter(t => dayKey(t) === dayKey(latest));
      if (sameDay.length !== liveByDiv[d].length) droppedOtherDay = true;
      liveByDiv[d] = sameDay;
    }
  }
  // 부마다 진행률만 그린다 (학생부 → 성인부 차례로 진행하므로 전체 선은 따로 그리지 않음).
  // 실제 기록이 아직 없는 부는 대진표의 예상 시각으로 그린다 — 실제 기록이 있으면 그 날짜에 맞추고 점선으로 구분
  const series = [];
  let anyPlanned = false;
  for (const [d, label, color] of [["student", "학생부", "#0284c7"], ["adult", "성인부", "#f97316"]]) {
    const live = liveByDiv[d];
    const starts = live.length ? live : plannedStartsOf(d, latest);
    if (!starts.length) continue;
    if (!live.length) anyPlanned = true;
    series.push({ label: `${label}${live.length ? "" : " (예상)"}`, color, bold: live.length > 0 || !latest, starts });
  }
  if (!series.length) {
    return `<p style="margin:0; color:#64748b; font-size:13px;">아직 진행 기록이 없습니다. 대회 당일 대진표에서 경기를 시작하면 여기에 그려집니다.</p>`;
  }
  const plannedNote = !anyPlanned ? ""
    : (latest ? " 점선은 아직 시작하지 않은 부의 예상 시각입니다." : " 아직 실제 기록이 없어 대진표의 예상 시각으로 그렸습니다.");
  return `${buildLiveProgressChartSvg(series)}
    <p style="margin:6px 0 0; font-size:12px; color:#64748b;">선은 시각별로 그 부의 경기가 몇 % 출발했는지 보여 줍니다. 파랑은 학생부, 주황은 성인부입니다.${plannedNote}${droppedOtherDay ? " 다른 날짜의 기록은 그리지 않았습니다." : ""}</p>`;
}

// ==========================================================================
//  한 줄 순서 대회(singleSequence, 경남) 진행 그래프
//  학생부·일반부가 종목마다 번갈아 진행되므로 대회 전체 경기를 한 선으로 그리고, 선의 구간마다 그때 진행 중인 경기의 부 색을 칠한다.
//  실제 출발 기록만큼은 실선, 남은 경기는 마지막 실제 출발에서 대진표 예상 간격(+아직 안 한 예정 휴식)으로 이어 점선.
//  휴식(개회식 등)은 노란 띠로, 아래에 부가 바뀌는 종목 덩어리별 시작 시각 표를 붙인다.
// ==========================================================================
const SEQ_DIV_COLOR = { student: "#0284c7", adult: "#f97316" };

function shortBreakLabel(label) {
  return String(label || "").split(" (")[0].trim() || "휴게";
}

/** 점 [{x, y, div}] 을 같은 색(div)이 이어지는 구간끼리 polyline 하나로 묶는다. div 는 그 점으로 들어오는 구간의 색 */
function coloredPolylines(pts, attrsOf) {
  const out = [];
  let cur = null;
  for (let j = 1; j < pts.length; j++) {
    if (!cur || cur.div !== pts[j].div) {
      if (cur) out.push(cur);
      cur = { div: pts[j].div, pts: [pts[j - 1]] };
    }
    cur.pts.push(pts[j]);
  }
  if (cur) out.push(cur);
  return out.map(seg => `<polyline points="${seg.pts.map(q => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(" ")}" fill="none" stroke-linejoin="round" ${attrsOf(seg.div)}/>`).join("");
}

/** 대회 전체 순서의 경기 [{race, div, planned(대진표 예상 출발 Date)}] 와 대진표 예정 휴식 */
function sequencePlan() {
  const items = racesOfScope("all");
  const meta = getBracketMeta(ACTIVE_COMP_ID, "all") || getBracketMeta(ACTIVE_COMP_ID, "adult") || {};
  const start = String(meta.start || ACTIVE_COMP.startTime || "08:30");
  const [hh, mm] = start.split(":").map(Number);
  const base = new Date(`${ACTIVE_COMP.sortDate || "2026-01-01"}T00:00:00`);
  base.setHours(hh || 8, mm || 0, 0, 0);
  const metaBreaks = (Array.isArray(meta.breaks) ? meta.breaks : []).filter(b => typeof b.o === "number");
  const extraAt = off => metaBreaks.filter(b => b.o <= off).reduce((acc, b) => acc + (Number(b.sec) || 0), 0);
  for (const x of items) {
    const off = x.race.planned_offset_sec;
    x.planned = typeof off === "number" ? new Date(base.getTime() + (off + extraAt(off)) * 1000) : null;
  }
  return { items, metaBreaks, start };
}

// ---- 진행 그래프의 '내 경기 보기' (알림 설정의 개인·팀 알림 대상 경기) ----
const MY_MARKS_KEY = "swimmers_progress_my_marks_v1";
function myMarksVisible() {
  try { return localStorage.getItem(MY_MARKS_KEY) !== "0"; } catch (e) { return true; }
}
function applyMyMarksVisibility(root = document) {
  const on = myMarksVisible();
  root.querySelectorAll(".my-race-marks").forEach(g => { g.style.display = on ? "" : "none"; });
  root.querySelectorAll("[data-my-race-toggle]").forEach(c => { c.checked = on; });
}
document.addEventListener("change", (e) => {
  if (!e.target || !e.target.matches || !e.target.matches("[data-my-race-toggle]")) return;
  try { localStorage.setItem(MY_MARKS_KEY, e.target.checked ? "1" : "0"); } catch (err) {}
  applyMyMarksVisibility();
});

/** 알림 대상 경기 [{p(순서 위치), t(지금 예상·실제 출발), planned(전날 대진표 예상), actual, personal, no, who}] */
function myAlertMarks(items, rows, projected, posOf) {
  const prefs = getRaceAlertPrefs();
  const me = String(getMySwimmerName(ACTIVE_COMP_ID) || "").trim();
  const cfg = getUserTeamConfig(ACTIVE_COMP_ID, ACTIVE_COMP.ourTeams || []);
  const team = new Set((cfg.entries.length ? cfg.entries : (ACTIVE_COMP.ourTeams || [])).map(s => String(s).trim()).filter(Boolean));
  if (!(prefs.personal && me) && !(prefs.team && team.size)) return [];
  const startAt = new Map();
  rows.forEach(r => startAt.set(posOf.get(r.h.race_index), { t: r.start.getTime(), actual: true }));
  projected.slice(1).forEach(q => { if (!startAt.has(q.p - 1)) startAt.set(q.p - 1, { t: q.t, actual: false }); });
  const out = [];
  items.forEach((x, i) => {
    const lanes = Array.isArray(x.race.lanes) ? x.race.lanes : [];
    const names = l => [l.name, ...(Array.isArray(l.relaySwimmers) ? l.relaySwimmers : [])].map(s => String(s || "").trim()).filter(Boolean);
    const mine = prefs.personal && me ? lanes.filter(l => names(l).includes(me)) : [];
    const ours = prefs.team && team.size ? lanes.filter(l => !mine.includes(l) && ((!isIndividualTeam(l.team) && team.has(String(l.team).trim())) || names(l).some(n => team.has(n)))) : [];
    if (!mine.length && !ours.length) return;
    const st = startAt.get(i) || (x.planned ? { t: x.planned.getTime(), actual: false } : null);
    if (!st) return;
    out.push({
      p: i, t: st.t, actual: st.actual, planned: x.planned ? x.planned.getTime() : null,
      personal: mine.length > 0, no: x.race.primary_match_no || String(x.race.race_index),
      stroke: String(x.race.stroke || "").trim() || String(x.race.title || "").replace(/^.*?(자유형|배영|평영|접영|혼계영|계영|개인혼영|핀자유형|핀).*$/, "$1"),
      first: (mine[0] || ours[0] || {}).name || (mine[0] || ours[0] || {}).team || "",
      who: [...mine, ...ours].map(l => l.name || l.team).slice(0, 4).join(", ")
    });
  });
  return out;
}

function buildSequenceProgressChartHtml() {
  const { items, metaBreaks, start } = sequencePlan();
  const N = items.length;
  if (!N || items.some(x => !x.planned)) {
    return `<p style="margin:0; color:#64748b; font-size:13px;">대진표에 예상 시각이 없어 그래프를 그릴 수 없습니다.</p>`;
  }
  const posOf = new Map(items.map((x, i) => [x.race.race_index, i]));      // race_index → 대회 순서 위치(0부터)
  const live = liveProgressDocs.adult || liveProgressDocs.student || null;   // 두 부가 같은 진행 문서를 쓴다
  const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const sLabel = progressScopeLabel("student"), aLabel = progressScopeLabel("adult");

  // 실제 출발 기록 (가장 최근 날짜 것만 — 리허설 기록이 남아 시간축이 며칠로 늘어나지 않게)
  let rows = ["student", "adult"].flatMap(liveRowsOf).filter(r => posOf.has(r.h.race_index));
  let droppedOtherDay = false;
  if (rows.length) {
    const latestDay = dayKey(new Date(Math.max(...rows.map(r => r.start.getTime()))));
    const kept = rows.filter(r => dayKey(r.start) === latestDay);
    droppedOtherDay = kept.length !== rows.length;
    rows = kept;
  }
  rows.sort((a, b) => posOf.get(a.h.race_index) - posOf.get(b.h.race_index));
  const finished = Boolean(live && live.status === "finished");
  const day = rows.length ? dayKey(rows[0].start) : null;

  // 선의 점: {t, p(출발한 경기 수), div(그 점으로 들어오는 구간 = 그동안 진행한 경기의 부)}
  const actual = [];
  if (rows.length) {
    actual.push({ t: rows[0].start.getTime(), p: posOf.get(rows[0].h.race_index), div: rows[0].div });
    rows.forEach((r, i) => actual.push({ t: r.start.getTime(), p: posOf.get(r.h.race_index) + 1, div: i ? rows[i - 1].div : r.div }));
  }

  // 휴식 띠 [{from, to, label}]: 실제로 한 휴식은 진행 문서에서
  const bands = [];
  const liveBreaks = live && Array.isArray(live.breaks) ? live.breaks.filter(Boolean) : [];
  for (const b of liveBreaks) {
    if (!b.started_at) continue;
    const from = new Date(b.started_at).getTime();
    const to = b.finished_at ? new Date(b.finished_at).getTime()
      : from + (Number(b.scheduled_duration_sec) || Number(b.duration_sec) || 1200) * 1000;
    if (!day || dayKey(new Date(from)) === day) bands.push({ from, to, label: shortBreakLabel(b.label) });
  }

  // 남은 경기: 기록이 없으면 대진표 예상 그대로, 기록이 있으면 마지막 실제 출발에서 예상 간격으로 잇는다
  const projected = [];
  if (!rows.length) {
    projected.push({ t: items[0].planned.getTime(), p: 0, div: items[0].div });
    items.forEach((x, i) => projected.push({ t: x.planned.getTime(), p: i + 1, div: i ? items[i - 1].div : x.div }));
    for (const b of metaBreaks) {
      const next = items[(posOf.get(Number(b.after)) ?? -2) + 1];
      if (next) bands.push({ from: next.planned.getTime() - (Number(b.sec) || 0) * 1000, to: next.planned.getTime(), label: shortBreakLabel(b.label) });
    }
  } else if (!finished) {
    const lastRow = rows[rows.length - 1];
    const pL = posOf.get(lastRow.h.race_index);
    // 아직 안 한 예정 휴식: 진행 문서의 예정(scheduled) 휴식 + 진행 문서에 아직 없는 대진표 예정 휴식
    const liveIds = new Set(liveBreaks.map(b => b.id));
    const removed = new Set(Array.isArray(live && live.removed_scheduled_break_ids) ? live.removed_scheduled_break_ids : []);
    const pending = [
      ...liveBreaks.filter(b => b.state === "scheduled")
        .map(b => ({ after: Number(b.after_race_index), sec: Number(b.duration_sec) || Number(b.scheduled_duration_sec) || 0, label: b.label })),
      ...metaBreaks.filter(b => !liveIds.has(b.id || `sched_brk_${b.after}`) && !removed.has(b.id || `sched_brk_${b.after}`))
        .map(b => ({ after: Number(b.after), sec: Number(b.sec) || 0, label: b.label }))
    ];
    const running = liveBreaks.find(b => b.state === "running" && b.started_at);
    const runningEnd = running ? new Date(running.started_at).getTime() + (Number(running.scheduled_duration_sec) || Number(running.duration_sec) || 1200) * 1000 : 0;
    const isToday = dayKey(new Date()) === day;
    let t = lastRow.start.getTime();
    if (pL < N - 1) projected.push({ t, p: pL + 1, div: lastRow.div });
    for (let p = pL + 1; p < N; p++) {
      t += Math.max(0, items[p].race.planned_offset_sec - items[p - 1].race.planned_offset_sec) * 1000;
      for (const b of pending) {
        if (b.sec > 0 && posOf.get(b.after) === p - 1) {
          bands.push({ from: t, to: t + b.sec * 1000, label: shortBreakLabel(b.label) });
          t += b.sec * 1000;
        }
      }
      if (running && posOf.get(Number(running.after_race_index)) === p - 1) t = Math.max(t, runningEnd);
      if (p === pL + 1 && isToday) t = Math.max(t, Date.now());   // 다음 경기는 아무리 빨라도 지금 이후
      projected.push({ t, p: p + 1, div: items[p - 1].div });
    }
  }
  const endPt = projected.length ? projected[projected.length - 1] : actual[actual.length - 1];
  const endIsPlanned = projected.length > 0;

  // ---- 그래프 ----
  const allT = [...actual, ...projected].map(q => q.t).concat(bands.flatMap(b => [b.from, b.to]));
  const h0 = new Date(Math.min(...allT)); h0.setMinutes(0, 0, 0);
  const h1 = new Date(Math.max(...allT)); h1.setMinutes(0, 0, 0); h1.setHours(h1.getHours() + 1);
  const W = 760, H = 300, L = 44, B = 32, T = 24, R = 16;
  const X = t => L + (t - h0.getTime()) / (h1.getTime() - h0.getTime()) * (W - L - R);
  const Y = p => H - B - (p / N) * (H - B - T);
  const svg = [`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="시각별 대회 전체 경기 진행률 (${escapeHtml(sLabel)}·${escapeHtml(aLabel)} 색 구분)">`];
  for (const b of bands) {
    const x1 = X(b.from), x2 = Math.max(X(b.to), x1 + 2);
    svg.push(`<rect x="${x1.toFixed(1)}" y="${T}" width="${(x2 - x1).toFixed(1)}" height="${H - B - T}" fill="#fef3c7"/>`
      + `<text x="${((x1 + x2) / 2).toFixed(1)}" y="${T - 8}" font-size="11" font-weight="800" fill="#b45309" text-anchor="middle">${escapeHtml(b.label)}</text>`);
  }
  for (let t = h0.getTime(); t <= h1.getTime(); t += 3600000) {
    const x = X(t).toFixed(1);
    svg.push(`<line x1="${x}" y1="${T}" x2="${x}" y2="${H - B}" stroke="#e2e8f0"/><text x="${x}" y="${H - B + 18}" font-size="11" fill="#64748b" text-anchor="middle">${new Date(t).getHours()}시</text>`);
  }
  for (const pct of [0, 25, 50, 75, 100]) {
    const y = Y(pct / 100 * N).toFixed(1);
    svg.push(`<line x1="${L}" y1="${y}" x2="${W - R}" y2="${y}" stroke="#e2e8f0"${pct % 50 ? ' stroke-dasharray="2 3"' : ""}/><text x="${L - 6}" y="${(+y + 4).toFixed(1)}" font-size="11" fill="#64748b" text-anchor="end">${pct}%</text>`);
  }
  const toXY = pts => pts.map(q => ({ x: X(q.t), y: Y(q.p), div: q.div }));
  svg.push(coloredPolylines(toXY(projected), d => rows.length
    ? `stroke="${SEQ_DIV_COLOR[d] || "#64748b"}" stroke-width="1.8" stroke-dasharray="5 4" stroke-opacity="0.6"`
    : `stroke="${SEQ_DIV_COLOR[d] || "#64748b"}" stroke-width="2.4"`));
  svg.push(coloredPolylines(toXY(actual), d => `stroke="${SEQ_DIV_COLOR[d] || "#64748b"}" stroke-width="2.8"`));
  if (rows.length && !finished) {
    const q = actual[actual.length - 1];
    svg.push(`<circle cx="${X(q.t).toFixed(1)}" cy="${Y(q.p).toFixed(1)}" r="4.5" fill="${SEQ_DIV_COLOR[rows[rows.length - 1].div]}" stroke="#ffffff" stroke-width="2"/>`);
  }
  // ---- 내 알림 경기: 지금 예상(또는 실제) 출발 자리에 퍼지는 점 + '전날 예상 → 지금' 레이블 ----
  const marks = myAlertMarks(items, rows, projected, posOf);
  if (marks.length) {
    const labelAll = marks.length <= 8;
    const g = [`<g class="my-race-marks"${myMarksVisible() ? "" : ' style="display:none"'}>`];
    marks.forEach((m, k) => {
      const cx = X(m.t), cy = Y(m.p);
      const col = m.personal ? "#e11d48" : "#7c3aed";
      const diff = m.planned ? Math.round((m.t - m.planned) / 60000) : null;
      const diffTxt = diff == null ? "" : diff === 0 ? "±0분" : diff > 0 ? `+${diff}분` : `${diff}분`;
      const label = `${m.no} ${m.planned ? `전날 ${fmtClock(new Date(m.planned), false)} → ` : ""}${m.actual ? "출발" : "지금"} ${fmtClock(new Date(m.t), false)}${diffTxt ? ` (${diffTxt})` : ""}`;
      const tip = `${m.no} ${m.who}\n전날 예상 ${m.planned ? fmtClock(new Date(m.planned), false) : "-"} · ${m.actual ? "실제 출발" : "지금 예상"} ${fmtClock(new Date(m.t), false)}`;
      if (!m.actual) {
        g.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5" fill="none" stroke="${col}" stroke-width="2">`
          + `<animate attributeName="r" values="6;22" dur="1.8s" begin="${(k % 4) * 0.45}s" repeatCount="indefinite"/>`
          + `<animate attributeName="opacity" values="0.85;0" dur="1.8s" begin="${(k % 4) * 0.45}s" repeatCount="indefinite"/></circle>`);
      }
      g.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${m.personal ? 7 : 5}" fill="${m.actual ? "#ffffff" : col}" stroke="${col}" stroke-width="2.5"><title>${escapeHtml(tip)}</title></circle>`);
      if (labelAll || m.personal) {
        // 레이블은 점 왼쪽 위로 (오른쪽 끝에 가까우면 왼쪽으로 붙인다)
        const anchor = cx > W * 0.62 ? "end" : "start";
        const lx = anchor === "end" ? cx - 9 : cx + 9;
        // 세 줄: "정서현, 배영," / "변경 전 12:50" / "변경 후 14:03" — 점 위쪽에 쌓되 그래프 위로 넘치지 않게
        const lines = [
          `${m.first}${m.stroke ? `, ${m.stroke}` : ""},`,
          `변경 전 ${m.planned ? fmtClock(new Date(m.planned), false) : "-"}`,
          `변경 후 ${fmtClock(new Date(m.t), false)}`
        ];
        const LH = 15;
        const ly = Math.max(T + 12, cy - 12 - (lines.length - 1) * LH - (k % 2) * 8);
        g.push(`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-size="13" font-weight="800" fill="${col}" text-anchor="${anchor}" paint-order="stroke" stroke="#ffffff" stroke-width="3">`
          + lines.map((t, li) => `<tspan x="${lx.toFixed(1)}" dy="${li ? LH : 0}">${escapeHtml(t)}</tspan>`).join("")
          + `<title>${escapeHtml(label)}</title></text>`);
      }
    });
    g.push("</g>");
    svg.push(g.join(""));
  }
  const endClock = fmtClock(new Date(endPt.t), false);
  svg.push(`<text x="${X(endPt.t).toFixed(1)}" y="${(endPt.p >= N ? T - 8 : Y(endPt.p) - 8).toFixed(1)}" font-size="12" font-weight="800" fill="#0f172a" text-anchor="end">${endIsPlanned ? "예상 " : ""}${endClock} 마지막 경기</text>`);
  svg.push("</svg>");

  const swatch = (c, dashed) => `<i style="display:inline-block; width:18px; height:0; border-top:${dashed ? "2px dashed" : "3px solid"} ${c}; vertical-align:middle; margin-right:5px;"></i>`;
  const myToggle = marks.length ? `<label style="margin-left:auto; display:inline-flex; align-items:center; gap:5px; cursor:pointer; color:#be123c;">
      <input type="checkbox" data-my-race-toggle ${myMarksVisible() ? "checked" : ""} style="width:15px; height:15px; accent-color:#e11d48; cursor:pointer;">내 경기 보기 (${marks.length})</label>` : "";
  const legend = `<div style="display:flex; flex-wrap:wrap; align-items:center; gap:4px 14px; margin-top:8px; font-size:12px; font-weight:700; color:#475569;">
    <span>${swatch(SEQ_DIV_COLOR.student)}${escapeHtml(sLabel)}</span>
    <span>${swatch(SEQ_DIV_COLOR.adult)}${escapeHtml(aLabel)}</span>
    ${rows.length && projected.length ? `<span>${swatch("#94a3b8", true)}남은 경기 (예상)</span>` : ""}
    ${bands.length ? `<span><i style="display:inline-block; width:12px; height:10px; background:#fef3c7; border:1px solid #fcd34d; vertical-align:middle; margin-right:5px;"></i>휴식</span>` : ""}
    ${marks.length ? `<span><i style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#e11d48; vertical-align:middle; margin-right:5px;"></i>내 경기</span>` : ""}
    ${marks.some(m => !m.personal) ? `<span><i style="display:inline-block; width:9px; height:9px; border-radius:50%; background:#7c3aed; vertical-align:middle; margin-right:5px;"></i>우리 팀</span>` : ""}
    ${myToggle}
  </div>
  ${marks.length ? `<div class="my-race-marks"${myMarksVisible() ? "" : ' style="display:none"'}><div style="margin-top:6px; display:flex; flex-direction:column; gap:3px; font-size:12.5px; font-weight:700;">
    ${marks.slice(0, 12).map(m => {
      const diff = m.planned ? Math.round((m.t - m.planned) / 60000) : null;
      const col = m.personal ? "#be123c" : "#6d28d9";
      return `<div style="color:${col};"><b>● ${escapeHtml(m.first)}${m.stroke ? `, ${escapeHtml(m.stroke)}` : ""}</b> <span style="color:#64748b;">(${escapeHtml(m.no)})</span> · 변경 전 ${m.planned ? fmtClock(new Date(m.planned), false) : "-"} → 변경 후 <b>${fmtClock(new Date(m.t), false)}</b>${diff == null ? "" : ` <span style="color:#64748b;">(${diff >= 0 ? "+" : ""}${diff}분)</span>`}</div>`;
    }).join("")}${marks.length > 12 ? `<div style="color:#64748b;">외 ${marks.length - 12}경기</div>` : ""}
  </div></div>` : ""}`;
  const breakNote = metaBreaks.map(b => `${shortBreakLabel(b.label)} ${Math.round((Number(b.sec) || 0) / 60)}분 휴식`).join(", ");
  const stateNote = !rows.length
    ? `아직 실제 기록이 없어 대진표 예상 시각(${escapeHtml(start)} 시작${breakNote ? `, ${escapeHtml(breakNote)} 가정` : ""})으로 그렸습니다. 마지막 경기 출발 예상 ${endClock}.`
    : finished ? `마지막 경기 출발 ${endClock}.`
    : `실선은 실제 출발, 점선은 남은 경기를 대진표 예상 간격으로 이은 것입니다. 마지막 경기 출발 예상 ${endClock}.`;
  const caption = `<p style="margin:6px 0 0; font-size:12px; color:#64748b;">선은 대회 전체 ${N}경기 중 몇 %가 출발했는지 시각별로 보여 줍니다. ${escapeHtml(sLabel)}·${escapeHtml(aLabel)}가 종목마다 번갈아 진행되어 선 색이 번갈아 바뀝니다. ${stateNote}${droppedOtherDay ? " 다른 날짜의 기록은 그리지 않았습니다." : ""}</p>`;

  // ---- 종목 덩어리(부가 바뀌는 곳)별 시작 시각 ----
  const startAt = new Map();   // 순서 위치 → {t, actual}
  rows.forEach(r => startAt.set(posOf.get(r.h.race_index), { t: r.start.getTime(), actual: true }));
  projected.slice(1).forEach(q => { if (!startAt.has(q.p - 1)) startAt.set(q.p - 1, { t: q.t, actual: false }); });
  const blocks = [];
  items.forEach((x, i) => {
    if (!blocks.length || blocks[blocks.length - 1].div !== x.div) blocks.push({ div: x.div, from: i, to: i, events: new Set() });
    const bk = blocks[blocks.length - 1];
    bk.to = i;
    bk.events.add(`${x.race.stroke || ""} ${x.race.distance || ""}`.trim());
  });
  const tableRows = blocks.map((bk, i) => {
    const st = startAt.get(bk.from);
    const first = items[bk.from].race.primary_match_no, last = items[bk.to].race.primary_match_no;
    return { t: st ? st.t : 0, html: `<tr>
      <td style="text-align:center; font-weight:700;">${i + 1}</td>
      <td style="text-align:center; font-weight:800; color:${SEQ_DIV_COLOR[bk.div]};">${escapeHtml(progressScopeLabel(bk.div))}</td>
      <td style="font-weight:700;">${escapeHtml([...bk.events].join(" · "))}</td>
      <td style="text-align:center; font-variant-numeric:tabular-nums;">${escapeHtml(first)}${bk.to > bk.from ? ` ~ ${escapeHtml(last)}` : ""}</td>
      <td style="text-align:center;">${bk.to - bk.from + 1}</td>
      <td style="text-align:center; font-variant-numeric:tabular-nums; ${st && st.actual ? "font-weight:800; color:#0f172a;" : "color:#64748b;"}">${st ? `${fmtClock(new Date(st.t), false)}${st.actual ? "" : " 예상"}` : "-"}</td></tr>` };
  }).concat(bands.map(b => ({ t: b.from, html: `<tr style="background:#fffbeb;">
      <td></td><td colspan="4" style="font-weight:800; color:#b45309;">${escapeHtml(b.label)} (휴식 ${Math.max(1, Math.round((b.to - b.from) / 60000))}분)</td>
      <td style="text-align:center; font-variant-numeric:tabular-nums; color:#b45309;">${fmtClock(new Date(b.from), false)}</td></tr>` })))
    .sort((a, b) => a.t - b.t).map(r => r.html).join("");
  const table = `<h4 style="margin:18px 0 8px; font-size:14px; font-weight:800;">종목별 진행 순서</h4>
    <div style="overflow-x:auto;"><table class="rules-table" style="width:100%;">
      <thead><tr><th style="width:48px;">순서</th><th style="width:70px;">부</th><th>종목</th><th style="width:130px;">경기 번호</th><th style="width:56px;">경기</th><th style="width:90px;">시작</th></tr></thead>
      <tbody>${tableRows}</tbody></table></div>
    <p style="margin:6px 0 0; font-size:12px; color:#64748b;">시작 시각은 굵은 글씨가 실제, 회색이 예상입니다.</p>`;

  return `${svg.join("")}${legend}${caption}${table}`;
}

function progressScopeChipsHtml() {
  return `<div class="progress-scope-chips" role="tablist" aria-label="진행요약 범위" style="display:flex; gap:6px; flex-wrap:wrap; margin:0 0 12px;">
    ${["all", "student", "adult"].map(s => `<button type="button" role="tab" aria-selected="${progressScope === s}" data-progress-scope="${s}"
      style="padding:7px 16px; border-radius:999px; font-size:13px; font-weight:800; cursor:pointer; border:1px solid ${progressScope === s ? "#0284c7" : "#cbd5e1"}; background:${progressScope === s ? "#0284c7" : "#ffffff"}; color:${progressScope === s ? "#ffffff" : "#334155"};">${progressScopeLabel(s)}</button>`).join("")}
  </div>`;
}

function renderLiveProgressView(container) {
  if (!container) return;
  const combined = isCombinedProgress();
  const scope = progressScopeNow();
  const divs = combined ? ["student", "adult"] : divisionsOfScope(scope);   // 그래프는 두 부를 함께 그린다
  divs.forEach(startLiveProgressListener);
  if (!combined) startLiveProgressListener(scope === "adult" ? "student" : "adult");

  container.innerHTML = `
    ${combined ? progressScopeChipsHtml() : ""}
    ${combined ? `<section class="progress-card-section">
      <div class="progress-sec-header"><div>
        <h3 style="margin:0; font-size:17px; font-weight:900;">${escapeHtml(ACTIVE_COMP.shortTitle)} 진행 타임라인${ACTIVE_COMP.schedulePreview ? " (예상)" : ""}</h3>
        <p style="margin:4px 0 0; font-size:13px; color:#64748b;">${ACTIVE_COMP.singleSequence ? `${progressScopeLabel("student")}·${progressScopeLabel("adult")}가 종목마다 번갈아 진행되는 한 줄 순서입니다. ` : ""}전체·${progressScopeLabel("student")}·${progressScopeLabel("adult")}가 같은 그래프를 봅니다.</p>
      </div></div>
      <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:12px; margin-top:12px;">${buildSharedProgressChartHtml()}</div>
    </section>` : ""}
    <div id="liveProgressBlock"></div><div id="entryProgressBlock"></div>`;
  if (combined) {
    container.querySelectorAll("[data-progress-scope]").forEach(btn => btn.addEventListener("click", () => {
      progressScope = btn.getAttribute("data-progress-scope");
      syncRouteWithParentAndUrl();
      renderTopNavigationHeader();
      renderLiveProgressView(container);
    }));
  }
  renderDynamicProgressSummary(container.querySelector("#entryProgressBlock"), scope);

  const block = container.querySelector("#liveProgressBlock");
  const scopeDivs = divisionsOfScope(scope);
  const scopeLabel = progressScopeLabel(scope);
  const totalRaces = scopeDivs.reduce((s, d) => s + (d === "adult" ? ADULT_RACES_DATA : STUDENT_RACES_DATA).length, 0);
  if (scopeDivs.some(d => liveProgressDocs[d] === undefined)) {
    block.innerHTML = `<section class="progress-card-section"><p style="margin:0;color:#64748b;">실제 진행 기록을 불러오는 중입니다…</p></section>`;
    return;
  }
  const rows = scopeDivs.flatMap(liveRowsOf).sort((a, b) => a.start - b.start);
  if (!rows.length) {
    block.innerHTML = `<section class="progress-card-section"><p style="margin:0;color:#64748b;">${scopeLabel} 실제 진행 기록이 아직 없습니다. 대회 당일 대진표에서 경기를 시작하면 여기에 쌓입니다.</p></section>`;
    return;
  }
  const showDiv = scope === "all";
  const matchLabel = r => `${showDiv ? `${progressScopeLabel(r.div).slice(0, 1)} ` : ""}${r.race.primary_match_no}`;
  // 한 줄 순서 대회: 경기 간격은 대회 전체 순서에서 잰다 (학생부만 골라도 사이에 낀 일반부 경기 시간이 간격에 섞이지 않게)
  const seqMode = Boolean(ACTIVE_COMP.singleSequence);
  const gapRows = seqMode ? ["student", "adult"].flatMap(liveRowsOf).sort((a, b) => a.h.race_index - b.h.race_index) : rows;

  const gaps = [];
  for (let i = 0; i < gapRows.length - 1; i++) {
    if (seqMode && !scopeDivs.includes(gapRows[i].div)) continue;
    gaps.push({ a: gapRows[i], b: gapRows[i + 1], sec: (gapRows[i + 1].start - gapRows[i].start) / 1000 });
  }
  const normalGaps = gaps.filter(g => g.sec > 0 && g.sec < 600).map(g => g.sec);
  const longGaps = gaps.filter(g => g.sec >= 420);
  const measured = rows.filter(r => !r.h.is_interpolated).length;
  const lives = scopeDivs.map(d => liveProgressDocs[d]).filter(Boolean);
  const finished = lives.length === scopeDivs.length && lives.every(l => l.status === "finished");
  const first = rows[0].start;
  const last = rows[rows.length - 1].start;
  const endTimes = lives.map(l => l.finished_at ? new Date(l.finished_at) : null).filter(Boolean);
  const endAt = finished && endTimes.length ? new Date(Math.max(...endTimes.map(d => d.getTime()))) : null;

  const byStroke = new Map();
  for (const g of gaps) {
    if (g.sec <= 0 || g.sec >= 600) continue;
    const k = strokeKeyOfRace(g.a.race);
    if (!byStroke.has(k)) byStroke.set(k, []);
    byStroke.get(k).push(g.sec);
  }
  const strokeRows = [...byStroke.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, v]) => `
    <tr><td style="font-weight:700;">${escapeHtml(k)}</td><td style="text-align:center;">${v.length}</td>
    <td style="text-align:center; font-variant-numeric:tabular-nums;">${Math.round(median(v))}초</td></tr>`).join("");

  const longRows = longGaps.map(g => {
    const live = liveProgressDocs[g.a.div];
    const brk = (Array.isArray(live?.breaks) ? live.breaks : []).find(b => b && b.started_at && b.finished_at && Number(b.after_race_index) === g.a.h.race_index);
    const divChange = !seqMode && g.a.div !== g.b.div ? `${progressScopeLabel(g.a.div)} → ${progressScopeLabel(g.b.div)}` : "";   // 한 줄 순서에서는 부가 바뀌는 게 쉬는 까닭이 아님
    return `<tr>
      <td style="text-align:center; font-weight:700;">${escapeHtml(matchLabel(g.a))}</td>
      <td title="${escapeHtml(g.a.race.title || "")}">${escapeHtml(displayRaceTitle(g.a.race.title || "", g.a.race.primary_match_no))}</td>
      <td style="text-align:center; font-variant-numeric:tabular-nums;">${fmtClock(g.a.start)}</td>
      <td style="text-align:center; font-variant-numeric:tabular-nums;">${fmtClock(g.b.start)}</td>
      <td style="text-align:center; font-weight:800;">${Math.floor(g.sec / 60)}분 ${Math.round(g.sec % 60)}초</td>
      <td style="text-align:center;">${brk ? escapeHtml(brk.label || "휴게") : (divChange || "-")}</td></tr>`;
  }).join("") || `<tr><td colspan="6" style="text-align:center; color:#64748b; padding:14px;">7분 넘게 빈 구간이 없습니다.</td></tr>`;

  const ourRows = rows.filter(r => (r.race.lanes || []).some(l => OUR_TEAMS.has(String(l.team || "").trim()))).map(r => {
    const names = (r.race.lanes || []).filter(l => OUR_TEAMS.has(String(l.team || "").trim())).map(l => `${l.lane}레인 ${l.name}`).join(", ");
    return `<tr>
      <td style="text-align:center; font-variant-numeric:tabular-nums; font-weight:800; color:#0284c7;">${fmtClock(r.start)}</td>
      <td style="text-align:center; font-weight:700;">${escapeHtml(matchLabel(r))}</td>
      <td title="${escapeHtml(r.race.title || "")}">${escapeHtml(displayRaceTitle(r.race.title || "", r.race.primary_match_no))}</td>
      <td style="font-weight:800; color:#c2410c;">${escapeHtml(names)}</td>
      <td style="text-align:center; color:#64748b; font-size:12px;">${r.h.is_interpolated ? "추정" : "실측"}</td></tr>`;
  }).join("");

  // 부별 화면(합치지 않은 대회)은 예전처럼 이 부 + 다른 부(점선) 그래프를 여기서 그린다
  let chartHtml = "";
  if (!combined) {
    const series = [{ label: scopeLabel, color: "#0284c7", bold: true, starts: rows.map(r => r.start) }];
    const otherDiv = scope === "adult" ? "student" : "adult";
    const os = liveRowsOf(otherDiv).map(r => r.start);
    if (os.length) series.push({ label: progressScopeLabel(otherDiv), color: "#94a3b8", bold: false, starts: os });
    chartHtml = `<div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:12px;">${buildLiveProgressChartSvg(series)}</div>
      <p style="margin:6px 0 0; font-size:12px; color:#64748b;">선은 시각별로 경기가 몇 % 출발했는지 보여 줍니다. 회색 점선은 다른 부입니다.</p>`;
  }

  const kpi = (label, value, sub, warm) => `
    <div style="background:${warm ? "#fff7ed" : "#f8fafc"}; border:1px solid ${warm ? "#fdba74" : "#e2e8f0"}; border-radius:12px; padding:14px;">
      <div style="font-size:12px; color:${warm ? "#c2410c" : "#64748b"}; font-weight:700;">${label}</div>
      <div style="font-size:22px; font-weight:900; color:${warm ? "#c2410c" : "#0f172a"}; margin-top:4px; font-variant-numeric:tabular-nums;">${value}</div>
      <div style="font-size:12px; color:#64748b;">${sub}</div>
    </div>`;

  block.innerHTML = `
    <section class="progress-card-section">
      <div class="progress-sec-header"><div>
        <h3 style="margin:0; font-size:17px; font-weight:900;">${escapeHtml(ACTIVE_COMP.shortTitle)} ${scopeLabel} 실제 진행</h3>
        <p style="margin:4px 0 0; font-size:13px; color:#64748b;">경기별 실제 출발 시각 기준 (${finished ? "대회 종료" : "진행 중"} · 실측 ${measured} / 추정 ${rows.length - measured}경기)</p>
      </div></div>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:12px; margin:16px 0;">
        ${kpi("첫 출발", fmtClock(first, false), escapeHtml(matchLabel(rows[0])))}
        ${kpi(finished ? "마지막 출발" : (seqMode && scope !== "all" ? "최근 출발" : "현재 경기"), fmtClock(last, false), escapeHtml(matchLabel(rows[rows.length - 1])))}
        ${kpi("진행한 경기", `${rows.length}/${totalRaces}`, finished && endAt ? `${fmtClock(endAt, false)} 종료` : "경기")}
        ${kpi("경기 간격", normalGaps.length ? `${Math.round(median(normalGaps))}초` : "-", "출발→다음 출발 중앙값", true)}
      </div>
      ${chartHtml}

      <h4 style="margin:22px 0 10px; font-size:15px; font-weight:800;">길게 비었던 구간 (7분 이상)</h4>
      <div style="overflow-x:auto;"><table class="rules-table" style="width:100%;">
        <thead><tr><th style="width:90px;">앞 경기</th><th>종목</th><th style="width:90px;">앞 경기 출발</th><th style="width:90px;">다음 출발</th><th style="width:90px;">간격</th><th style="width:110px;">휴게</th></tr></thead>
        <tbody>${longRows}</tbody></table></div>

      <h4 style="margin:22px 0 10px; font-size:15px; font-weight:800;">종목별 경기 간격</h4>
      <div style="overflow-x:auto;"><table class="rules-table" style="width:100%;">
        <thead><tr><th>종목</th><th style="width:90px;">표본</th><th style="width:120px;">간격(중앙값)</th></tr></thead>
        <tbody>${strokeRows}</tbody></table></div>
      <p style="margin:6px 0 0; font-size:12px; color:#64748b;">한 조가 출발하고 다음 조가 출발하기까지의 시간입니다(10분 넘는 공백 제외).</p>

      ${ourRows ? `
      <h4 style="margin:22px 0 10px; font-size:15px; font-weight:800;">우리 팀(${escapeHtml([...OUR_TEAMS].join("·"))}) 실제 출발 시각</h4>
      <div style="overflow-x:auto;"><table class="rules-table" style="width:100%;">
        <thead><tr><th style="width:90px;">출발</th><th style="width:90px;">경기</th><th>종목</th><th>선수</th><th style="width:60px;">근거</th></tr></thead>
        <tbody>${ourRows}</tbody></table></div>` : ""}
    </section>`;
}

// ==========================================================================
//  거제 외 대회 결과분석: 기록 DB(ocr_results_*)로 종합순위·우리 팀·팀별 입상
// ==========================================================================
function renderGenericResultAnalysisView(container) {
  if (!container) return;
  const div = currentDivision;
  const divLabel = div === "adult" ? "성인부" : "학생부";
  startGenericRecordsListener(div);
  loadRaceVideoLinks();
  if (genericRecords[div] == null) {
    container.innerHTML = `<section class="progress-card-section"><p style="margin:0;color:#64748b;">기록을 불러오는 중입니다…</p></section>`;
    return;
  }
  const races = div === "adult" ? ADULT_RACES_DATA : STUDENT_RACES_DATA;
  const rows = buildGenericRecordRows(div);
  const timed = rows.filter(r => r.sec != null);
  if (!timed.length) {
    renderGenericNoDataCard(container, "", `${ACTIVE_COMP.shortTitle} ${divLabel} 결과 분석`, "기록지DB에 입력된 기록이 아직 없습니다.");
    return;
  }
  const racesWithRecords = new Set(timed.map(r => r.matchNo));
  const links = raceVideoLinks || {};
  const videoCell = no => links[no]
    ? `<a href="${escapeHtml(links[no])}" target="_blank" rel="noopener" style="font-weight:800; color:#0284c7; text-decoration:none;">▶ 영상</a>`
    : `<span style="color:#cbd5e1;">-</span>`;

  // 우리 팀
  const ourAll = rows.filter(r => r.isOurTeam);
  const ourTimed = ourAll.filter(r => r.sec != null).sort((a, b) => a.matchNo.localeCompare(b.matchNo, "ko", { numeric: true }));
  const ourMissing = ourAll.filter(r => r.sec == null);
  const ourPodium = ourTimed.filter(r => r.rank <= 3).length;
  const ourRows = ourTimed.map(r => `
    <tr style="background:#fff7ed;">
      <td style="text-align:center; font-weight:700;">${escapeHtml(r.matchNo)}</td>
      <td title="${escapeHtml(r.title)}">${escapeHtml(displayRaceTitle(r.title, r.matchNo))}</td>
      <td style="font-weight:800;">${escapeHtml(r.name)}</td>
      <td style="text-align:center; font-variant-numeric:tabular-nums; font-weight:800;">${formatGenericRecord(r.sec)}</td>
      <td style="text-align:center; font-weight:800; color:${r.rank <= 3 ? "#c2410c" : "#0f172a"};">${r.rank} <span style="color:#64748b; font-weight:600;">/ ${r.eventSize}</span></td>
      <td style="text-align:center;">${videoCell(r.matchNo)}</td>
    </tr>`).join("") || `<tr><td colspan="6" style="text-align:center; color:#64748b; padding:14px;">우리 팀 기록이 아직 없습니다.</td></tr>`;

  // 팀별 1~3위 (개인 출전 제외)
  const medal = new Map();
  for (const r of timed) {
    if (r.rank > 3 || !r.team || /^개인/.test(r.team)) continue;
    if (!medal.has(r.team)) medal.set(r.team, [0, 0, 0]);
    medal.get(r.team)[r.rank - 1] += 1;
  }
  const medalRows = [...medal.entries()]
    .sort((a, b) => (b[1][0] - a[1][0]) || (b[1][1] - a[1][1]) || (b[1][2] - a[1][2]))
    .slice(0, 15)
    .map(([team, m]) => `
      <tr${OUR_TEAMS.has(team) ? ' style="background:#fff7ed;"' : ""}>
        <td style="font-weight:800;" title="${escapeHtml(team)}">${escapeHtml(displayTeamName(team))}</td>
        <td style="text-align:center;">${m[0]}</td><td style="text-align:center;">${m[1]}</td><td style="text-align:center;">${m[2]}</td>
        <td style="text-align:center; font-weight:800;">${m[0] + m[1] + m[2]}</td>
      </tr>`).join("");

  // 종목별 1위
  const byEvent = new Map();
  for (const r of rows) {
    if (!byEvent.has(r.title)) byEvent.set(r.title, { first: r.matchNo, all: 0, timed: [] });
    const e = byEvent.get(r.title);
    e.all += 1;
    if (r.sec != null) e.timed.push(r);
  }
  const winnerRows = [...byEvent.entries()]
    .filter(([, e]) => e.timed.length)
    .sort((a, b) => a[1].first.localeCompare(b[1].first, "ko", { numeric: true }))
    .map(([title, e]) => {
      const w = e.timed.reduce((a, b) => (b.sec < a.sec ? b : a));
      return `<tr${w.isOurTeam ? ' style="background:#fff7ed;"' : ""}>
        <td title="${escapeHtml(title)}">${escapeHtml(displayRaceTitle(title))}</td><td style="font-weight:800;">${escapeHtml(w.name)}</td><td title="${escapeHtml(w.team)}">${escapeHtml(displayTeamName(w.team))}</td>
        <td style="text-align:center; font-variant-numeric:tabular-nums; font-weight:800;">${formatGenericRecord(w.sec)}</td>
        <td style="text-align:center; color:${e.timed.length < e.all ? "#c2410c" : "#64748b"};">${e.timed.length}/${e.all}</td>
        <td style="text-align:center;">${videoCell(w.matchNo)}</td></tr>`;
    }).join("");

  const kpi = (label, value, sub, warm) => `
    <div style="background:${warm ? "#fff7ed" : "#f8fafc"}; border:1px solid ${warm ? "#fdba74" : "#e2e8f0"}; border-radius:12px; padding:14px;">
      <div style="font-size:12px; color:${warm ? "#c2410c" : "#64748b"}; font-weight:700;">${label}</div>
      <div style="font-size:22px; font-weight:900; color:${warm ? "#c2410c" : "#0f172a"}; margin-top:4px; font-variant-numeric:tabular-nums;">${value}</div>
      <div style="font-size:12px; color:#64748b;">${sub}</div>
    </div>`;

  container.innerHTML = `
    <section class="progress-card-section">
      <div class="progress-sec-header"><div>
        <h3 style="margin:0; font-size:17px; font-weight:900;">${escapeHtml(ACTIVE_COMP.shortTitle)} ${divLabel} 결과 분석</h3>
        <p style="margin:4px 0 0; font-size:13px; color:#64748b;">기록지DB 기준. 순위는 같은 종목의 모든 조를 합친 기록순이며, 기록이 없는 조는 빠져 있어 공식 결과와 다를 수 있습니다.</p>
      </div></div>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:12px; margin:16px 0;">
        ${kpi("기록 확보 경기", `${racesWithRecords.size}/${races.length}`, "조")}
        ${kpi("기록 건수", `${timed.length}`, `전체 ${rows.length}레인 중`)}
        ${kpi(`우리 팀 기록`, `${ourTimed.length}/${ourAll.length}`, "출전 중 기록 확인", true)}
        ${kpi(`우리 팀 3위 이내`, `${ourPodium}`, "종합순위 기준", true)}
      </div>

      <h4 style="margin:20px 0 10px; font-size:15px; font-weight:800;">우리 팀(${escapeHtml((ACTIVE_COMP.ourTeams || []).join("·"))}) 기록</h4>
      <div style="overflow-x:auto;"><table class="rules-table" style="width:100%;">
        <thead><tr><th style="width:70px;">경기</th><th>종목</th><th style="width:110px;">선수</th><th style="width:80px;">기록</th><th style="width:110px;">종합순위</th><th style="width:70px;">영상</th></tr></thead>
        <tbody>${ourRows}</tbody></table></div>
      ${ourMissing.length ? `<p style="margin:6px 0 0; font-size:12px; color:#64748b;">기록 미확인: ${ourMissing.map(r => `${escapeHtml(r.matchNo)} ${escapeHtml(r.name)}`).join(", ")}</p>` : ""}

      <h4 style="margin:22px 0 10px; font-size:15px; font-weight:800;">팀별 3위 이내 (개인 출전 제외)</h4>
      <div style="overflow-x:auto;"><table class="rules-table" style="width:100%;">
        <thead><tr><th>팀</th><th style="width:60px;">1위</th><th style="width:60px;">2위</th><th style="width:60px;">3위</th><th style="width:70px;">합계</th></tr></thead>
        <tbody>${medalRows || `<tr><td colspan="5" style="text-align:center; color:#64748b;">-</td></tr>`}</tbody></table></div>

      <h4 style="margin:22px 0 10px; font-size:15px; font-weight:800;">종목별 1위</h4>
      <div style="overflow-x:auto;"><table class="rules-table" style="width:100%;">
        <thead><tr><th>종목</th><th style="width:110px;">1위</th><th style="width:130px;">소속</th><th style="width:80px;">기록</th><th style="width:90px;">확인한 기록</th><th style="width:70px;">영상</th></tr></thead>
        <tbody>${winnerRows}</tbody></table></div>
      <p style="margin:6px 0 0; font-size:12px; color:#64748b;">확인한 기록이 주황색이면 그 종목에 기록이 없는 조가 있어 1위가 바뀔 수 있습니다.</p>
    </section>`;
}

function renderAll() {
  if (currentSubTab !== "result") {
    stopAdultPlayback();
    stopStudentPlayback();
  }
  renderTopNavigationHeader();

  if (currentSubTab === "entry") {
    renderEntryTeamChipsAndToolbar();
    renderSummaryChart();
    renderSummaryMatrices();
    renderTeamPowerComparisonTable();
    renderSwimmersDetailTable();
  } else if (currentSubTab === "progress") {
    if (ACTIVE_COMP_ID === "geoje-2026") {
      renderProgressSummaryView();
    } else {
      renderLiveProgressView(document.getElementById("viewContainerProgress"));
    }
  } else if (currentSubTab === "result") {
    if (ACTIVE_COMP_ID !== "geoje-2026" && ACTIVE_COMP.hasResultAnalysis && ACTIVE_COMP.hasResultAnalysis[currentDivision]) {
      renderGenericResultAnalysisView(document.getElementById("viewContainerResult"));
    } else if (ACTIVE_COMP.hasResultAnalysis && ACTIVE_COMP.hasResultAnalysis[currentDivision]) {
      renderResultAnalysisView();
    } else {
      renderGenericNoDataCard(
        document.getElementById("viewContainerResult"),
        "<svg class='ui-svg-icon' width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><circle cx='12' cy='8' r='7'/><polyline points='8.21 13.89 7 23 12 20 17 23 15.79 13.88'/></svg>",
        `${ACTIVE_COMP.shortTitle} ${currentDivision === "adult" ? "성인부" : "학생부"} 결과 분석`,
        "공식 경기 결과 자료가 아직 등록되지 않았습니다."
      );
    }
  } else if (currentSubTab === "records") {
    if (ACTIVE_COMP_ID !== "geoje-2026" && ACTIVE_COMP.hasRecordsDb && ACTIVE_COMP.hasRecordsDb[currentDivision]) {
      renderGenericRecordsDbView();
    } else if (ACTIVE_COMP.hasRecordsDb && ACTIVE_COMP.hasRecordsDb[currentDivision]) {
      renderRecordsDbView();
    } else {
      renderGenericNoDataCard(
        document.getElementById("viewContainerRecords"),
        "<svg class='ui-svg-icon' width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><ellipse cx='12' cy='5' rx='9' ry='3'/><path d='M21 12c0 1.66-4 3-9 3s-9-1.34-9-3'/><path d='M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5'/></svg>",
        `${ACTIVE_COMP.shortTitle} ${currentDivision === "adult" ? "성인부" : "학생부"} 기록지DB`,
        "공식 기록지 DB 자료가 아직 등록되지 않았습니다. 아래 버튼으로 기록지 사진을 촬영·업로드해 OCR 입력할 수 있습니다."
      );
      const recWrap = document.getElementById("viewContainerRecords")?.querySelector(".progress-card-section");
      if (recWrap) {
        recWrap.insertAdjacentHTML("beforeend", `<div style="margin-top:18px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap;"><button type="button" data-open-records-excel="1" style="padding:10px 18px;border-radius:10px;border:none;background:#059669;color:#ffffff;font-size:13.5px;font-weight:800;cursor:pointer;">📊 기록지 엑셀 입력</button><button type="button" data-open-records-ocr="1" style="padding:10px 18px;border-radius:10px;border:none;background:#0284c7;color:#ffffff;font-size:13.5px;font-weight:800;cursor:pointer;">📷 기록지 OCR 촬영/입력</button></div>`);
      }
    }
  }
  if (currentSubTab !== "records" || ACTIVE_COMP_ID !== "geoje-2026") {
    postRecordsDbHeaderStateToParent();
  }
  updateCompFloatingStrokeBar();
}

function bindEvents() {
  window.addEventListener("resize", () => {
    updateRecordsDbPanelsAndIconsDOM();
  });
  try {
    if (window.self !== window.top && window.top) {
      window.top.addEventListener("resize", () => {
        updateRecordsDbPanelsAndIconsDOM();
      });
    }
  } catch (e) {}

  window.addEventListener("message", (e) => {
    if (!e.data || e.origin !== window.location.origin) return;   // 같은 출처(상위 화면)에서 온 메시지만 받는다
    if (e.data.type === "GMDC_COMP_RESULT_NAV") {
      const nextDiv = e.data.div === "student" ? "student" : "adult";
      const nextTab = ["entry", "progress", "result", "records"].includes(e.data.tab) ? e.data.tab : "records";
      if (typeof e.data.isAdmin === "boolean") {
        isCurrentUserAdmin = e.data.isAdmin;
        if (!isCurrentUserAdmin) isAdultEditMode = false;
        syncCompAdminClass();
      }
      if (nextDiv !== currentDivision) {
        selectedTeamFilter = "all";
        selectedGroupFilter = "all";
        selectedStrokeFilter = "all";
        genericRecordsQuery = "";   // 다른 부로 가면 기록지 검색어도 비운다 (앞 부의 검색어로 빈 표가 보이지 않게)
      }
      currentDivision = nextDiv;
      currentSubTab = nextTab;
      renderAll();
      postRecordsDbHeaderStateToParent();
    } else if (e.data.type === "GMDC_AUTH_STATE") {
      const nextAdmin = Boolean(e.data.isAdmin);
      const changed = nextAdmin !== isCurrentUserAdmin;
      isCurrentUserAdmin = nextAdmin;
      if (!isCurrentUserAdmin) isAdultEditMode = false;
      syncCompAdminClass();
      if (changed) {
        updateRecordsDbPanelsAndIconsDOM();
        if (currentSubTab === "records" && currentDivision === "adult") {
          renderAdultScheduleTableRows();
        }
      }
    } else if (e.data.type === "GMDC_RECORDS_DB_HEADER_CMD") {
      const cmd = e.data.cmd;
      if (cmd === "columns" || cmd === "filter" || cmd === "search") {
        toggleRecordsDbPanel(cmd);
      } else if (cmd === "toggle-edit") {
        toggleAdultRecordsEditMode();
      }
    }
  });

  const switchWrap = document.getElementById("summaryViewSwitch");
  const chartContainer = document.getElementById("summaryChartContainer");
  const tablesContainer = document.getElementById("summaryTablesContainer");
  const chartLegend = document.getElementById("summaryChartLegend");

  switchWrap?.addEventListener("click", (e) => {
    const btn = e.target.closest(".summary-switch-btn");
    if (!btn) return;
    summaryViewMode = btn.dataset.summaryView === "table" ? "table" : "chart";
    const isChart = summaryViewMode === "chart";
    if (chartContainer) chartContainer.style.display = isChart ? "block" : "none";
    if (tablesContainer) tablesContainer.style.display = isChart ? "none" : "";
    if (chartLegend) chartLegend.style.display = isChart ? "flex" : "none";
    switchWrap.querySelectorAll(".summary-switch-btn").forEach(b => {
      b.classList.toggle("active", b.dataset.summaryView === summaryViewMode);
    });
  });

  document.getElementById("teamFilterChips")?.addEventListener("click", (e) => {
    const chip = e.target.closest(".team-power-chip");
    if (!chip) return;
    selectedTeamFilter = chip.dataset.teamFilter || "all";
    renderAll();
  });

  document.getElementById("teamPowerTableBody")?.addEventListener("click", (e) => {
    const row = e.target.closest(".team-power-row");
    if (!row) return;
    const teamName = row.dataset.teamRow;
    if (!teamName) return;
    selectedTeamFilter = selectedTeamFilter === teamName ? "all" : teamName;
    renderAll();
  });

  document.getElementById("compSwimmersTableBody")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-team-filter-click]");
    if (!btn) return;
    const teamName = btn.dataset.teamFilterClick;
    if (!teamName) return;
    selectedTeamFilter = selectedTeamFilter === teamName ? "all" : teamName;
    renderAll();
  });

  const btnTogglePower = document.getElementById("btnToggleTeamPowerTable");
  const powerWrap = document.getElementById("teamPowerTableWrap");
  if (btnTogglePower && powerWrap) {
    btnTogglePower.addEventListener("click", () => {
      const isHidden = powerWrap.style.display === "none";
      powerWrap.style.display = isHidden ? "block" : "none";
      btnTogglePower.textContent = isHidden ? "▲ 표 접기" : "▼ 표 펼치기";
    });
  }

  document.getElementById("compTeamSelect")?.addEventListener("change", (e) => {
    selectedTeamFilter = e.target.value;
    renderAll();
  });

  document.getElementById("compGenderSelect")?.addEventListener("change", (e) => {
    selectedGenderFilter = e.target.value;
    renderSwimmersDetailTable();
  });

  document.getElementById("compGroupSelect")?.addEventListener("change", (e) => {
    selectedGroupFilter = e.target.value;
    renderSwimmersDetailTable();
  });

  document.getElementById("compStrokeSelect")?.addEventListener("change", (e) => {
    selectedStrokeFilter = e.target.value;
    renderSwimmersDetailTable();
  });

  document.getElementById("compSearchInput")?.addEventListener("input", (e) => {
    searchQuery = e.target.value || "";
    renderSwimmersDetailTable();
  });

  // 결과 분석 (TAB 3) & 기록지DB (TAB 4) 내부 이벤트 위임
  const bindDynamicContainerEvents = (resultContainer) => {
    if (!resultContainer) return;
    resultContainer.addEventListener("click", (e) => {
      const panelBtn = e.target.closest("[data-records-panel-btn]");
      if (panelBtn) {
        const pName = panelBtn.getAttribute("data-records-panel-btn");
        toggleRecordsDbPanel(pName);
        return;
      }
      if (e.target.closest("[data-close-records-panel]")) {
        activeRecordsDbPanel = null;
        updateRecordsDbPanelsAndIconsDOM();
        return;
      }
      if (e.target.closest("[data-records-edit-toggle]")) {
        toggleAdultRecordsEditMode();
        return;
      }
      if (e.target.closest("[data-toggle-stroke-short]")) {
        isStrokeShortMode = !isStrokeShortMode;
        if (currentSubTab === "result") {
          renderOurTeamResultRows();
        } else if (currentSubTab === "records") {
          if (currentDivision === "adult") {
            renderAdultScheduleTableRows();
          } else {
            renderAllVerifiedSheetRows();
          }
        }
        return;
      }
    const filterBtn = e.target.closest("[data-our-filter]");
    if (filterBtn) {
      ourTeamResultFilterMode = filterBtn.dataset.ourFilter || "all";
      resultContainer.querySelectorAll("[data-our-filter]").forEach(b => {
        b.classList.toggle("active", b.dataset.ourFilter === ourTeamResultFilterMode);
      });
      renderOurTeamResultRows();
      return;
    }

    const adultPodiumBtn = e.target.closest("[data-adult-podium-filter]");
    if (adultPodiumBtn) {
      adultPodiumFilterMode = adultPodiumBtn.dataset.adultPodiumFilter || "medal";
      resultContainer.querySelectorAll("[data-adult-podium-filter]").forEach(b => {
        b.classList.toggle("active", b.dataset.adultPodiumFilter === adultPodiumFilterMode);
      });
      renderAdultPodiumCardsDOM();
      return;
    }

    const adultOurBtn = e.target.closest("[data-adult-our-filter]");
    if (adultOurBtn) {
      adultOurTableFilterMode = adultOurBtn.dataset.adultOurFilter || "all";
      resultContainer.querySelectorAll("[data-adult-our-filter]").forEach(b => {
        b.classList.toggle("active", b.dataset.adultOurFilter === adultOurTableFilterMode);
      });
      renderOurTeamResultRows();
      return;
    }

    if (e.target.closest("[data-our-record-sort-th]")) {
      ourTeamRecordSortMode = cycleRecordSortMode(ourTeamRecordSortMode);
      renderOurTeamResultRows();
      return;
    }

    if (e.target.closest("[data-raw-record-sort-th]")) {
      rawSheetRecordSortMode = cycleRecordSortMode(rawSheetRecordSortMode);
      renderAllVerifiedSheetRows();
      return;
    }

    if (e.target.closest("[data-adult-record-sort-th]")) {
      adultResRecordSortMode = cycleRecordSortMode(adultResRecordSortMode);
      renderAdultScheduleTableRows();
      return;
    }

    const ourPresetBtn = e.target.closest("[data-our-col-preset]");
    if (ourPresetBtn) {
      const preset = ourPresetBtn.dataset.ourColPreset;
      if (preset === "compact") {
        visibleOurTeamCols = new Set(["stroke", "group", "name", "team", "record", "rank", "points"]);
      } else {
        visibleOurTeamCols = new Set(OUR_TEAM_COLUMNS.map(c => c.key));
      }
      resultContainer.querySelectorAll("input[data-our-col-key]").forEach(chk => {
        const key = chk.dataset.ourColKey;
        const checked = visibleOurTeamCols.has(key);
        chk.checked = checked;
        chk.closest(".col-toggle-chip")?.classList.toggle("is-checked", checked);
      });
      renderOurTeamResultRows();
      return;
    }

    // 학생부 재생 컨트롤
    if (e.target.closest("#btnStudentPlaybackToggle")) {
      if (isStudentPlaybackRunning) {
        stopStudentPlayback();
      } else {
        startStudentPlayback();
      }
      return;
    }

    if (e.target.closest("#btnStudentPlaybackReset")) {
      stopStudentPlayback();
      studentPlaybackRaceIndex = 0;
      studentPlaybackProgress = 0;
      renderStudentStandingsAndChartForCurrentStep();
      updateStudentPlaybackControlsDOM();
      return;
    }

    if (e.target.closest("#btnStudentPlaybackPrev")) {
      stopStudentPlayback();
      studentPlaybackRaceIndex = Math.max(0, studentPlaybackRaceIndex - 1);
      studentPlaybackProgress = studentPlaybackRaceIndex;
      renderStudentStandingsAndChartForCurrentStep();
      updateStudentPlaybackControlsDOM();
      return;
    }

    if (e.target.closest("#btnStudentPlaybackNext")) {
      stopStudentPlayback();
      studentPlaybackRaceIndex = Math.min(STUDENT_TOTAL_RACES, studentPlaybackRaceIndex + 1);
      studentPlaybackProgress = studentPlaybackRaceIndex;
      renderStudentStandingsAndChartForCurrentStep();
      updateStudentPlaybackControlsDOM();
      return;
    }

    if (e.target.closest("#btnStudentPlaybackEnd")) {
      stopStudentPlayback();
      studentPlaybackRaceIndex = STUDENT_TOTAL_RACES;
      studentPlaybackProgress = STUDENT_TOTAL_RACES;
      renderStudentStandingsAndChartForCurrentStep();
      updateStudentPlaybackControlsDOM();
      return;
    }

    if (e.target.closest("#btnStudentDownloadMp4")) {
      exportStandingsAnimationMp4("student");
      return;
    }

    const studentVbarCol = e.target.closest("[data-student-vbar-team]");
    if (studentVbarCol) {
      const clickedTeam = studentVbarCol.dataset.studentVbarTeam;
      if (clickedTeam) {
        rawSheetTeamFilter = rawSheetTeamFilter === clickedTeam ? "all" : clickedTeam;
        const teamSel = document.getElementById("rawSheetTeamSelect");
        if (teamSel) teamSel.value = rawSheetTeamFilter;
        renderStudentStandingsAndChartForCurrentStep();
        renderAllVerifiedSheetRows();
      }
      return;
    }

    // 성인부 재생 컨트롤
    if (e.target.closest("#btnAdultPlaybackToggle")) {
      if (isAdultPlaybackRunning) {
        stopAdultPlayback();
      } else {
        startAdultPlayback();
      }
      return;
    }

    if (e.target.closest("#btnAdultPlaybackReset")) {
      stopAdultPlayback();
      adultPlaybackRaceIndex = 0;
      adultPlaybackProgress = 0;
      renderAdultStandingsAndChartForCurrentStep();
      updateAdultPlaybackControlsDOM();
      return;
    }

    if (e.target.closest("#btnAdultPlaybackPrev")) {
      stopAdultPlayback();
      adultPlaybackRaceIndex = Math.max(0, adultPlaybackRaceIndex - 1);
      adultPlaybackProgress = adultPlaybackRaceIndex;
      renderAdultStandingsAndChartForCurrentStep();
      updateAdultPlaybackControlsDOM();
      return;
    }

    if (e.target.closest("#btnAdultPlaybackNext")) {
      stopAdultPlayback();
      adultPlaybackRaceIndex = Math.min(ADULT_TOTAL_RACES, adultPlaybackRaceIndex + 1);
      adultPlaybackProgress = adultPlaybackRaceIndex;
      renderAdultStandingsAndChartForCurrentStep();
      updateAdultPlaybackControlsDOM();
      return;
    }

    if (e.target.closest("#btnAdultPlaybackEnd")) {
      stopAdultPlayback();
      adultPlaybackRaceIndex = ADULT_TOTAL_RACES;
      adultPlaybackProgress = ADULT_TOTAL_RACES;
      renderAdultStandingsAndChartForCurrentStep();
      updateAdultPlaybackControlsDOM();
      return;
    }

    if (e.target.closest("#btnAdultDownloadMp4")) {
      exportStandingsAnimationMp4("adult");
      return;
    }

    const isOcrTrigger = Boolean(e.target.closest("[data-open-records-ocr]"));
    const isExcelTrigger = Boolean(e.target.closest("[data-open-records-excel]"));
    if (isOcrTrigger || isExcelTrigger) {
      if (!isCurrentUserAdmin && !IS_VIRTUAL_OCR_MODE) {
        window.alert("기록 입력은 관리자만 할 수 있습니다. 관리자 계정으로 로그인해 주세요.");
        return;
      }
      const isAdultDiv = currentDivision === "adult";
      const targetCol = isAdultDiv ? ADULT_RESULTS_FIRESTORE_COL : "competition_live_status";
      const targetDoc = isAdultDiv
        ? ADULT_RESULTS_FIRESTORE_DOC
        : `${IS_VIRTUAL_OCR_MODE ? "virtual_" : ""}ocr_results_${ACTIVE_COMP_ID}_student`;

      const openFn = isExcelTrigger ? openRecordsExcelImportModal : openRecordsOcrModal;
      openFn({
        compTitle: ACTIVE_COMP.fullTitle || ACTIVE_COMP.title,
        divisionLabel: isAdultDiv ? "성인부" : "학생부",
        firestoreTargetLabel: `${targetCol}/${targetDoc}`,
        racesData: isAdultDiv ? ADULT_RACES_DATA : STUDENT_RACES_DATA,
        existingInputs: isAdultDiv ? adultResultInputs : {},
        onApply: async (rows) => {
          const now = Date.now();
          if (isAdultDiv) {
            for (const r of rows) {
              adultResultInputs[r.entryKey] = {
                sec: String(r.sec ?? ""),
                note: String(r.note ?? ""),
                updatedAt: now
              };
              dirtyAdultEntryKeys.add(r.entryKey);
            }
            saveAdultResultsToLocal();
            patchAdultInputsAndResultsFromState();
            const flushed = await flushAdultResultsToFirestore();
            // 전송에 실패해도 이 기기에는 저장돼 있고 다음 동기화 때 다시 보낸다
            return flushed && flushed.ok === false ? { ...flushed, savedLocally: true } : flushed;
          }
          const entriesPayload = {};
          for (const r of rows) {
            entriesPayload[r.entryKey] = {
              sec: String(r.sec ?? ""),
              note: String(r.note ?? ""),
              updatedAt: now
            };
          }
          try {
            const { db, doc, setDoc } = await getAdultFirestoreDeps();
            await setDoc(doc(db, targetCol, targetDoc), {
              entries: entriesPayload,
              compId: ACTIVE_COMP_ID,
              updated_at: new Date().toISOString()
            }, { merge: true });
            return { ok: true, count: rows.length };
          } catch (err) {
            return { ok: false, error: err?.message || String(err) };
          }
        }
      });
      return;
    }

    if (e.target.closest("#btnResetAdultOfficialRecords")) {
      adultResultInputs = buildDefaultAdultInputsClone();
      saveAdultResultsToLocal();
      renderAdultScheduleTableRows();
      return;
    }

    const adultVbarCol = e.target.closest("[data-adult-vbar-team]");
    if (adultVbarCol) {
      const clickedTeam = adultVbarCol.dataset.adultVbarTeam;
      if (clickedTeam) {
        adultResTeamFilter = adultResTeamFilter === clickedTeam ? "all" : clickedTeam;
        const teamSel = document.getElementById("adultResTeamSelect");
        if (teamSel) teamSel.value = adultResTeamFilter;
        renderAdultScheduleTableRows();
      }
      return;
    }

    const adultPresetBtn = e.target.closest("[data-adult-col-preset]");
    if (adultPresetBtn) {
      const preset = adultPresetBtn.dataset.adultColPreset;
      if (preset === "compact") {
        visibleAdultResultCols = new Set(DEFAULT_COMPACT_ADULT_COLS);
      } else {
        visibleAdultResultCols = new Set(ADULT_RESULT_COLUMNS.map(c => c.key));
      }
      resultContainer.querySelectorAll("input[data-adult-col-key]").forEach(chk => {
        const key = chk.dataset.adultColKey;
        const checked = visibleAdultResultCols.has(key);
        chk.checked = checked;
        chk.closest(".col-toggle-chip")?.classList.toggle("is-checked", checked);
      });
      renderAdultScheduleTableRows();
      return;
    }

    const presetBtn = e.target.closest("[data-col-preset]");
    if (presetBtn) {
      const preset = presetBtn.dataset.colPreset;
      if (preset === "compact") {
        visibleRawSheetCols = new Set(DEFAULT_COMPACT_RAW_COLS);
      } else {
        visibleRawSheetCols = new Set(RAW_SHEET_COLUMNS.map(c => c.key));
      }
      resultContainer.querySelectorAll("input[data-raw-col-key]").forEach(chk => {
        const key = chk.dataset.rawColKey;
        const checked = visibleRawSheetCols.has(key);
        chk.checked = checked;
        chk.closest(".col-toggle-chip")?.classList.toggle("is-checked", checked);
      });
      renderAllVerifiedSheetRows();
    }
  });

  resultContainer?.addEventListener("change", (e) => {
    const adultColKey = e.target.dataset?.adultColKey;
    if (adultColKey) {
      if (e.target.checked) {
        visibleAdultResultCols.add(adultColKey);
      } else {
        if (visibleAdultResultCols.size <= 1) {
          e.target.checked = true;
          return;
        }
        visibleAdultResultCols.delete(adultColKey);
      }
      e.target.closest(".col-toggle-chip")?.classList.toggle("is-checked", e.target.checked);
      renderAdultScheduleTableRows();
      return;
    }

    const ourColKey = e.target.dataset?.ourColKey;
    if (ourColKey) {
      if (e.target.checked) {
        visibleOurTeamCols.add(ourColKey);
      } else {
        if (visibleOurTeamCols.size <= 1) {
          e.target.checked = true;
          return;
        }
        visibleOurTeamCols.delete(ourColKey);
      }
      e.target.closest(".col-toggle-chip")?.classList.toggle("is-checked", e.target.checked);
      renderOurTeamResultRows();
      return;
    }

    const colKey = e.target.dataset?.rawColKey;
    if (colKey) {
      if (e.target.checked) {
        visibleRawSheetCols.add(colKey);
      } else {
        if (visibleRawSheetCols.size <= 1) {
          e.target.checked = true;
          return;
        }
        visibleRawSheetCols.delete(colKey);
      }
      e.target.closest(".col-toggle-chip")?.classList.toggle("is-checked", e.target.checked);
      renderAllVerifiedSheetRows();
      return;
    }

    const id = e.target.id;
    if (id === "rawSheetStrokeSelect") {
      rawSheetStrokeFilter = e.target.value;
      renderAllVerifiedSheetRows();
    } else if (id === "rawSheetGroupSelect") {
      rawSheetGroupFilter = e.target.value;
      renderAllVerifiedSheetRows();
    } else if (id === "rawSheetTeamSelect") {
      rawSheetTeamFilter = e.target.value;
      renderStudentStandingsAndChartForCurrentStep();
      renderAllVerifiedSheetRows();
    } else if (id === "rawSheetRankSelect") {
      rawSheetRankFilter = e.target.value;
      renderAllVerifiedSheetRows();
    } else if (id === "rawSheetSortSelect") {
      rawSheetRecordSortMode = e.target.value || "default";
      renderAllVerifiedSheetRows();
    } else if (id === "adultResStrokeSelect") {
      adultResStrokeFilter = e.target.value;
      renderAdultScheduleTableRows();
    } else if (id === "adultResGroupSelect") {
      adultResGroupFilter = e.target.value;
      renderAdultScheduleTableRows();
    } else if (id === "adultResGenderSelect") {
      adultResGenderFilter = e.target.value;
      renderAdultScheduleTableRows();
    } else if (id === "adultResTeamSelect") {
      adultResTeamFilter = e.target.value;
      renderAdultScheduleTableRows();
    } else if (id === "adultResStatusSelect") {
      adultResStatusFilter = e.target.value;
      renderAdultScheduleTableRows();
    } else if (id === "adultResSortSelect") {
      adultResRecordSortMode = e.target.value || "default";
      renderAdultScheduleTableRows();
    }
  });

  resultContainer?.addEventListener("input", (e) => {
    const secKey = e.target.dataset?.adultSec;
    if (secKey) {
      const prev = adultResultInputs[secKey] || { sec: "", note: "" };
      adultResultInputs[secKey] = {
        sec: e.target.value,
        note: String(prev.note ?? ""),
        updatedAt: Date.now()
      };
      dirtyAdultEntryKeys.add(secKey);
      saveAdultResultsToLocal();
      recalculateAndPatchAdultResultsDOM();
      scheduleAdultResultsFirestoreSync();
      return;
    }

    const noteKey = e.target.dataset?.adultNote;
    if (noteKey) {
      const prev = adultResultInputs[noteKey] || { sec: "", note: "" };
      adultResultInputs[noteKey] = {
        sec: String(prev.sec ?? ""),
        note: e.target.value,
        updatedAt: Date.now()
      };
      dirtyAdultEntryKeys.add(noteKey);
      saveAdultResultsToLocal();
      recalculateAndPatchAdultResultsDOM();
      scheduleAdultResultsFirestoreSync();
      return;
    }

    if (e.target.id === "studentPlaybackSlider") {
      stopStudentPlayback();
      const val = Number(e.target.value);
      studentPlaybackRaceIndex = Number.isFinite(val) ? val : STUDENT_TOTAL_RACES;
      studentPlaybackProgress = studentPlaybackRaceIndex;
      renderStudentStandingsAndChartForCurrentStep();
      updateStudentPlaybackControlsDOM();
      return;
    }

    if (e.target.id === "adultPlaybackSlider") {
      stopAdultPlayback();
      const val = Number(e.target.value);
      adultPlaybackRaceIndex = Number.isFinite(val) ? val : ADULT_TOTAL_RACES;
      adultPlaybackProgress = adultPlaybackRaceIndex;
      renderAdultStandingsAndChartForCurrentStep();
      updateAdultPlaybackControlsDOM();
      return;
    }

    if (e.target.id === "rawSheetSearchInput") {
      rawSheetSearchQuery = e.target.value || "";
      renderAllVerifiedSheetRows();
    } else if (e.target.id === "adultResSearchInput") {
      adultResSearchQuery = e.target.value || "";
      renderAdultScheduleTableRows();
    }
  });

  resultContainer?.addEventListener("keydown", (e) => {
    const isSecInput = Boolean(e.target.dataset?.adultSec);
    const isNoteInput = Boolean(e.target.dataset?.adultNote);
    if (!isSecInput && !isNoteInput) return;

    if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const selector = isSecInput ? "input[data-adult-sec]" : "input[data-adult-note]";
      const inputs = [...resultContainer.querySelectorAll(selector)];
      const currIdx = inputs.indexOf(e.target);
      if (currIdx === -1) return;
      const nextIdx = e.key === "ArrowUp" ? currIdx - 1 : currIdx + 1;
      if (nextIdx >= 0 && nextIdx < inputs.length) {
        inputs[nextIdx].focus();
        inputs[nextIdx].select?.();
      }
    }
  });
  };

  bindDynamicContainerEvents(document.getElementById("viewContainerResult"));
  bindDynamicContainerEvents(document.getElementById("viewContainerRecords"));
}

function initFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const divParam = params.get("div");
  const tabParam = params.get("tab");

  if (divParam === "adult" || divParam === "student") {
    currentDivision = divParam;
  } else {
    currentDivision = "adult";
  }

  if (["entry", "progress", "result", "records"].includes(tabParam)) {
    currentSubTab = tabParam;
  } else {
    currentSubTab = "records";
  }
  if (isCombinedProgress()) {
    progressScope = ["all", "adult", "student"].includes(divParam) ? divParam : "all";
  }
}

// ==========================================================================
//  하단 플로팅 종목 진행 순서 바 (스크롤 감지 표시 + 현재 종목 하이라이트 + 닫기)
// 성인부(25일) 공식 9개 종목 순서:
//   [핀접] - [배영] - [계영] - [접영] - [핀자] - [평영] - [혼계영] - [자유형] - [혼성핀]
// 학생부(24일) 공식 6개 종목 순서:
//   [계영] - [접영] - [배영] - [평영] - [자유형] - [혼계영]
// ==========================================================================
const COMP_DIVISION_STROKE_STEPS = {
  adult: [
    { key: "핀접",   fullLabel: "핀접영 50m",        matchKey: "핀접영",          rangeLabel: "#1~#20 (경기 1~10-2)",       startRaceIdx: 1 },
    { key: "배영",   fullLabel: "배영 50m",          matchKey: "배영",            rangeLabel: "#21~#35 (경기 11~20-3)",     startRaceIdx: 21 },
    { key: "계영",   fullLabel: "계영 200m",         matchKey: "계영 200m",       rangeLabel: "#36~#39 (경기 21-1~22-2)",   startRaceIdx: 36 },
    { key: "접영",   fullLabel: "접영 50m",          matchKey: "접영",            rangeLabel: "#40~#59 (경기 23~33-2)",     startRaceIdx: 40 },
    { key: "핀자",   fullLabel: "핀자유형 50m",      matchKey: "핀자유형",        rangeLabel: "#60~#83 (경기 34~43-3)",     startRaceIdx: 60 },
    { key: "평영",   fullLabel: "평영 50m",          matchKey: "평영",            rangeLabel: "#84~#105 (경기 44~55-3)",    startRaceIdx: 84 },
    { key: "혼계영", fullLabel: "혼계영 200m",       matchKey: "혼계영 200m",     rangeLabel: "#106~#109 (경기 56-1~57-2)", startRaceIdx: 106 },
    { key: "자유형", fullLabel: "자유형 50m",        matchKey: "자유형",          rangeLabel: "#110~#139 (경기 58~68)",     startRaceIdx: 110 },
    { key: "혼성핀", fullLabel: "혼성 핀계영 300m",  matchKey: "혼성 핀계영 300m", rangeLabel: "#140~#141 (경기 69-1~69-2)", startRaceIdx: 140 }
  ],
  student: [
    { key: "계영",   fullLabel: "계영 200m",         matchKey: "계영 200m",       rangeLabel: "#1~#6 (경기 1-1~3-3)",       startRaceIdx: 1 },
    { key: "접영",   fullLabel: "접영 50m",          matchKey: "접영",            rangeLabel: "#7~#46 (경기 4~17-2)",       startRaceIdx: 7 },
    { key: "배영",   fullLabel: "배영 50m",          matchKey: "배영",            rangeLabel: "#47~#93 (경기 18-1~31-2)",   startRaceIdx: 47 },
    { key: "평영",   fullLabel: "평영 50m",          matchKey: "평영",            rangeLabel: "#94~#148 (경기 32-1~45-2)",  startRaceIdx: 94 },
    { key: "자유형", fullLabel: "자유형 50m",        matchKey: "자유형",          rangeLabel: "#149~#226 (경기 46-1~59-3)", startRaceIdx: 149 },
    { key: "혼계영", fullLabel: "혼계영 200m",       matchKey: "혼계영 200m",     rangeLabel: "#227~#232 (경기 60-1~62-3)", startRaceIdx: 227 }
  ]
};

let isCompFloatingStrokeBarVisible = false;
let isCompFloatingStrokeExpanded = false;
let lastCompDismissedScrollY = null;
let compFloatingScrollTicking = false;
let forcedActiveStrokeKey = null;
let forcedActiveStrokeUntil = 0;

function mapRawStrokeToStepKey(divKey, rawStroke) {
  const s = String(rawStroke || "").trim();
  if (!s) return null;
  if (s.includes("혼성") && s.includes("핀")) return "혼성핀";
  if (s.includes("혼계영")) return "혼계영";
  if (s.includes("계영")) return "계영";
  if (s.includes("핀접영") || s === "핀접") return "핀접";
  if (s.includes("핀자유형") || s.includes("핀자유") || s === "핀자") return "핀자";
  if (s.includes("배영")) return "배영";
  if (s.includes("접영")) return "접영";
  if (s.includes("평영")) return "평영";
  if (s.includes("자유형")) return "자유형";
  const steps = COMP_DIVISION_STROKE_STEPS[divKey] || COMP_DIVISION_STROKE_STEPS.adult;
  const found = steps.find(st => st.key === s || st.matchKey === s);
  return found ? found.key : null;
}

function getActiveTableRowsForStrokeDetection() {
  if (currentSubTab === "records") {
    const tblScroll = document.getElementById("recordsDbTableScroll");
    if (tblScroll) {
      return {
        scrollEl: tblScroll,
        rows: tblScroll.querySelectorAll("tbody tr[data-row-stroke]")
      };
    }
  } else if (currentSubTab === "result") {
    const ourTbody = document.getElementById("ourTeamResultTableBody");
    if (ourTbody) {
      return {
        scrollEl: null,
        rows: ourTbody.querySelectorAll("tr[data-row-stroke]")
      };
    }
  }
  return {
    scrollEl: null,
    rows: document.querySelectorAll("tr[data-row-stroke]")
  };
}

function detectFocusedStrokeInCompViewport(divKey) {
  if (forcedActiveStrokeKey && Date.now() < forcedActiveStrokeUntil) {
    return { stepKey: forcedActiveStrokeKey, matchNo: "" };
  }

  const { scrollEl, rows } = getActiveTableRowsForStrokeDetection();
  if (rows && rows.length > 0) {
    if (scrollEl) {
      // 기록지DB 내부 스크롤 컨테이너 기준: 맨 아래 도달 시 마지막 종목 하이라이트
      if (scrollEl.scrollTop > 0 && scrollEl.scrollHeight - scrollEl.clientHeight - scrollEl.scrollTop <= 18) {
        const lastRow = rows[rows.length - 1];
        const lastKey = mapRawStrokeToStepKey(divKey, lastRow?.dataset?.rowStroke);
        if (lastKey) return { stepKey: lastKey, matchNo: lastRow.dataset.rowMatch || "" };
      }

      const scrollRect = scrollEl.getBoundingClientRect();
      const thead = scrollEl.querySelector("thead");
      const headerH = thead ? thead.getBoundingClientRect().height : 38;
      // 테이블 헤더 바로 아래(상단 약 42px 지점)를 기준선으로 삼아 스크롤 이동 시 즉시 해당 종목이 인식되도록 함
      const targetLineY = scrollRect.top + headerH + 42;

      let bestRow = null;
      let bestDist = Infinity;
      for (const tr of rows) {
        const rect = tr.getBoundingClientRect();
        if (rect.height === 0) continue;
        if (rect.bottom < scrollRect.top + headerH || rect.top > scrollRect.bottom) continue;
        const mid = (rect.top + rect.bottom) * 0.5;
        const dist = Math.abs(mid - targetLineY);
        if (dist < bestDist) {
          bestDist = dist;
          bestRow = tr;
        }
      }
      if (bestRow) {
        const stepKey = mapRawStrokeToStepKey(divKey, bestRow.dataset.rowStroke);
        if (stepKey) {
          return {
            stepKey,
            matchNo: bestRow.dataset.rowMatch || ""
          };
        }
      }
    } else {
      const viewportLineY = window.innerHeight * 0.32;
      let bestRow = null;
      let bestDist = Infinity;
      for (const tr of rows) {
        const rect = tr.getBoundingClientRect();
        if (rect.height === 0) continue;
        if (rect.bottom < 40 || rect.top > window.innerHeight - 40) continue;
        const mid = (rect.top + rect.bottom) * 0.5;
        const dist = Math.abs(mid - viewportLineY);
        if (dist < bestDist) {
          bestDist = dist;
          bestRow = tr;
        }
      }
      if (bestRow) {
        const stepKey = mapRawStrokeToStepKey(divKey, bestRow.dataset.rowStroke);
        if (stepKey) {
          return {
            stepKey,
            matchNo: bestRow.dataset.rowMatch || ""
          };
        }
      }
    }
  }

  // 표 행이 화면에 없을 때는 현재 재생 슬라이더 위치 또는 종목 필터 기준
  if (divKey === "adult") {
    if (adultResStrokeFilter && adultResStrokeFilter !== "all" && adultResStrokeFilter !== "RELAY_ALL") {
      const k = mapRawStrokeToStepKey("adult", adultResStrokeFilter);
      if (k) return { stepKey: k, matchNo: "" };
    }
    const rIdx = Math.max(1, Math.min(ADULT_TOTAL_RACES, adultPlaybackRaceIndex || 1));
    const race = ADULT_RACES_DATA[rIdx - 1];
    if (race) {
      const k = mapRawStrokeToStepKey("adult", race.title);
      if (k) return { stepKey: k, matchNo: race.primary_match_no || "" };
    }
  } else {
    if (rawSheetStrokeFilter && rawSheetStrokeFilter !== "all") {
      const k = mapRawStrokeToStepKey("student", rawSheetStrokeFilter);
      if (k) return { stepKey: k, matchNo: "" };
    }
    const rIdx = Math.max(1, Math.min(STUDENT_TOTAL_RACES, studentPlaybackRaceIndex || 1));
    const race = STUDENT_RACES_DATA[rIdx - 1];
    if (race) {
      const k = mapRawStrokeToStepKey("student", race.title);
      if (k) return { stepKey: k, matchNo: race.primary_match_no || "" };
    }
  }

  const steps = COMP_DIVISION_STROKE_STEPS[divKey] || COMP_DIVISION_STROKE_STEPS.adult;
  return { stepKey: steps[0].key, matchNo: "" };
}

function updateCompFloatingStrokeBar() {
  if (ACTIVE_COMP_ID !== 'geoje-2026') { const bar = document.getElementById('compFloatingStrokeBar'); if (bar) bar.style.display = 'none'; return; }
  const barEl = document.getElementById("compFloatingStrokeBar");
  const stepsContainer = document.getElementById("compFloatingStrokeSteps");
  const vertPanel = document.getElementById("compFloatingVerticalPanel");
  const expandBtn = document.getElementById("btnToggleCompFloatingVertical");
  if (!barEl || !stepsContainer) return;

  const divKey = currentDivision === "adult" ? "adult" : "student";
  const steps = COMP_DIVISION_STROKE_STEPS[divKey] || COMP_DIVISION_STROKE_STEPS.adult;
  const { stepKey: activeStepKey } = detectFocusedStrokeInCompViewport(divKey);
  const activeIdx = Math.max(0, steps.findIndex(s => s.key === activeStepKey));

  if (expandBtn) {
    expandBtn.classList.toggle("is-open", isCompFloatingStrokeExpanded);
    expandBtn.setAttribute("aria-expanded", String(isCompFloatingStrokeExpanded));
    expandBtn.textContent = isCompFloatingStrokeExpanded ? "전체순서접기 ▼" : "전체순서보기 ▲";
  }

  if (vertPanel) {
    const divTitle = divKey === "adult" ? "성인부 전체 경기 순서" : "학생부 전체 경기 순서";
    vertPanel.innerHTML = `
      <div class="fsb-vert-header">
        <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg> ${escapeHtml(divTitle)} (${steps.length}종목)</span>
        <span style="font-size:11px; color:#94a3b8; font-weight:700;">항목 클릭 시 해당 종목으로 이동</span>
      </div>
      ${steps.map((st, idx) => {
        const isCurrent = st.key === activeStepKey;
        return `
          <button type="button" class="fsb-vert-step ${isCurrent ? "is-active" : ""}" data-comp-fsb-stroke-idx="${idx}">
            <span class="fsb-vert-step-left">
              <span class="fsb-vert-num">${idx + 1}</span>
              <span class="fsb-vert-title">${escapeHtml(st.fullLabel)}</span>
            </span>
            <span class="fsb-vert-range">${escapeHtml(st.rangeLabel)}</span>
          </button>
        `;
      }).join("")}
    `;
  }

  stepsContainer.innerHTML = steps.map((st, idx) => {
    const isCurrent = st.key === activeStepKey;
    const isPast = idx < activeIdx;
    const cls = isCurrent ? "is-active" : (isPast ? "is-past" : "");
    const arrowHtml = idx < steps.length - 1
      ? `<span class="fsb-step-arrow">-</span>`
      : "";
    return `
      <button type="button" class="fsb-step-chip ${cls}" data-comp-fsb-stroke-idx="${idx}" title="${escapeHtml(st.fullLabel)} (${escapeHtml(st.rangeLabel)}) 구간으로 이동">
        ${escapeHtml(st.key)}
      </button>${arrowHtml}
    `;
  }).join("");

  barEl.classList.toggle("is-visible", isCompFloatingStrokeBarVisible);
  barEl.classList.toggle("is-expanded", isCompFloatingStrokeExpanded);

  const activeChip = stepsContainer.querySelector(".fsb-step-chip.is-active");
  if (activeChip && typeof activeChip.scrollIntoView === "function") {
    activeChip.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  }
}

function getActiveCompScrollTop() {
  if (currentSubTab === "records") {
    const tblScroll = document.getElementById("recordsDbTableScroll");
    if (tblScroll) return tblScroll.scrollTop;
  }
  return window.scrollY || document.documentElement.scrollTop || 0;
}

function scrollToStrokeStepByIdx(idx) {
  const divKey = currentDivision === "adult" ? "adult" : "student";
  const steps = COMP_DIVISION_STROKE_STEPS[divKey] || COMP_DIVISION_STROKE_STEPS.adult;
  const targetStep = steps[idx];
  if (!targetStep) return;

  if (currentSubTab !== "records" && currentSubTab !== "result") {
    currentSubTab = "records";
    renderAll();
    syncRouteWithParentAndUrl();
  }

  // 전체 종목 순서대로 스크롤 탐색할 수 있도록 종목 필터가 다른 종목에 잠겨 있으면 전체로 해제
  if (divKey === "adult" && adultResStrokeFilter !== "all") {
    adultResStrokeFilter = "all";
    const sel = document.getElementById("adultResStrokeSelect");
    if (sel) sel.value = "all";
    renderAdultScheduleTableRows();
  } else if (divKey === "student" && rawSheetStrokeFilter !== "all") {
    rawSheetStrokeFilter = "all";
    const sel = document.getElementById("rawSheetStrokeSelect");
    if (sel) sel.value = "all";
    renderAllVerifiedSheetRows();
  }

  // 클릭 즉시 해당 종목 하이라이트 고정 (스크롤 애니메이션 중 이전 종목으로 튀는 현상 방지)
  forcedActiveStrokeKey = targetStep.key;
  forcedActiveStrokeUntil = Date.now() + 950;
  updateCompFloatingStrokeBar();

  const tableBodyId = currentSubTab === "result"
    ? "ourTeamResultTableBody"
    : (divKey === "adult" ? "adultResultScheduleTableBody" : "verifiedSheetTableBody");
  const tbody = document.getElementById(tableBodyId);
  if (tbody) {
    const rows = tbody.querySelectorAll("tr[data-row-stroke]");
    let matchedRow = null;
    for (const tr of rows) {
      if (mapRawStrokeToStepKey(divKey, tr.dataset.rowStroke) === targetStep.key) {
        matchedRow = tr;
        break;
      }
    }
    if (matchedRow) {
      if (currentSubTab === "records") {
        const tblScroll = document.getElementById("recordsDbTableScroll");
        if (tblScroll) {
          const scrollRect = tblScroll.getBoundingClientRect();
          const rowRect = matchedRow.getBoundingClientRect();
          const thead = tblScroll.querySelector("thead");
          const headerH = thead ? thead.getBoundingClientRect().height : 38;
          const targetTop = Math.max(0, tblScroll.scrollTop + (rowRect.top - scrollRect.top) - headerH - 4);
          tblScroll.scrollTo({ top: targetTop, behavior: "smooth" });
        } else {
          matchedRow.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      } else {
        const rowRect = matchedRow.getBoundingClientRect();
        const targetWinY = Math.max(0, (window.scrollY || document.documentElement.scrollTop || 0) + rowRect.top - 90);
        window.scrollTo({ top: targetWinY, behavior: "smooth" });
      }

      matchedRow.style.transition = "background-color 0.4s ease";
      const origBg = matchedRow.style.backgroundColor;
      matchedRow.style.backgroundColor = "#fef08a";
      setTimeout(() => {
        matchedRow.style.backgroundColor = origBg;
      }, 1200);
    }
  }
}

function bindCompFloatingStrokeBarEvents() {
  const clearForceOnManualInput = () => {
    if (forcedActiveStrokeKey && Date.now() > forcedActiveStrokeUntil - 650) {
      forcedActiveStrokeKey = null;
      forcedActiveStrokeUntil = 0;
    }
  };
  window.addEventListener("wheel", clearForceOnManualInput, { passive: true });
  window.addEventListener("touchmove", clearForceOnManualInput, { passive: true });

  window.addEventListener("scroll", () => {
    if (compFloatingScrollTicking) return;
    compFloatingScrollTicking = true;
    requestAnimationFrame(() => {
      compFloatingScrollTicking = false;
      const currY = getActiveCompScrollTop();
      if (!isCompFloatingStrokeBarVisible) {
        if (lastCompDismissedScrollY === null || Math.abs(currY - lastCompDismissedScrollY) > 36) {
          isCompFloatingStrokeBarVisible = true;
          lastCompDismissedScrollY = null;
        }
      }
      if (isCompFloatingStrokeBarVisible) {
        updateCompFloatingStrokeBar();
      }
    });
  }, { capture: true, passive: true });

  document.getElementById("btnToggleCompFloatingVertical")?.addEventListener("click", () => {
    isCompFloatingStrokeExpanded = !isCompFloatingStrokeExpanded;
    updateCompFloatingStrokeBar();
  });

  document.getElementById("btnCloseCompFloatingStrokeBar")?.addEventListener("click", () => {
    isCompFloatingStrokeBarVisible = false;
    isCompFloatingStrokeExpanded = false;
    lastCompDismissedScrollY = getActiveCompScrollTop();
    const barEl = document.getElementById("compFloatingStrokeBar");
    if (barEl) {
      barEl.classList.remove("is-visible", "is-expanded");
    }
  });

  document.getElementById("compFloatingStrokeBar")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-comp-fsb-stroke-idx]");
    if (!chip) return;
    const idx = Number(chip.dataset.compFsbStrokeIdx);
    if (Number.isFinite(idx)) {
      scrollToStrokeStepByIdx(idx);
    }
  });
}

function bootstrapCompetitionResultPage() {
  if (window.self !== window.top) {
    document.body.classList.add("is-embedded-iframe");
    document.body.classList.toggle("is-parent-mobile", isParentMobileHeaderVisible());
  }
  initFromUrl();
  syncCompAdminClass();
  initCompResultAuthWatcher();
  bindEvents();
  bindCompFloatingStrokeBarEvents();
  renderAll();
  syncRouteWithParentAndUrl();
  postRecordsDbHeaderStateToParent();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrapCompetitionResultPage);
} else {
  bootstrapCompetitionResultPage();
}
