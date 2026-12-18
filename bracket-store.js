// ==========================================================================
// Swimmers - 대진표 DB 저장소 (Firestore competition_brackets)
// 대진표(선수 실명)는 공개 저장소가 아니라 Firestore 에만 둔다.
// 다운로드를 줄이는 방식:
//   - 대회 설정(competitions.js)의 bracketDb.revs 에 부별 판(rev)이 적혀 있다 (앱과 함께 배포되므로 DB 읽기 없음).
//   - 기기에 같은 rev 가 저장돼 있으면 DB 를 전혀 읽지 않는다 → 예상 대진표 1번, 확정 대진표 1번만 받는다.
//   - 확정(final) 대진표는 바뀌지 않으므로 한 번 받으면 다시 받지 않는다.
//   - 받을 때도 문서 1개(부별) = 읽기 1회. Firebase SDK 없이 REST 로 받는다.
// ==========================================================================

const PROJECT_ID = "gmdc-swim-records";                      // firebase-config.js 와 같은 프로젝트
const API_KEY = "AIzaSyBA0ykFrEfU9YS33Zp_HNf3OnBX39WCEkA";    // 공개 웹 API 키 (firebase-config.js 와 동일)
const CACHE_PREFIX = "swimmers_bracket_v1_";
const FETCH_TIMEOUT_MS = 8000;
// DB 판이 앱 설정의 판과 다를 때(앱·DB 배포 순서가 어긋난 동안) 다시 확인하기까지 기다리는 시간
const REV_MISMATCH_RECHECK_MS = 6 * 60 * 60 * 1000;

export function bracketDocId(compId, division) {
  return `${compId}_${division}`;
}

function readCache(docId) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + docId);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function writeCache(docId, payload) {
  try {
    localStorage.setItem(CACHE_PREFIX + docId, JSON.stringify(payload));
  } catch (e) {
    // 저장 공간이 모자라면 이번 접속에서만 쓴다 (다음 접속 때 다시 받음)
    console.warn("[Bracket] 기기 저장 실패:", e && e.message);
  }
}

async function fetchWithTimeout(url) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    return await fetch(url, { cache: "no-store", signal: ctrl ? ctrl.signal : undefined });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchFromDb(collection, docId) {
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/`
    + `${encodeURIComponent(collection)}/${encodeURIComponent(docId)}?key=${API_KEY}&mask.fieldPaths=payload`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const doc = await res.json();
  const text = doc && doc.fields && doc.fields.payload && doc.fields.payload.stringValue;
  if (!text) throw new Error("payload 없음");
  return JSON.parse(text);
}

// 개발용: 로컬 서버에서만 .gitignore 된 private/brackets/ 의 원본을 쓴다 (DB 에 올리기 전 확인용)
async function fetchLocalPrivate(docId) {
  const host = typeof location !== "undefined" ? location.hostname : "";
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) return null;
  try {
    const res = await fetchWithTimeout(`private/brackets/${docId}.json`);
    return res.ok ? await res.json() : null;
  } catch (e) {
    return null;
  }
}

/** 압축 저장 형식 → 화면이 쓰는 경기 객체 */
export function expandBracketPayload(payload, division) {
  const divisionLabel = division === "student" ? "학생부" : "성인부";   // 대회 전체 문서(all)는 경기마다 dv 에 부가 적혀 있다
  const races = (payload.races || []).map((r, i) => ({
    primary_match_no: r.n,
    merged_match_nos: [r.n],
    is_merged: false,
    merge_note: null,
    title: r.t,
    original_headers: [`${r.n}. ${r.t}`],
    lanes: (r.l || []).map(([lane, name, team]) => ({
      lane, name, team,
      entry_record: null, rank: null, record: null, note: null,
      original_match_no: r.n, is_our_team: false, points: 0
    })),
    division: r.dv || divisionLabel,
    gender: r.g,
    stroke: r.s,
    distance: r.d,
    group: r.gr,
    is_relay: Boolean(r.r),
    base_duration_sec: r.b,
    planned_offset_sec: typeof r.o === "number" ? r.o : null,   // 이 부의 첫 경기부터 이 경기까지 누적 초 (휴식 제외)
    global_order: r.q || null,                                   // 대회 전체 경기 순서
    has_our_swimmer: false,
    race_index: i + 1
  }));
  const meta = {
    rev: payload.rev,
    status: payload.status,
    source: payload.source || "",
    start: payload.start || null,
    breaks: Array.isArray(payload.breaks) ? payload.breaks : [],
    generatedAt: payload.generated_at || null
  };
  return { races, meta };
}

/**
 * 부별 대진표 불러오기. expectedRev 와 같은 판이 기기에 있으면 DB 를 읽지 않는다.
 * 반환: { races, meta, from: "cache" | "db" | "local" | "stale-cache" | "none" }
 */
export async function loadBracket({ compId, division, collection = "competition_brackets", expectedRev = null }) {
  const docId = bracketDocId(compId, division);
  const cached = readCache(docId);
  if (cached && (!expectedRev || cached.rev === expectedRev)) {
    return { ...expandBracketPayload(cached, division), from: "cache" };
  }
  // 이 판을 찾으러 최근에 이미 DB 를 읽었는데 DB 에 다른 판이 있었으면, 한동안은 다시 읽지 않는다
  if (cached && expectedRev && cached._checked_for === expectedRev
      && Date.now() - (Number(cached._checked_at) || 0) < REV_MISMATCH_RECHECK_MS) {
    return { ...expandBracketPayload(cached, division), from: "cache" };
  }
  try {
    const payload = await fetchFromDb(collection, docId);
    if (expectedRev && payload.rev !== expectedRev) {
      console.warn(`[Bracket] DB 판(${payload.rev})이 앱 설정 판(${expectedRev})과 다릅니다 (${docId})`);
      payload._checked_for = expectedRev;
      payload._checked_at = Date.now();
    }
    writeCache(docId, payload);
    return { ...expandBracketPayload(payload, division), from: "db" };
  } catch (err) {
    console.warn(`[Bracket] DB 읽기 실패 (${docId}):`, err && err.message);
  }
  const local = await fetchLocalPrivate(docId);
  if (local) return { ...expandBracketPayload(local, division), from: "local" };
  if (cached) return { ...expandBracketPayload(cached, division), from: "stale-cache" };
  return { races: [], meta: null, from: "none" };
}
