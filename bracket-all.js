// ==========================================================================
// Swimmers - 대회요강 > 대진표 (학생부·성인부 모아 보기, 읽기 전용)
//
// 부별로 따로 진행한 대회(부산·거제 등)의 두 부 대진표를 한 화면에서 본다.
//   - 순서: 대회 전체 순서(global_order)가 있으면 그 순서, 없으면 학생부 → 성인부 (부마다 머리줄)
//   - 상태: 각 부 진행 문서(live-service.subscribeLiveStatus)에서 끝남·진행 중과 실제 출발 시각을 읽는다
//   - 진행 조작(시작·휴게·호출)은 하지 않는다 → 각 부 대진표 화면에서
// 한 줄 순서 대회(singleSequence, 경남)는 이 화면이 아니라 live-schedule.html?div=all 을 쓴다 (sidebar.js 'bracket').
// 의존: competitions.js, races-data.js, live-service.js, user-team-store.js, display-prefs.js
// ==========================================================================
import { getCompetitionById, getActiveCompetitionIdFromUrlOrStorage } from "./competitions.js?v=20261220v24";
import { getRacesData } from "./races-data.js?v=20261220v24";
import { subscribeLiveStatus } from "./live-service.js?v=20261220v24";
import { getUserTeamConfig, isIndividualTeam } from "./user-team-store.js?v=20261208v2";
import { shortenFullTitle, displayTeamName } from "./display-prefs.js?v=20261218v3";

const COMP_ID = getActiveCompetitionIdFromUrlOrStorage();
const COMP = getCompetitionById(COMP_ID);
const DIVS = ["student", "adult"];
const VIEW_KEY = `swimmers_bracket_all_view_${COMP_ID}`;

const races = { student: getRacesData(COMP_ID, "student") || [], adult: getRacesData(COMP_ID, "adult") || [] };
const live = { student: null, adult: null };
let view = "all";
let query = "";
try { const v = localStorage.getItem(VIEW_KEY); if (DIVS.includes(v) || v === "all") view = v; } catch (e) {}

const teamCfg = getUserTeamConfig(COMP_ID, COMP.ourTeams || []);
const ourEntries = teamCfg.entries.length ? teamCfg.entries : (COMP.ourTeams || []);
const ourSet = new Set(ourEntries.map(s => String(s).trim()).filter(Boolean));
const isOurs = l => (!isIndividualTeam(l.team) && ourSet.has(String(l.team || "").trim())) || ourSet.has(String(l.name || "").trim());

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function divLabel(div) {
  return (COMP.divisionLabels && COMP.divisionLabels[div]) || (div === "student" ? "학생부" : "성인부");
}
function dateLabel(div) {
  const d = COMP.divisionDateLabels && COMP.divisionDateLabels[div];
  return d ? ` · ${d}` : "";
}
function hm(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 이 부 진행 문서에서 경기 상태: { state: 'done'|'running'|'', at } */
function stateOf(div, race) {
  const s = live[div];
  if (!s) return { state: "" };
  const h = (Array.isArray(s.history) ? s.history : []).find(x => x && x.race_index === race.race_index);
  const cur = Number(s.current_race_index) || 0;
  if (s.status === "finished") return { state: "done", at: h && h.started_at };
  if (cur === race.race_index && (s.status === "running" || s.status === "paused")) return { state: "running", at: s.current_race_started_at };
  if (h || (cur > race.race_index)) return { state: "done", at: h && h.started_at };
  return { state: "" };
}

/** 보여 줄 순서: [{div, race}] (+ 부가 바뀌는 곳에 머리줄) */
function orderedList() {
  const list = [];
  for (const div of DIVS) races[div].forEach(r => list.push({ div, race: r }));
  if (list.length && list.every(x => typeof x.race.global_order === "number")) {
    list.sort((a, b) => a.race.global_order - b.race.global_order);
  }
  return list;
}

function matches(race, q) {
  if (!q) return true;
  const hay = [race.primary_match_no, race.title, ...(race.lanes || []).flatMap(l => [l.name, l.team])].join(" ").toLowerCase();
  return hay.includes(q);
}

function render() {
  const root = document.getElementById("bracketAllList");
  const q = query.trim().toLowerCase();
  let lastDiv = null;
  const rows = [];
  for (const { div, race } of orderedList()) {
    if (view !== "all" && div !== view) continue;
    if (!matches(race, q)) continue;
    if (div !== lastDiv) {
      rows.push(`<div class="ba-div-head">${esc(divLabel(div))}${esc(dateLabel(div))}</div>`);
      lastDiv = div;
    }
    const st = stateOf(div, race);
    const title = shortenFullTitle(race.title) || race.title || "";
    const lanes = (race.lanes || []).slice().sort((a, b) => Number(a.lane) - Number(b.lane)).map(l => {
      const ours = isOurs(l);
      const team = l.team && l.team !== l.name ? ` <span class="ba-team">${esc(displayTeamName(l.team))}</span>` : "";
      return `<span class="ba-lane${ours ? " is-ours" : ""}"><b>${esc(l.lane)}</b> ${esc(l.name || l.team || "")}${team}</span>`;
    }).join("");
    const badge = st.state === "done" ? `<span class="ba-state done">완료${st.at ? ` ${esc(hm(st.at))}` : ""}</span>`
      : st.state === "running" ? `<span class="ba-state running">진행 중${st.at ? ` ${esc(hm(st.at))}` : ""}</span>` : "";
    rows.push(`<article class="ba-card ${st.state ? `is-${st.state}` : ""}">
      <div class="ba-head"><span class="ba-no">${esc(race.primary_match_no)}</span>
        <span class="ba-div ${div}">${esc(divLabel(div))}</span>
        <span class="ba-title" title="${esc(race.title)}">${esc(title)}</span>${badge}</div>
      <div class="ba-lanes">${lanes || '<span class="ba-empty">선수 없음</span>'}</div>
    </article>`);
  }
  root.innerHTML = rows.join("") || `<p class="ba-none">조건에 맞는 경기가 없습니다.</p>`;
  document.querySelectorAll("[data-ba-view]").forEach(b => b.setAttribute("aria-pressed", String(b.getAttribute("data-ba-view") === view)));
}

function init() {
  document.title = `대진표 - ${COMP.shortTitle}`;
  const meta = document.getElementById("bracketAllMeta");
  if (meta) meta.textContent = `${COMP.dateRange} · ${COMP.venue} · 학생부 ${races.student.length}경기 · 성인부 ${races.adult.length}경기`;
  document.querySelectorAll("[data-ba-view]").forEach(b => {
    if (b.getAttribute("data-ba-view") !== "all") b.textContent = divLabel(b.getAttribute("data-ba-view"));
    b.addEventListener("click", () => {
      view = b.getAttribute("data-ba-view");
      try { localStorage.setItem(VIEW_KEY, view); } catch (e) {}
      render();
    });
  });
  document.getElementById("bracketAllSearch")?.addEventListener("input", e => { query = e.target.value; render(); });
  // 각 부 대진표(진행 기록·호출)로 가는 길
  document.querySelectorAll("[data-goto-view]").forEach(a => a.addEventListener("click", e => {
    e.preventDefault();
    const hash = `#/${COMP_ID}/${a.getAttribute("data-goto-view")}`;
    try { (window.top || window).location.hash = hash; } catch (err) { location.href = `index.html${hash}`; }
  }));
  render();
  for (const div of DIVS) {
    subscribeLiveStatus(div, status => { live[div] = status; render(); });
  }
}

init();
