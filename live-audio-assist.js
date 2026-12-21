// ==========================================================================
// Swimmers - 마이크 자동 진행 (대진표 화면, 관리자 전용)
//
// 노트북 마이크로 수영장 소리를 듣는다.
//   1) 출발 부저 감지: 마이크 소리의 주파수를 보고 '삐-' 소리(0.35~2.5초 이어지는 고른 음)를 찾는다.
//      대회장마다 부저 음이 달라서, 부저가 울린 직후 [방금 소리가 부저]를 누르면 그 음(두 음까지)을 배워 그 음만 본다.
//      배우기 전에는 목소리에도 걸리므로(부산 녹음에서 분당 2번) '부저 비슷한 소리'로 알리기만 하고 넘기지 않는다.
//      패널의 '지금 소리' 줄에 가장 센 음과 배운 음별 세기가 보여, 왜 걸렸는지·안 걸렸는지 볼 수 있다.
//   2) 안내 방송 확인: 크롬 음성 인식(Web Speech, ko-KR)이 받아 적은 글에서 부저 전 45초 안의 안내
//      ("남자 일반부 5그룹 핀자유형 100미터 결승 1조", "101번 1조" …)를 찾아 대진표의 다음 경기들과 맞춰 본다.
//   3) 순서 넘기기: 부저가 울리면 다음 경기를 시작한다. 안내가 다른 경기(건너뜀 등)를 분명히 가리키면 그 경기로,
//      안내가 지금 경기를 가리키면(재출발) 넘기지 않는다.
//   4) whisper 보조 확인: 음성 인식이 안 되거나 안내를 못 찾으면, 부저 전 45초 녹음을 집 PC 의 whisper 일꾼
//      (swimmers-audio-lab/live-asr-worker)에 보낸다(Firestore competition_live_status 의 asr_ 문서). 결과가 다른 경기를
//      분명히 가리키면 바로잡는다. [whisper로 확인] 버튼으로 손으로도 보낼 수 있다.
//
//   5) 부저 가르치기·녹음 모으기(buzzer-teacher.js): [방금 소리가 부저]·[🔔 부저 울림 표시]를 누를 때마다 그 녹음에서
//      부저를 찾아 예시로 쌓고(덮어쓰지 않음), 예시 5개부터는 예시들의 공통 음(부저 지문)으로 감지한다.
//      누른 부저·자동 감지 부저마다 [45초 전~3초 뒤] 녹음과 정답 라벨(경기)을 저장한다 → swimmers-audio-lab/audio-lab
//
// 의존: buzzer-teacher.js · buzzer-model.js (Firestore 는 REST 로 쓴다). live-schedule.js 가 createAudioAssist() 로 만들고 콜백을 넘긴다.
// 내보내기: createAudioAssist, parseAnnouncements, scoreAnnouncement, raceFeatures, koreanToInt (시험용),
//           BUZZER, frameFeatures, toneRatio, createBuzzerDetector (부저 감지 — 시험대도 같은 코드를 쓴다)
// ==========================================================================
import { inferRace, createVoiceTracker, isJunkText, INFER, spokenAnnouncement, progressFloor } from "./race-infer.js?v=20261221v55";
import { createBuzzerTeacher } from "./buzzer-teacher.js?v=20261221v55";
import { askToStart } from "./mini-ask.js?v=20261221v55";
import { recordToast } from "./toast-log.js?v=20261221v55";

const PROJECT_ID = "gmdc-swim-records";
const API_KEY = "AIzaSyBA0ykFrEfU9YS33Zp_HNf3OnBX39WCEkA";   // 공개 웹 API 키 (firebase-config.js 와 동일)
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const ASR_COLLECTION = "competition_live_status";   // 규칙: get·create·update 허용, list 막힘 → 무작위 문서 이름으로 주고받는다

const SR = 16000;                 // 녹음 보관 표본율 (whisper 입력)
const RING_SEC = 70;              // 녹음 보관 길이
// 서버(작업 PC whisper) 확인은 기기 안에서 안내를 연속 N번 확인하지 못했을 때부터 쓴다 (데이터 아끼기).
// N 은 설정 > 기본 설정에서 바꾼다 (이 기기에만 저장, 0 = 서버 안 씀). 기기 안에서 한 번이라도 확인되면 다시 0부터 센다.
export const SERVER_AFTER_KEY = "swimmers_audio_server_after";
export const SERVER_AFTER_DEFAULT = 5;
export function getServerAfter() {
  try { const v = localStorage.getItem(SERVER_AFTER_KEY); const n = Number(v); if (v !== null && Number.isFinite(n) && n >= 0) return Math.round(n); } catch (e) {}
  return SERVER_AFTER_DEFAULT;
}
const CLIP_BEFORE_SEC = 45;       // 부저 전 몇 초를 확인하나 (부산 녹음 시험에서 45초가 가장 잘 맞음)
const CLIP_AFTER_SEC = 1.5;
const SPEECH_SETTLE_MS = 1800;    // 부저 뒤 음성 인식 마지막 문장이 들어올 때까지 기다림
const WHISPER_TIMEOUT_MS = 90000;
const CONFIDENT_SCORE = 3;
const CONFIDENT_GAP = 1.5;

// ---------------------------------------------------------------------------
// 안내 방송 글 → 특징
// ---------------------------------------------------------------------------
const KNUM = { "영": 0, "공": 0, "일": 1, "한": 1, "이": 2, "두": 2, "삼": 3, "세": 3, "사": 4, "네": 4,
  "오": 5, "다섯": 5, "육": 6, "여섯": 6, "칠": 7, "일곱": 7, "팔": 8, "여덟": 8, "구": 9, "아홉": 9 };

export function koreanToInt(raw) {
  const s = String(raw || "").trim();
  if (/^\d+$/.test(s)) return Number(s);
  if (s in KNUM) return KNUM[s];
  // 한 자리씩 읽은 번호: "일일구" = 119, "이공삼" = 203 (사회자 안내 "경기번호 일일구 다시 삼")
  if (/^[영공일이삼사오육칠팔구]{2,}$/.test(s)) return Number([...s].map(ch => KNUM[ch]).join(""));
  let total = 0, cur = 0;
  for (const ch of s) {
    if (ch in KNUM) cur = KNUM[ch];
    else if (ch === "백" || ch === "십") { total += (cur || 1) * (ch === "백" ? 100 : 10); cur = 0; }
    else return null;
  }
  return total + cur;
}

const STROKES = [
  ["혼계영", /혼계\s*영|혼\s*계영/],
  ["계영", /계\s*영|개형|계양|개영/],
  ["핀자유형", /핀\s*(?:수영\s*)?자유\s*형|핀\s*자유|핀\s*수영/],
  ["자유형", /자유\s*형|자유|자형|자영|자율형/],
  ["평영", /평\s*영/],
  ["배영", /배\s*영/],
  ["접영", /접\s*영/]
];
const STROKE_ANY = new RegExp(STROKES.map(([, p]) => `(?:${p.source})`).join("|"), "g");
const KN = "[일이삼사오육칠팔구십백공영]";
// 조는 두 글자까지("십이" = 12) — 단 "일 일반부"가 붙어 "일일반부"로 적힌 경우는 한 글자만
const NO_RE = new RegExp(`(\\d{3}|${KN}{2,4})\\s*번?\\s*(?:[-–.·]|의|다시|대시|에|번)\\s*(\\d{1,2}|${KN}{1,2}(?!반))\\s*조?`);
// "203번" 또는 "경기번호 이공삼"("번" 없이)
const MAJOR_RE = new RegExp(`경기\\s*번호\\s*(\\d{3}|${KN}{3})|(\\d{3}|백${KN}{0,3})\\s*번`);
const HEAT_RE = /(\d{1,2}|[일이삼사오육칠팔구십]{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉)\s*조/;
const DIST_RE = /(50|100|200|오십|백|이백)\s*(?:m|M|미터|메터|엠)/;
const GROUP_RE = /([1-8]|[일이삼사오육칠팔])\s*(?:그룹|G|지\b|쥐)/;

function strokeOf(t) {
  for (const [name, pat] of STROKES) if (pat.test(t)) return name;
  return null;
}
function genderOf(t) {
  const s = t.replace(/\s/g, "");
  if (/남(자|,|·)?여자|남녀|혼성/.test(s)) return "혼성";
  if (/남자|남성|얌자/.test(s)) return "남자";
  if (/여자|여성/.test(s)) return "여자";
  return null;
}
function divisionOf(t) {
  const s = t.replace(/\s/g, "");
  if (/학생부|학생/.test(s)) return "학생부";
  if (/일반부|성인부|일반|성인/.test(s)) return "성인부";
  return null;
}
function ageOf(t) {
  const s = t.replace(/\s/g, "");
  if (/12세|십이세/.test(s)) return "12세이하";
  if (/15세|십오세/.test(s)) return "15세이하";
  return null;
}
function groupOf(t) {
  const m = t.match(GROUP_RE);
  if (!m) return null;
  const n = koreanToInt(m[1]);
  return n ? `${n}G` : null;
}

/**
 * 받아 적은 글 조각들([{t: ms, text}]) → 안내 목록 [{t, text, number, major, heat, gender, division, group, age, stroke, distance}]
 * 영법 낱말이나 경기 번호를 중심으로 앞 30자 · 뒤 25자를 잘라 읽는다 (부산 녹음 분석 도구 race_timeline.py 와 같은 방식).
 */
export function parseAnnouncements(pieces) {
  const marks = [];
  let text = "";
  for (const p of pieces) {
    marks.push([text.length, p.t]);
    text += String(p.text || "") + " ";
  }
  const timeAt = pos => {
    let t = marks.length ? marks[0][1] : 0;
    for (const [at, ms] of marks) { if (at <= pos) t = ms; else break; }
    return t;
  };
  const hits = [];
  for (const m of text.matchAll(STROKE_ANY)) hits.push([m.index, m.index + m[0].length]);
  for (const m of text.matchAll(new RegExp(NO_RE.source, "g"))) hits.push([m.index, m.index + m[0].length]);
  for (const m of text.matchAll(new RegExp(MAJOR_RE.source, "g"))) hits.push([m.index, m.index + m[0].length]);
  hits.sort((a, b) => a[0] - b[0]);
  const found = [];
  for (const [s, e] of hits) {
    const a = Math.max(0, s - 30), b = Math.min(text.length, e + 25);
    const win = text.slice(a, b);
    const core = text.slice(a, e);
    const after = text.slice(s, b);
    const hm = after.match(HEAT_RE);
    let heat = hm ? koreanToInt(hm[1]) : null;
    if (hm && /총\s*$/.test(after.slice(0, hm.index))) heat = 1;   // "총 3조" = 조 수 → 이제 1조
    const nm = win.match(NO_RE);
    const mm = win.match(MAJOR_RE);
    const number = nm ? [koreanToInt(nm[1]), koreanToInt(nm[2])] : null;
    const major = number ? number[0] : (mm ? koreanToInt(mm[1] || mm[2]) : null);
    const stroke = strokeOf(text.slice(s, e)) || strokeOf(win);
    if (!number && !major && !(stroke && (hm || /결승|경기|진행|준비/.test(win)))) continue;
    const gender = genderOf(core), division = divisionOf(core), group = groupOf(core), age = ageOf(core);
    if (!number && !major && !gender && !division && !group && heat == null) continue;   // 해설
    const dm = win.match(DIST_RE);
    found.push({
      t: timeAt(s), text: win.replace(/\s+/g, " ").trim(),
      number: number && number[0] >= 100 && number[1] >= 1 ? number : null,
      major: major && major >= 100 ? major : null,
      heat, gender, division, group, age, stroke,
      distance: dm ? koreanToInt(dm[1] === "백" ? "100" : dm[1]) : null
    });
  }
  // 8초 안에 겹친 것은 특징이 가장 많은 하나만
  const richness = x => ["gender", "division", "group", "age", "stroke", "distance", "heat"].filter(k => x[k] != null).length
    + (x.number ? 4 : 0) + (x.major ? 2 : 0);
  const merged = [];
  for (const x of found.sort((p, q) => p.t - q.t)) {
    const last = merged[merged.length - 1];
    if (last && x.t - last.t < 8000) { if (richness(x) > richness(last)) merged[merged.length - 1] = x; }
    else merged.push(x);
  }
  return merged;
}

/** 대진표 경기 → 안내와 비교할 특징 */
export function raceFeatures(race) {
  const no = String(race.primary_match_no || "");
  const [maj, min] = no.split("-");
  const title = String(race.title || "");
  const dist = (title.match(/(\d+)\s*m/) || [])[1];
  return {
    major: Number(maj) || null,
    minor: Number(min) || 1,
    gender: race.gender || genderOf(title),
    division: race.division || divisionOf(title),
    group: (title.match(/\b([1-8])G\b/) || [])[1] ? `${title.match(/\b([1-8])G\b/)[1]}G` : null,
    age: ageOf(title),
    stroke: race.stroke || strokeOf(title),
    distance: dist ? Number(dist) : null
  };
}

/** 안내 a 가 경기 r(raceFeatures) 를 가리킬 점수. 3 미만이면 짝지을 수 없음 */
export function scoreAnnouncement(a, f) {
  if (a.number) {
    if (a.number[0] === f.major && a.number[1] === f.minor) return 10;
    if (a.number[0] === f.major) return 4;
  }
  let s = a.major && a.major === f.major ? 4 : 0;
  if (a.major && a.major !== f.major) return 0;
  for (const [got, want, w] of [[a.stroke, f.stroke, 1.5], [a.group, f.group, 1.5], [a.age, f.age, 1.5],
    [a.division, f.division, 1], [a.gender, f.gender, 1], [a.distance, f.distance, 0.5]]) {
    if (got == null || want == null) continue;
    if (got === want || want === "혼성") s += w;
    else return 0;
  }
  if (a.heat != null) s += a.heat === f.minor ? 2 : -10;
  return s;
}

/**
 * 후보 경기들 중 안내가 가리키는 경기. 가장 늦은(부저에 가까운) 안내부터 본다.
 * 반환: { index, score, second, ann } 또는 null (분명하지 않음)
 */
function pickFromAnnouncements(anns, candidates) {
  for (const a of [...anns].reverse()) {
    const scored = candidates.map(c => ({ index: c.race_index, s: scoreAnnouncement(a, raceFeatures(c)) }))
      .sort((p, q) => q.s - p.s);
    if (!scored.length || scored[0].s < CONFIDENT_SCORE) continue;
    const second = scored[1] ? scored[1].s : 0;
    if (scored[0].s - second < CONFIDENT_GAP) return { index: null, score: scored[0].s, second, ann: a, ambiguous: true };
    return { index: scored[0].index, score: scored[0].s, second, ann: a };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 소리: μ-law, base64
// ---------------------------------------------------------------------------
function muLawEncode(int16) {
  const out = new Uint8Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    let x = int16[i];
    const sign = x < 0 ? 0x80 : 0;
    if (x < 0) x = -x;
    x = Math.min(x, 32635) + 0x84;
    let exp = 7;
    for (let m = 0x4000; (x & m) === 0 && exp > 0; m >>= 1) exp--;
    const mant = (x >> (exp + 3)) & 0x0f;
    out[i] = ~(sign | (exp << 4) | mant) & 0xff;
  }
  return out;
}
function bytesToBase64(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

// Firestore REST 값 변환 (필요한 형태만)
function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Uint8Array) return { bytesValue: bytesToBase64(v) };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === "object") return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toFsValue(x)])) } };
  return { stringValue: String(v) };
}
function fromFsValue(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromFsValue);
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fromFsValue(x)]));
  return null;
}
async function fsCreate(docId, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toFsValue(v)]));
  const res = await fetch(`${FS_BASE}/${ASR_COLLECTION}?documentId=${encodeURIComponent(docId)}&key=${API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields })
  });
  if (!res.ok) throw new Error(`whisper 요청 저장 실패 (${res.status})`);
}
/** 있으면 고치고 없으면 만든다 (규칙: competition_live_status 는 create·update 허용) */
async function fsPatch(docId, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toFsValue(v)]));
  const res = await fetch(`${FS_BASE}/${ASR_COLLECTION}/${encodeURIComponent(docId)}?key=${API_KEY}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields })
  });
  if (!res.ok) throw new Error(`저장 실패 (${res.status})`);
}
async function fsGet(docId) {
  const res = await fetch(`${FS_BASE}/${ASR_COLLECTION}/${encodeURIComponent(docId)}?key=${API_KEY}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`문서 읽기 실패 (${res.status})`);
  const doc = await res.json();
  return Object.fromEntries(Object.entries(doc.fields || {}).map(([k, v]) => [k, fromFsValue(v)]));
}

// ---------------------------------------------------------------------------
// 부저 감지 (순수 계산 — 브라우저와 시험대가 같은 코드를 쓴다)
//
// 부산 녹음 10.2시간(출발음 298번)에 돌려 본 결과 (2026-12-18, scratchpad buzzer 시험대):
//   · 배운 음 없이 '가장 센 고른 음'만 보면 헛감지 1232번(분당 2번) — 해설·안내 목소리에 다 걸린다.
//   · 부저의 두 음(890+1023Hz)을 함께 보면 헛감지 9번, 한 음만 보면 508번.
//   · 한 음만 배웠을 때는 '그 음이 가장 센 음이고 ±6Hz 안에 고정'이어야 21번으로 준다.
// → 부저 음을 배우기 전에는 넘기지 않고 '부저 비슷한 소리'로 알리기만 한다.
//   [방금 소리가 부저](learn)는 부저 298번 직후에 눌러 보면 맞게 277 · 엉뚱 18 · 못 배움 3 (두 음 245).
//   집에서 목소리 직후에 누르면 28번 중 27번은 목소리를 배운다 → 배운 음을 기록에 보여 주고 [지우기]로 되돌린다.
// ---------------------------------------------------------------------------
export const BUZZER = {
  MIN_SEC: 0.35, MAX_SEC: 2.5,
  REFRACTORY_MS: 8000,          // 부저 한 번에 한 번만 (끝음·울림 무시)
  GAP_FRAMES: 2,                // 2프레임까지 끊겨도 이어 본다
  GENERIC_RATIO: 30,            // 배운 음이 없을 때: 가장 센 음이 300~4000Hz 중앙값의 30배 (알리기만)
  GENERIC_DRIFT_HZ: 40,
  LEARNED_RATIO: 18,            // 배운 음: 각 음이 중앙값의 18배
  LEARNED_WIN_HZ: 15,
  SINGLE_HOLD_HZ: 6,            // 한 음만 배웠을 때: 가장 센 음이 그 음 ±6Hz
  CAL_WINDOW_MS: 6000,          // [방금 소리가 부저]: 최근 6초
  CAL_MIN_FRAMES: 3,
  CAL_MIN_SEC: 0.45,            // 배울 소리는 0.45초 이상 (안내 목소리의 짧은 고른 조각을 거른다)
  CAL_MAX_SEC: 3,
  CAL_MIN_STEADY_SHARE: 0.6,    // 배울 소리: 프레임의 60% 이상이 가운데 주파수 ±3Hz 안 (부저는 고정음, 목소리는 흔들림)
  CAL_STEADY_WEIGHT: 4,         // 후보 점수 = 프레임 수 × (평균 세기)^CAL_LOUDNESS_WEIGHT × (고른 비율)^CAL_STEADY_WEIGHT
  CAL_LOUDNESS_WEIGHT: 0,       //   세기는 빼고 길이·고른 정도로 고른다 (가까운 안내 목소리가 더 세서 부저를 이기던 문제)
  CAL_MAX_PEAKS: 5,             // 중앙값 스펙트럼의 18배 넘는 봉우리가 이보다 많으면 목소리·음악으로 본다
  CAL_SECOND_SHARE: 0.25,       // 둘째 음은 첫 음 세기의 25% 이상 · 50Hz 이상 떨어져야
  CAL_SECOND_PRESENCE: 0.4,     //   그리고 같은 묶음 프레임의 40% 이상에서 18배를 넘고
  CAL_SECOND_STEADY: 0.4,       //   그 가운데 40% 이상이 ±3Hz 안 (부저와 겹친 목소리 배음 거르기)
  CAL_SECOND_MIN_GAP_HZ: 50
};
const PEAK_LO_HZ = 400, PEAK_HI_HZ = 2500, MED_LO_HZ = 300, MED_HI_HZ = 4000;

const dbToRatio = d => Math.pow(10, d / 20);

/** AnalyserNode.getFloatFrequencyData 한 프레임(dB) → 중앙값·가장 센 음·보간 주파수·400~2500Hz 칸별 배수 */
export function frameFeatures(db, binHz) {
  const lo = Math.max(1, Math.floor(MED_LO_HZ / binHz)), hi = Math.min(db.length - 2, Math.ceil(MED_HI_HZ / binHz));
  const sorted = Float32Array.from(db.subarray ? db.subarray(lo, hi + 1) : db.slice(lo, hi + 1)).sort();
  const medDb = sorted[Math.floor(sorted.length / 2)];
  const plo = Math.floor(PEAK_LO_HZ / binHz), phi = Math.min(db.length - 2, Math.ceil(PEAK_HI_HZ / binHz));
  let bi = plo;
  for (let i = plo + 1; i <= phi; i++) if (db[i] > db[bi]) bi = i;
  const ok = Number.isFinite(medDb) && Number.isFinite(db[bi]);
  const a = db[bi - 1], b = db[bi], c = db[bi + 1], den = a - 2 * b + c;
  let p = Math.abs(den) > 1e-9 ? 0.5 * (a - c) / den : 0;
  if (!Number.isFinite(p)) p = 0;
  p = Math.max(-0.5, Math.min(0.5, p));
  const rel = new Float32Array(phi - plo + 1);
  if (ok) for (let i = plo; i <= phi; i++) rel[i - plo] = dbToRatio(db[i] - medDb);
  return { medDb, peakHz: bi * binHz, fint: (bi + p) * binHz, ratio: ok ? dbToRatio(db[bi] - medDb) : 0, rel, plo };
}

/** 배운 음 fz 근처(±LEARNED_WIN_HZ)에서 가장 센 칸의 세기 (중앙값 배수) */
export function toneRatio(db, binHz, medDb, fz) {
  const lo = Math.max(0, Math.floor((fz - BUZZER.LEARNED_WIN_HZ) / binHz)), hi = Math.min(db.length - 1, Math.ceil((fz + BUZZER.LEARNED_WIN_HZ) / binHz));
  let m = -Infinity;
  for (let i = lo; i <= hi; i++) if (db[i] > m) m = db[i];
  return Number.isFinite(m) && Number.isFinite(medDb) ? dbToRatio(m - medDb) : 0;
}

/**
 * 부저 감지기. push(dB 프레임, 시각ms, 프레임 길이초) 를 부르면, 조건에 맞는 소리가 끝날 때 한 번 결과를 준다:
 *   { at, dur, kind: "learned"|"generic", hz, spread, ratio }
 *   kind "generic" = 배운 음이 없는 상태에서 들은 '부저 비슷한 소리' (넘기지 않고 알리기만 할 것)
 * learn(시각ms) = [방금 소리가 부저], meter(시각ms) = 화면에 보일 지금 소리 수치.
 */
export function createBuzzerDetector(binHz, tones = null, onDebug = null) {
  const d = { tones: normTones(tones), hist: [], tone: null, lastAt: -Infinity };
  // 디버그: 이어진 소리 하나가 끝날 때마다 결과(감지·버림과 까닭)를 알린다
  const report = (t, dur, outcome) => {
    if (!onDebug) return;
    try { onDebug({ type: "tone-end", kind: t.kind, start: t.start, dur: Math.round(dur * 100) / 100, frames: t.n, hz: Math.round(t.fsum / t.n), spreadHz: Math.round(t.fmax - t.fmin), maxRatio: Math.round(t.maxR), outcome }); } catch (e) {}
  };

  function push(db, nowMs, frameSec) {
    const f = frameFeatures(db, binHz);
    const learned = d.tones;
    let on, kind, r, toneRatios = null;
    if (learned) {
      kind = "learned";
      toneRatios = learned.map(fz => toneRatio(db, binHz, f.medDb, fz));
      if (learned.length >= 2) {
        r = Math.min(...toneRatios);
        on = r > BUZZER.LEARNED_RATIO;
      } else {
        r = toneRatios[0];
        on = r > BUZZER.LEARNED_RATIO && Math.abs(f.fint - learned[0]) < BUZZER.SINGLE_HOLD_HZ;
      }
    } else {
      kind = "generic";
      r = f.ratio;
      on = r > BUZZER.GENERIC_RATIO && (!d.tone || Math.abs(f.peakHz - d.tone.freq) < BUZZER.GENERIC_DRIFT_HZ);
    }
    d.hist.push({ t: nowMs, ratio: f.ratio, peakHz: f.peakHz, fint: f.fint, rel: f.rel, plo: f.plo, toneRatios, medDb: f.medDb, on, r });
    while (d.hist.length && d.hist[0].t < nowMs - BUZZER.CAL_WINDOW_MS - 1000) d.hist.shift();

    if (on) {
      if (!d.tone) d.tone = { start: nowMs - frameSec * 1000, gap: 0, freq: f.peakHz, kind, n: 0, maxR: 0, fsum: 0, fmin: Infinity, fmax: -Infinity };
      const t = d.tone;
      t.gap = 0; t.n++; t.maxR = Math.max(t.maxR, r); t.fsum += f.fint;
      t.fmin = Math.min(t.fmin, f.fint); t.fmax = Math.max(t.fmax, f.fint);
      return null;
    }
    if (!d.tone) return null;
    d.tone.gap++;
    if (d.tone.gap <= BUZZER.GAP_FRAMES) return null;
    const t = d.tone;
    d.tone = null;
    const dur = (nowMs - t.start) / 1000 - t.gap * frameSec;
    if (dur < BUZZER.MIN_SEC) { report(t, dur, `버림: 너무 짧음(${BUZZER.MIN_SEC}초 미만)`); return null; }
    if (dur > BUZZER.MAX_SEC) { report(t, dur, `버림: 너무 김(${BUZZER.MAX_SEC}초 초과)`); return null; }
    if (t.start - d.lastAt <= BUZZER.REFRACTORY_MS) { report(t, dur, `버림: 직전 부저 ${BUZZER.REFRACTORY_MS / 1000}초 안`); return null; }
    report(t, dur, t.kind === "learned" ? "감지: 배운 음" : "감지: 부저 비슷한 소리(알리기만)");
    d.lastAt = t.start;
    return { at: t.start, dur, kind: t.kind, hz: t.fsum / t.n, spread: t.fmax - t.fmin, ratio: t.maxR };
  }

  /**
   * 최근 6초 → 배울 음 (두 개까지). 실패하면 { error, seen }
   *   1) 칸(±1칸)마다 '중앙값 18배 넘는 센 음'이 이어진 묶음(3프레임~3초)을 모은다
   *      (대회장은 늘 시끄러워 '고른 음 프레임'만으로 자르면 묶음이 몇 초씩 이어진다 → 칸마다 본다)
   *   2) 0.45초 이상이고 프레임의 60% 이상이 가운데 주파수 ±3Hz 안인(부저처럼 고른) 묶음 가운데
   *      '프레임 수 × 고른 비율⁴'이 가장 큰 것을 고른다. 세기는 보지 않는다 — 마이크 가까운 안내 목소리가 부저보다 세서
   *      세기 합으로 고르면 부산 298번 중 92번을 목소리로 배웠다 (지금 18번)
   *   3) 그 묶음 프레임들의 칸별 중앙값 스펙트럼에서 첫 음 = 묶음 근처(±3칸) 봉우리, 둘째 음 = 첫 음과 50Hz 이상 떨어지고
   *      세기가 25% 이상이며 같은 프레임들에서도 이어진(40% 이상 · 그중 40% 이상 ±3Hz) 가장 센 봉우리
   */
  function learn(nowMs, debug = false) {
    const frames = d.hist.filter(h => h.t > nowMs - BUZZER.CAL_WINDOW_MS);
    const K = frames.length;
    if (K < BUZZER.CAL_MIN_FRAMES) return { error: "마이크를 켠 지 얼마 안 되어 들은 소리가 없습니다." };
    const n = frames[0].rel.length, plo0 = frames[0].plo;
    const frameSec = (frames[K - 1].t - frames[0].t) / 1000 / Math.max(1, K - 1);
    // 칸 j(±1칸) 묶음 k0~k1 의 흔들림: 프레임마다 보간 주파수 · 세기(dB)
    //   steadyShare = 가운데(중앙값) 주파수 ±3Hz 안에 든 프레임 비율 — 앞뒤 울림·끝음에 덜 휘둘린다
    const steadiness = (j, k0, k1) => {
      const fs_ = [];
      let s = 0, s2 = 0;
      for (let k = k0; k <= k1; k++) {
        const r = frames[k].rel;
        let m = j;
        if (r[j - 1] > r[m]) m = j - 1;
        if (r[j + 1] > r[m]) m = j + 1;
        if (!(r[m] > BUZZER.LEARNED_RATIO)) continue;
        const a = Math.log(r[m - 1] + 1e-12), b = Math.log(r[m] + 1e-12), c = Math.log(r[m + 1] + 1e-12), den = a - 2 * b + c;
        const p = Math.abs(den) > 1e-9 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
        const lv = 20 * Math.log10(r[m]);
        fs_.push((plo0 + m + p) * binHz); s += lv; s2 += lv * lv;
      }
      if (!fs_.length) return { spreadHz: Infinity, steadyShare: 0, levelStdDb: Infinity, hz: 0, n: 0 };
      const sorted = fs_.slice().sort((x, y) => x - y), mid = sorted[Math.floor(sorted.length / 2)];
      const mean = s / fs_.length;
      return { spreadHz: sorted[sorted.length - 1] - sorted[0], steadyShare: fs_.filter(f => Math.abs(f - mid) <= 3).length / fs_.length,
        levelStdDb: Math.sqrt(Math.max(0, s2 / fs_.length - mean * mean)), hz: mid, n: fs_.length };
    };
    const cands = [];
    let sawLong = false;
    for (let j = 2; j < n - 2; j++) {
      let start = -1, last = -1, gap = 0, sum = 0;
      const close = () => {
        const len = last - start + 1;
        if (len * frameSec > BUZZER.CAL_MAX_SEC) sawLong = true;
        else if (len >= BUZZER.CAL_MIN_FRAMES) cands.push({ k0: start, k1: last, len, sum, durSec: len * frameSec, ...steadiness(j, start, last) });
        start = -1; gap = 0; sum = 0;
      };
      for (let k = 0; k < K; k++) {
        const r = frames[k].rel, v = Math.max(r[j - 1], r[j], r[j + 1]);
        if (v > BUZZER.LEARNED_RATIO) { if (start < 0) start = k; last = k; gap = 0; sum += v; }
        else if (start >= 0 && ++gap > BUZZER.GAP_FRAMES) close();
      }
      if (start >= 0) close();
    }
    const scoreOf = c => c.len * Math.pow(c.sum / c.len, BUZZER.CAL_LOUDNESS_WEIGHT) * Math.pow(c.steadyShare, BUZZER.CAL_STEADY_WEIGHT);
    const strongest = list => list.reduce((x, y) => (!x || scoreOf(y) > scoreOf(x) ? y : x), null);
    const steady = cands.filter(c => c.steadyShare >= BUZZER.CAL_MIN_STEADY_SHARE && c.durSec >= BUZZER.CAL_MIN_SEC);
    const best = strongest(steady);
    const dbg = debug ? { cands: cands.map(c => ({ hz: Math.round(c.hz), sum: Math.round(c.sum), steady: Math.round(c.steadyShare * 100), dur: Math.round(c.durSec * 100) / 100, t0: frames[c.k0].t })) } : {};
    if (!best) {
      const s = strongest(cands);
      const seen = s ? { hz: Math.round(s.hz), steadyPct: Math.round(s.steadyShare * 100), spreadHz: Math.round(s.spreadHz * 10) / 10, durSec: Math.round(s.durSec * 100) / 100 } : null;
      return { ...dbg, seen, error: s ? `가장 센 소리(${seen.hz}Hz)의 음 높이가 흔들려(고른 프레임 ${seen.steadyPct}%) 목소리처럼 보여 배우지 않았습니다. 부저가 울린 직후에 눌러 주세요.`
        : sawLong ? "최근 6초의 센 음이 3초보다 길게 이어져(음악·기계음 등) 부저로 보지 않았습니다. 부저가 울린 직후에 눌러 주세요."
        : "최근 6초 안에 부저처럼 고른 음이 없습니다. 부저가 울린 직후에 눌러 주세요." };
    }
    // 고른 묶음 프레임들의 칸별 중앙값 스펙트럼 → 봉우리들
    const run = frames.slice(best.k0, best.k1 + 1);
    const med = new Float32Array(n), col = new Float32Array(run.length);
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < run.length; k++) col[k] = run[k].rel[j];
      col.sort();
      med[j] = col[Math.floor(run.length / 2)];
    }
    const peaks = [];
    for (let j = 2; j < n - 2; j++) if (med[j] > BUZZER.LEARNED_RATIO && med[j] > med[j - 1] && med[j] >= med[j + 1]) peaks.push({ j, v: med[j] });
    if (peaks.length > BUZZER.CAL_MAX_PEAKS) return { ...dbg, error: "목소리·음악처럼 여러 음이 섞인 소리라 배우지 않았습니다. 부저가 울린 직후에 눌러 주세요." };
    peaks.sort((x, y) => y.v - x.v);
    // 중앙값 스펙트럼 칸 j 의 보간 주파수 (봉우리 칸에서 부른다)
    const hzOf = j => {
      const a = Math.log(med[j - 1] + 1e-12), b = Math.log(med[j] + 1e-12), c = Math.log(med[j + 1] + 1e-12);
      const den = a - 2 * b + c;
      const p = Math.abs(den) > 1e-9 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
      return Math.round((plo0 + j + p) * binHz * 10) / 10;
    };
    // 고른 묶음이 봉우리 '옆 칸'일 수 있다 — 소리가 세면 옆 칸도 18배를 넘고, 그 칸의 보간은 끝(±0.5칸)에 걸린 채 고르게 보인다
    // (합성 890Hz 를 873Hz 로 배우던 문제). 그래서 묶음 근처 ±3칸의 중앙값 스펙트럼 봉우리로 첫 음을 다시 잡는다.
    const anchorJ = Math.round(best.hz / binHz) - plo0;
    let mainJ = -1;
    for (const p of peaks) if (Math.abs(p.j - anchorJ) <= 3 && (mainJ < 0 || p.v > med[mainJ])) mainJ = p.j;
    const main = mainJ >= 0 ? hzOf(mainJ) : Math.round(best.hz * 10) / 10;
    let mainV = 0;
    if (mainJ >= 0) mainV = med[mainJ];
    else for (let j = Math.max(0, anchorJ - 1); j <= Math.min(n - 1, anchorJ + 1); j++) mainV = Math.max(mainV, med[j]);
    const tones = [main];
    // 둘째 음: 첫 음과 50Hz 이상 떨어지고 세기가 첫 음의 25% 이상이며, 같은 프레임들에서도 이어진 가장 센 봉우리
    //         (CAL_SECOND_PRESENCE · CAL_SECOND_STEADY — 부저와 겹친 안내 목소리 배음을 거른다)
    for (const p of peaks) {
      if (p.j === mainJ || Math.abs((plo0 + p.j) * binHz - main) < BUZZER.CAL_SECOND_MIN_GAP_HZ || p.v < mainV * BUZZER.CAL_SECOND_SHARE) continue;
      const s2 = steadiness(p.j, best.k0, best.k1);
      if (s2.steadyShare < BUZZER.CAL_SECOND_STEADY || s2.n < best.len * BUZZER.CAL_SECOND_PRESENCE) continue;
      tones.push(hzOf(p.j));
      break;
    }
    return { ...dbg, tones, at: run[0].t, frames: run.length, durSec: Math.round(best.durSec * 100) / 100, strength: Math.round(mainV),
      steadyPct: Math.round(best.steadyShare * 100), spreadHz: Math.round(best.spreadHz * 10) / 10, levelStdDb: Math.round(best.levelStdDb * 10) / 10 };
  }

  /** 화면용: 최근 spanMs 동안 가장 센 음과 (배운 음이 있으면) 배운 음들의 가장 높은 세기 */
  function meter(nowMs, spanMs = 700) {
    let top = null, toneMax = d.tones ? d.tones.map(() => 0) : null;
    for (let i = d.hist.length - 1; i >= 0 && d.hist[i].t >= nowMs - spanMs; i--) {
      const h = d.hist[i];
      if (!top || h.ratio > top.ratio) top = h;
      if (toneMax && h.toneRatios) h.toneRatios.forEach((x, k) => { if (x > toneMax[k]) toneMax[k] = x; });
    }
    return top ? { hz: top.fint, ratio: top.ratio, toneMax } : null;
  }

  return {
    push, learn, meter,
    get tones() { return d.tones; },
    /** 디버그: 가장 최근 프레임 · 지금 소리가 이어지는 중인가 · 최근 ms 동안의 프레임 */
    get last() { return d.hist[d.hist.length - 1] || null; },
    get inTone() { return Boolean(d.tone); },
    recent(ms, nowMs = Date.now()) { return d.hist.filter(h => h.t >= nowMs - ms); },
    setTones(t) { d.tones = normTones(t); d.tone = null; },
    /** 손으로 부저를 알렸을 때: 그 앞뒤로 울린 같은 부저를 다시 알리지 않게 */
    mark(atMs) { d.lastAt = Math.max(d.lastAt, atMs); },
    reset() { d.hist = []; d.tone = null; }
  };
}
function normTones(t) {
  const arr = Array.isArray(t) ? t.map(Number).filter(x => Number.isFinite(x) && x > 0) : [];
  return arr.length ? arr.slice(0, 2) : null;
}

// ---------------------------------------------------------------------------
// 본체
// ---------------------------------------------------------------------------
/**
 * @param {object} o
 *   compId, getRaces(): 대회 전체 경기(race_index 순), getStatus(): 진행 상태,
 *   applyStart(index, {at, reason}) : 경기 시작 (Promise), applyCancel(index): 경기 시작 취소 (Promise),
 *   canControl(): 관리자인가
 */
export function createAudioAssist(o) {
  const freqKey = `swimmers_buzzer_freqs_${o.compId}`;   // 배운 부저 음 {v:2, tones:[Hz…], at, durSec, steadyPct}
  const prefKey = `swimmers_audio_assist_prefs_${o.compId}`;
  const prefs = Object.assign({ autoAdvance: true, autoWhisper: true }, readJson(prefKey) || {});
  // 예전(2026-12-18 이전) 방식은 [Hz…] 배열(25Hz 반올림, 가장 센 음 하나 위주)이라 목소리에도 걸렸다 → 버리고 다시 배우게 한다
  const saved = readJson(freqKey);
  let oldTones = Array.isArray(saved) && saved.length ? saved : null;   // 마이크를 처음 켤 때 한 번 알린다
  if (oldTones) { try { localStorage.removeItem(freqKey); } catch (e) {} }
  const st = {
    on: false, stream: null, ctx: null, proc: null, analyser: null, srcRate: 48000,
    ring: new Int16Array(SR * RING_SEC), ringPos: 0, ringFilled: 0, resampleAcc: 0,
    tones: saved && saved.v === 2 && Array.isArray(saved.tones) && saved.tones.length ? saved.tones.map(Number).filter(Number.isFinite).slice(0, 2) : null,
    det: null,                                  // createBuzzerDetector (마이크를 켤 때 만든다)
    level: 0,
    rec: null, recOn: false, recError: "", pieces: [],   // 음성 인식 조각 [{t, text}]
    log: [], lastClip: null, workerSeenAt: null, genericCount: 0
  };
  if (st.tones && !st.tones.length) st.tones = null;
  // 새 버전으로 새로고침돼도 이어 가기: 켜져 있는 동안 5초마다 '켜짐'을 적어 두고, 다시 열렸을 때 마지막 기록이
  // 2분 안이면(새로고침·업데이트) 마이크를 바로 다시 켠다. 기록(로그)과 최근 받아 적은 글도 이어 붙인다.
  const runKey = `swimmers_audio_assist_run_${o.compId}`;
  const logKey = `swimmers_audio_assist_log_${o.compId}`;
  const RESUME_WINDOW_MS = 120000;
  const run0 = readJson(runKey);
  let resumePending = Boolean(run0 && run0.on && Date.now() - (run0.savedAt || 0) < RESUME_WINDOW_MS);
  if (run0 && !resumePending) { try { localStorage.removeItem(runKey); } catch (e) {} }
  { const lg = readJson(logKey); if (Array.isArray(lg)) st.log = lg.slice(0, 40).map(x => ({ t: new Date(x.t), msg: x.msg, kind: x.kind })); }
  if (resumePending && Array.isArray(run0.pieces)) st.pieces = run0.pieces.filter(p => p && p.t > Date.now() - RING_SEC * 1000);
  // 들은 기록 (새로고침·마이크 끄고 켜기와 상관없이 4시간): 마이크가 소리를 받은 때, 들은 부저, 안내 목소리 구간
  // → '들었는데 부저가 없었으면 그동안 경기 시작 없음', '못 들은 동안은 최소 몇 경기' 를 가늠한다 (race-infer.js progressFloor)
  const earsKey = `swimmers_audio_assist_ears_${o.compId}`;
  const EARS_KEEP_MS = 4 * 3600 * 1000, EARS_GAP_MS = 3000;
  const ears = (() => {
    const e = readJson(earsKey) || {}, cut = Date.now() - EARS_KEEP_MS;
    const ok = a => (Array.isArray(a) ? a : []);
    return {
      spans: ok(e.spans).filter(x => x && x.to > cut && x.to >= x.from),
      buzzers: ok(e.buzzers).filter(t => Number.isFinite(t) && t > cut),
      voice: ok(e.voice).filter(v => v && v.end > cut),
      outcomes: ok(e.outcomes).filter(x => x && x.t > cut)   // 부저마다 어떻게 판단했나 (최근 1시간 요약용)
    };
  })();
  function earHear(now) {   // onAudio 마다: 소리를 받고 있다
    const sp = ears.spans[ears.spans.length - 1];
    if (sp && now - sp.to <= EARS_GAP_MS) sp.to = now; else ears.spans.push({ from: now, to: now });
  }
  function allVoice() {     // 저장해 둔 구간 + 지금 듣는 중인 구간 (겹치면 지금 것)
    const live = voice.segments, first = live.length ? live[0].start : Infinity;
    return ears.voice.filter(v => v.end < first).concat(live);
  }
  function saveEars() {
    const cut = Date.now() - EARS_KEEP_MS;
    ears.spans = ears.spans.filter(x => x.to > cut).slice(-200);
    ears.buzzers = ears.buzzers.filter(t => t > cut).slice(-400);
    ears.voice = allVoice().filter(v => v.end > cut).slice(-400);
    ears.outcomes = ears.outcomes.filter(x => x.t > cut).slice(-500);
    try { localStorage.setItem(earsKey, JSON.stringify(ears)); } catch (e) {}
  }
  /** k: ann(부저 때 안내로 확인) · miss(못 찾음) · next-ok/next-fix(다음 안내로 맞음 확인/보정) · server-ok/server-fix(서버 whisper) */
  function noteOutcome(k) { ears.outcomes.push({ t: Date.now(), k }); renderPanel(); }
  function outcomeSummary(ms = 3600000) {
    const cut = Date.now() - ms, c = {};
    for (const x of ears.outcomes) if (x.t > cut) c[x.k] = (c[x.k] || 0) + 1;
    const n = k => c[k] || 0;
    const later = n("next-ok") + n("server-ok");
    return `최근 1시간: 안내 확인 ${n("ann")} · 다음 안내 보정 ${n("next-fix")} · 서버 보정 ${n("server-fix")} · 못 찾음 ${n("miss")}${later ? ` (뒤늦게 맞음 확인 ${later})` : ""}`;
  }
  function saveRun() {
    saveEars();
    if (!st.on) return;
    teacher.fetchShared().catch(() => {});   // 10분마다 공유본 확인 (안에서 걸러짐)
    try { checkSpeechAlive(); } catch (e) {}
    try { localStorage.setItem(runKey, JSON.stringify({ on: true, savedAt: Date.now(), pieces: st.pieces.slice(-30) })); } catch (e) {}
  }
  function saveLog() {
    try { localStorage.setItem(logKey, JSON.stringify(st.log.slice(0, 40).map(x => ({ t: x.t, msg: x.msg, kind: x.kind })))); } catch (e) {}
  }
  window.addEventListener("pagehide", () => { saveRun(); saveLog(); });
  let panel = null;
  let miniBtn = null;      // 작게 표시했을 때 대진표 헤더에 남는 마이크 아이콘
  let visible = false;
  const voice = createVoiceTracker();   // 안내 목소리 구간 (race-infer.js)
  // 부저 가르치기·녹음 모으기 (buzzer-teacher.js)
  const teacher = createBuzzerTeacher({
    compId: o.compId, sampleRate: SR,
    binHz: () => st.srcRate / (st.analyser ? st.analyser.fftSize : 4096),
    recent: (ms, now) => (st.det ? st.det.recent(ms, now) : []),
    getClip: (atMs, before, after) => clipRange(atMs, before, after),
    label: atMs => labelAt(atMs),
    log: (m, k) => addLog(m, k),
    dbg: (t, d) => dbg(t, d),
    // 이 대회 부저 지문 공유 (어느 기기든 예시 5개 이상 학습하면 올리고, 다른 기기는 받아 쓴다)
    shareGet: () => fsGet(`buzzer_model_${o.compId}`),
    sharePut: d => fsPatch(`buzzer_model_${o.compId}`, { kind: "buzzer_model", comp_id: o.compId, ...d }),
    grid: () => { const b = st.srcRate / (st.analyser ? st.analyser.fftSize : 4096), f = frameFeatures(new Float32Array(2048), b); return { binHz: b, plo: f.plo, n: f.rel.length }; },
    onChange: () => { try { renderPanel(); } catch (e) {} }
  });

  function readJson(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function savePrefs() { try { localStorage.setItem(prefKey, JSON.stringify(prefs)); } catch (e) {} }
  const tonesText = t => t.map(x => Math.round(x)).join(" + ");

  function addLog(msg, kind = "info") {
    const t = new Date();
    st.log.unshift({ t, msg, kind });
    st.log = st.log.slice(0, 40);
    saveLog();
    // 안내 음성 피드백(다음 안내 확인·보정, 서버 whisper, 음성 인식 상태)은 40줄 안에서 금방 밀려나므로
    // 설정 > 로그 확인 에도 남긴다 (화면에 띄우지는 않고 기록만 — 종류 '🗣 안내 음성'으로 모아 본다)
    if (/안내|whisper|보정|음성 인식|서버/.test(String(msg))) { try { recordToast(`🗣 ${msg}`, "마이크"); } catch (e) {} }
    dbg("log", { kind, msg });
    renderPanel();
  }

  // ---- 마이크 ----
  async function start() {
    if (st.on) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      addLog("이 브라우저는 마이크를 쓸 수 없습니다 (https 또는 localhost 의 크롬에서 여세요).", "error");
      return;
    }
    try {
      st.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
      });
    } catch (e) {
      addLog(`마이크를 켜지 못했습니다: ${e.message || e}`, "error");
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    st.ctx = new Ctx();
    st.srcRate = st.ctx.sampleRate;
    const src = st.ctx.createMediaStreamSource(st.stream);
    st.analyser = st.ctx.createAnalyser();
    st.analyser.fftSize = 4096;
    st.analyser.smoothingTimeConstant = 0;
    st.proc = st.ctx.createScriptProcessor(4096, 1, 1);
    const mute = st.ctx.createGain();
    mute.gain.value = 0;
    src.connect(st.analyser);
    src.connect(st.proc);
    st.proc.connect(mute);
    mute.connect(st.ctx.destination);
    st.det = createBuzzerDetector(st.srcRate / st.analyser.fftSize, st.tones, ev => {
      dbg("tone-end", ev);
      const detected = ev.outcome.startsWith("감지");
      specMark(detected ? "#facc15" : "#fb923c");
      // 디버그 보기 중에는 0.15초 넘게 이어지다 버려진 소리를 기록에도 보여 준다
      if (prefs.debug && !detected && ev.dur >= 0.15) addLog(`(디버그) ${ev.outcome} · ${ev.hz}Hz · ${ev.dur}초 · 최고 ${ev.maxRatio}배`, "info");
    });
    st.proc.onaudioprocess = ev => onAudio(ev.inputBuffer.getChannelData(0));
    teacher.refresh();                                 // 이 기기 표본 빈도에 맞춘 지문
    teacher.fetchShared(true).catch(() => {});         // 다른 기기에서 학습한 이 대회 부저
    st.on = true;
    try { window.__swimmersMicOn = true; } catch (e) {}   // sidebar.js: 메뉴를 옮겨도 이 화면을 뒤에 살려 둔다
    saveRun();
    clearInterval(st.runTimer);
    st.runTimer = setInterval(saveRun, 5000);
    // 새로고침 뒤 손대지 않고 켜면 크롬이 소리 처리를 멈춰 둘 수 있다 → 화면을 한 번 누르면 이어서 듣는다
    if (st.ctx.state === "suspended") {
      try { await Promise.race([st.ctx.resume(), new Promise(r => setTimeout(r, 800))]); } catch (e) {}
      if (st.ctx && st.ctx.state === "suspended") {
        addLog("마이크는 켰지만 브라우저가 소리 처리를 멈춰 두었습니다 — 화면 아무 곳이나 한 번 누르면 이어서 듣습니다.", "warn");
        const wake = () => { if (st.ctx && st.ctx.state === "suspended") st.ctx.resume().then(() => addLog("소리 처리를 다시 시작했습니다.", "ok")).catch(() => {}); };
        document.addEventListener("pointerdown", wake, { once: true, capture: true });
        document.addEventListener("keydown", wake, { once: true, capture: true });
      }
    }
    dbg("mic-start", micInfo());
    startSpeech();
    if (oldTones) {
      addLog(`예전 방식으로 배운 부저 음(${tonesText(oldTones)}Hz)은 목소리에도 걸려 지웠습니다. 첫 부저 직후 [방금 소리가 부저]로 다시 배워 주세요.`, "warn");
      oldTones = null;
    }
    addLog(teacher.active
      ? `마이크 켬 · 부저 지문: ${teacher.sourceLabel} (${teacher.describe()}) — 맞지 않으면 부저 직후 [방금 소리가 부저]로 이 기기에서 가르치세요.`
      : st.tones
        ? `마이크 켬 · 배운 부저 음 ${tonesText(st.tones)}Hz 로 감지 (${st.tones.length >= 2 ? "두 음이 함께 울릴 때만" : "그 음이 가장 센 음이고 ±6Hz 안에 고정일 때만"})`
        : "마이크 켬 · 부저 음을 아직 배우지 않았습니다. 배우기 전에는 부저 비슷한 소리를 알리기만 하고 넘기지 않습니다. 첫 부저 직후 [방금 소리가 부저]를 눌러 주세요.");
    noteFloorAtStart();
    checkWorker();
  }
  /** 마이크를 켤 때: 꺼져 있던(못 들은) 동안 최소 몇 경기가 지났을지 알린다 — 다음 부저 때 그만큼 앞에서부터 찾는다 */
  function noteFloorAtStart() {
    const exp = expectedNext(), s = o.getStatus() || {};
    if (!exp || !exp.running) return;
    const fl = progressFloor({ races: o.getRaces() || [], cur: exp.cur, running: true, curStartedAtMs: curStartedAtMs(), buzzerAtMs: Date.now(),
      history: s.history || [], listenSpans: ears.spans, heardBuzzers: ears.buzzers, paused: s.status === "paused" });
    if (fl.floor > exp.next) addLog(`지금 경기 시작 뒤 ${fl.heard ? `넘기지 않은 부저 ${fl.heard}번` : ""}${fl.heard && fl.byTime ? " · " : ""}${fl.byTime ? `못 들은 ${Math.round(fl.unheardSec / 60)}분` : ""} → 최소 ${raceLabel(fl.floor)}까지는 왔을 것으로 보고 다음 부저 때 그 앞은 거의 고르지 않습니다.`, "warn");
  }

  /** reason: "user"(끄기 단추)·"logout" 이면 다시 열 때 켜지 않는다 */
  function stop(reason = "user") {
    st.on = false;
    saveEars();
    try { window.__swimmersMicOn = false; } catch (e) {}
    clearInterval(st.runTimer);
    if (reason === "user" || reason === "logout") { try { localStorage.removeItem(runKey); } catch (e) {} }
    try { st.proc && (st.proc.onaudioprocess = null); } catch (e) {}
    try { st.stream && st.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    try { st.ctx && st.ctx.close(); } catch (e) {}
    stopSpeech();
    sp.armedAt = 0;
    setSpeechWarn(false);
    if (ears.outcomes.some(x => x.t > Date.now() - 3600000)) addLog(outcomeSummary());
    st.stream = st.ctx = st.proc = st.analyser = st.det = null;
    addLog("마이크 끔");
  }

  // 들어온 소리: 16kHz 로 줄여 보관 + 주파수 검사
  const freqBuf = { data: null };
  function onAudio(ch) {
    earHear(Date.now());
    // 1) 보관 (선형 보간으로 16kHz)
    const step = st.srcRate / SR;
    let peak = 0, x = st.resampleAcc;
    for (; x < ch.length - 1; x += step) {
      const i = Math.floor(x), f = x - i;
      const v = ch[i] * (1 - f) + ch[i + 1] * f;
      const a = Math.abs(v); if (a > peak) peak = a;
      st.ring[st.ringPos] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
      st.ringPos = (st.ringPos + 1) % st.ring.length;
      if (st.ringFilled < st.ring.length) st.ringFilled++;
    }
    st.resampleAcc = x - (ch.length - 1);   // 다음 묶음에서 이어 읽을 자리
    st.level = st.level * 0.7 + peak * 0.3;
    // 안내 목소리 구간 (소리 세기) — 부저를 놓쳤을 때 '그동안 안내가 몇 번 있었나'로 건너뛸 경기 수를 어림
    try { voice.push(ch, st.srcRate, Date.now()); checkMissedBuzzer(Date.now()); } catch (e) {}
    // 2) 주파수 검사 (createBuzzerDetector — 시험대와 같은 코드)
    if (!st.analyser || !st.det) return;
    const n = st.analyser.frequencyBinCount;
    if (!freqBuf.data || freqBuf.data.length !== n) freqBuf.data = new Float32Array(n);
    st.analyser.getFloatFrequencyData(freqBuf.data);
    const ev = st.det.push(freqBuf.data, Date.now(), ch.length / st.srcRate);
    // 부저 지문(예시 5개 이상)이 있으면 지문이 판정하고, 예전 '배운 음' 감지는 쓰지 않는다
    const evm = teacher.push(st.det.last, ch.length / st.srcRate);
    if (prefs.debug) debugFrame(freqBuf.data);
    if (teacher.active) { if (evm) onDetect({ ...evm, model: true }); }   // 지문(기본·공유·이 기기)이 판정한다
    else if (ev) onDetect(ev);
  }

  // ---- 다음 안내로 앞 경기 바로잡기 ----
  // 경기는 순서대로만 간다: 마지막 부저 35초 뒤에 "119-5"를 분명히(번호와 조 모두) 들었다면 지금 헤엄치는 경기는 119-4 다.
  // 마지막 부저에 다른 경기를 붙였으면 그 부저(같은 출발 시각)를 119-4 로 고친다. 부저 하나에 한 번만.
  // 출발 직후 사회자가 지금 경기를 다시 부를 수 있어(선수 소개 등) 부저 35초 뒤부터의 안내만 본다 (경남: 다음 안내는 부저 뒤 약 45~65초)
  const NEXT_ANN = { AFTER_BUZZER_MS: 35000, LOOKBACK_MS: 30000 };
  function checkNextAnnouncement() {
    const job = st.lastClip;
    if (!job || job.annChecked || job.applied == null) return;
    const now = Date.now();
    if (now < job.atMs + NEXT_ANN.AFTER_BUZZER_MS) return;
    const pieces = st.pieces.filter(p => p.t >= Math.max(job.atMs + NEXT_ANN.AFTER_BUZZER_MS, now - NEXT_ANN.LOOKBACK_MS) && !isJunkText(p.text));
    const ann = [...parseAnnouncements(pieces)].reverse().find(a => a.number);
    if (!ann) return;
    const races = o.getRaces() || [];
    const x = races.find(r => { const f = raceFeatures(r); return f.major === ann.number[0] && f.minor === ann.number[1]; });
    if (!x) return;
    job.annChecked = true;
    const swimming = x.race_index - 1;   // 안내된 경기 바로 앞 경기가 지금 헤엄치는 경기
    dbg("next-ann", { text: ann.text, announced: x.primary_match_no, swimming, applied: job.applied, prevCur: job.prevCur });
    st.localMiss = 0;   // 기기 안에서 안내를 알아들었다
    if (swimming === job.applied) { addLog(`다음 안내 "${ann.text}" → ${raceLabel(job.applied)} 맞음 ✓`, "ok"); return; }
    if (swimming < job.prevCur) { addLog(`다음 안내 "${ann.text}" 가 이미 지난 경기를 가리킴 — 그대로 둠`, "warn"); return; }
    if (swimming > job.prevCur + INFER.MAX_AHEAD) { addLog(`다음 안내 "${ann.text}" 가 너무 먼 경기라 그대로 둠`, "warn"); return; }
    // 시간상 가능해야 한다 (순서보다 빨리는 못 간다)
    const s = o.getStatus() || {};
    const inf = inferRace({ races, cur: job.prevCur, running: job.prevCur >= 1, curStartedAtMs: job.prevStartedAt || null, buzzerAtMs: job.atMs, history: s.history || [], pieces: [],
      listenSpans: ears.spans, heardBuzzers: ears.buzzers.filter(t => Math.abs(t - job.atMs) > 2000) });
    if (swimming > inf.reach) { addLog(`다음 안내 "${ann.text}" 대로면 ${raceLabel(swimming)} 인데, 그 부저까지 지난 시간으로는 거기까지 갈 수 없어 그대로 둠`, "warn"); return; }
    applyCorrection(job, { index: swimming, ann: { text: `다음 안내 ${ann.text}` } }, "다음 안내");
  }

  // ---- 놓친 부저 다시 찾기 ----
  // 안내 목소리가 끝나고 25초 안에 부저가 안 잡혔으면, 그 구간(안내 시작~끝+25초)을 조금 느슨한 지문으로 다시 훑는다.
  // 찾으면 그 시각(실제 부저 시각)으로 경기를 넘긴다. 부저 지문(예시 5개 이상)이 있을 때만.
  const LATE = { AFTER_ANN_MS: 25000, KEEP_MS: 120000 };
  const buzzerTimes = [];
  function noteBuzzer(atMs) {
    buzzerTimes.push(atMs);
    if (!ears.buzzers.some(t => Math.abs(t - atMs) < 2000)) ears.buzzers.push(atMs);
    while (buzzerTimes.length && buzzerTimes[0] < atMs - LATE.KEEP_MS) buzzerTimes.shift();
  }
  const checkedAnn = new Set();
  let lateCheckAt = 0;
  function checkMissedBuzzer(now) {
    if (now - lateCheckAt < 1000) return;
    lateCheckAt = now;
    for (const v of voice.segments) {
      if (checkedAnn.has(v.start) || now < v.end + LATE.AFTER_ANN_MS) continue;
      checkedAnn.add(v.start);
      if (now - v.end > LATE.AFTER_ANN_MS + 10000) continue;   // 마이크 켜기 전·오래된 구간
      const from = v.start, to = v.end + LATE.AFTER_ANN_MS;
      if (buzzerTimes.some(t => t >= from && t <= to + 2000)) continue;   // 이미 부저가 있었다
      if (!teacher.active) { dbg("late-skip", { from, to, why: "지문 없음" }); continue; }
      const ev = teacher.rescan(from, to);
      const cs = curStartedAtMs();
      if (ev && cs && cs >= ev.at - 2000) { dbg("late-skip", { at: ev.at, why: "그 뒤 이미 경기 시작(손으로)" }); continue; }
      if (!ev) { addLog(`안내 목소리(${new Date(v.start).toLocaleTimeString("ko-KR")}) 뒤 25초 안에 부저를 못 찾았습니다 — 다시 훑어도 없음.`, "warn"); continue; }
      addLog(`놓친 부저를 늦게 찾음: ${new Date(ev.at).toLocaleTimeString("ko-KR")} · ${Math.round(ev.hz)}Hz · ${ev.dur.toFixed(2)}초 (조금 느슨한 기준으로 다시 훑음)`, "warn");
      flashBuzzer();
      teacher.archiveAuto(ev.at);
      onBuzzer(ev.at, `늦게 찾은 부저 · 지문 ${teacher.describe()} · ${ev.dur.toFixed(2)}초`);
    }
    if (checkedAnn.size > 200) checkedAnn.clear();
  }

  /** 감지기가 소리 하나를 알렸을 때. 배운 음이 없으면(generic) 알리기만 하고 넘기지 않는다. */
  function onDetect(ev) {
    const desc = `${Math.round(ev.hz)}Hz · ${Math.round(ev.ratio)}배 · ${ev.dur.toFixed(2)}초`;
    if (ev.kind !== "learned") {
      // 대회장에선 분당 두어 번 들릴 수 있어 한 줄로 모아 센다
      const top = st.log[0];
      st.genericCount = top && top.generic ? st.genericCount + 1 : 1;
      const msg = `부저 비슷한 소리${st.genericCount > 1 ? ` ${st.genericCount}번` : ""} (마지막 ${desc}) — 부저 음을 배우기 전이라 넘기지 않습니다. 진짜 부저였다면 바로 [방금 소리가 부저]를 누르세요.`;
      if (top && top.generic) { top.msg = msg; top.t = new Date(); renderPanel(); }
      else { addLog(msg, "warn"); st.log[0].generic = true; }
      return;
    }
    flashBuzzer();
    teacher.archiveAuto(ev.at);
    onBuzzer(ev.at, ev.model ? `부저 지문(${teacher.sourceLabel}) ${teacher.describe()} · ${ev.dur.toFixed(2)}초`
      : `배운 음 ${tonesText(st.tones || [ev.hz])}Hz · 가장 셀 때 ${Math.round(ev.ratio)}배 · ${ev.dur.toFixed(2)}초`);
  }

  /** [방금 소리가 부저]: 최근 6초에서 부저 음을 배운다 (createBuzzerDetector.learn) */
  function calibrate() {
    if (!st.on || !st.det) { addLog("마이크를 켠 뒤, 부저가 울린 직후에 눌러 주세요.", "error"); return; }
    const pressedAt = Date.now();
    noteBuzzer(pressedAt);
    teacher.teach(pressedAt, "learn");   // 이 녹음엔 부저가 반드시 있다 → 예시로 쌓고 지문을 다시 만든다 · 녹음 저장
    const r = st.det.learn(pressedAt);
    if (r.error) {
      addLog(`부저 음을 배우지 못했습니다: ${r.error}`, "error");
      // 사람이 '방금 소리가 부저'라고 알렸으니 음을 못 배워도 다음 경기로 넘긴다 (출발 시각은 누른 시각)
      advanceAfterCalibrate(pressedAt, "방금 소리가 부저(음은 못 배움 · 누른 시각)");
      return;
    }
    st.tones = r.tones;
    st.det.setTones(r.tones);
    st.det.mark(Date.now());   // 배운 그 부저의 끝자락을 새 음으로 다시 '부저 감지'하지 않게
    try { localStorage.setItem(freqKey, JSON.stringify({ v: 2, tones: r.tones, at: new Date().toISOString(), durSec: r.durSec, steadyPct: r.steadyPct })); } catch (e) {}
    const how = r.tones.length >= 2 ? "이제 두 음이 함께 울릴 때만 부저로 봅니다."
      : "한 음만 배웠습니다 — 그 음이 가장 센 음이고 ±6Hz 안에 고정일 때만 부저로 봅니다. 다음 부저 때 '부저 감지'가 뜨는지 확인하세요.";
    addLog(`부저 음을 배웠습니다: ${tonesText(r.tones)}Hz (${r.durSec}초 · 고른 프레임 ${r.steadyPct}%). ${how} 목소리를 잘못 배웠다면 [지우기].`, "ok");
    advanceAfterCalibrate(Number.isFinite(r.at) ? r.at : pressedAt, `방금 소리가 부저(배움 ${tonesText(r.tones)}Hz)`);
  }

  /** [방금 소리가 부저] 뒤 다음 경기로 넘기기. 같은 부저를 이미 감지해 넘겼으면(10초 안) 두 번 넘기지 않는다. */
  function advanceAfterCalibrate(atMs, why) {
    if (st.lastClip && Math.abs(st.lastClip.atMs - atMs) < 10000) {
      addLog("방금 부저는 이미 감지해 처리했으므로 다시 넘기지 않습니다.");
      return;
    }
    if (st.det) st.det.mark(atMs);
    teacher.mark(atMs);
    onBuzzer(atMs, why);
  }
  function forgetCalibration() {
    if (teacher.count) addLog(`부저 예시 ${teacher.count}개(지문 ${teacher.describe()})도 지웠습니다.`);
    teacher.forget();
    st.tones = null;
    if (st.det) st.det.setTones(null);
    try { localStorage.removeItem(freqKey); } catch (e) {}
    addLog(teacher.active ? `이 기기에서 배운 부저를 지웠습니다 → 이제 ${teacher.sourceLabel} 지문(${teacher.describe()})으로 감지합니다.`
      : "배운 부저 음을 지웠습니다. 다시 배우기 전에는 부저 비슷한 소리를 알리기만 하고 넘기지 않습니다.");
  }

  /** 패널 '지금 소리' 줄: 최근 0.7초에서 가장 센 음과 배운 음별 세기 (디버깅용) */
  function meterText() {
    if (!st.on || !st.det) return "지금 소리: 마이크 꺼짐";
    const m = st.det.meter(Date.now());
    if (!m) return "지금 소리: -";
    const top = `가장 센 음 ${Math.round(m.hz)}Hz ${Math.round(m.ratio)}배`;
    if (st.tones && m.toneMax) {
      const each = st.tones.map((t, i) => `${Math.round(t)}Hz ${Math.round(m.toneMax[i])}배`).join(" · ");
      return `지금 소리: ${top} │ 배운 음 ${each} (부저 기준: ${st.tones.length >= 2 ? "두 음 모두" : "가장 센 음 ±6Hz ·"} ${BUZZER.LEARNED_RATIO}배 넘게 ${BUZZER.MIN_SEC}초 이상)`;
    }
    return `지금 소리: ${top} (부저 비슷한 소리 기준: ${BUZZER.GENERIC_RATIO}배 넘게 ${BUZZER.MIN_SEC}~${BUZZER.MAX_SEC}초)`;
  }

  // ---- 디버그 보기: 파형 · 최근 10초 소리 그림 · [부저 울림 표시] · 로그 보내기 ----
  // 로그는 콘솔([AA-DEBUG])에 찍고, node server.js 로 연 화면이면 /__debug/audio 로 보내
  // recordings/audio-debug/날짜.jsonl 파일에도 남긴다 (Claude 가 이 파일을 실시간으로 읽는다).
  const DEBUG_SINK = "/__debug/audio";
  const SPEC = { H: 140, STRIP: 16, COL: 3, LO: 200, HI: 4000, RANGE_DB: 40 };
  const dbgQ = [];
  let sinkState = "unknown";   // ok · off(서버 없음 → 콘솔에만)
  let flushing = false;
  let secAcc = null;
  const round1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

  function dbg(type, data = {}) {
    if (!prefs.debug) return;
    const e = { t: new Date().toISOString(), comp: o.compId, type, ...data };
    try { console.log("[AA-DEBUG]", type, JSON.stringify(data)); } catch (err) {}
    if (sinkState !== "off") dbgQ.push(e);
  }
  async function flushDbg() {
    if (!dbgQ.length || sinkState === "off" || flushing) return;
    const batch = dbgQ.splice(0, 500);
    flushing = true;
    try {
      const r = await fetch(DEBUG_SINK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(batch) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      sinkState = "ok";
    } catch (e) {
      sinkState = "off";
      dbgQ.length = 0;
      addLog(`디버그 로그를 서버 파일로 보내지 못해(${e.message || e}) 브라우저 콘솔에만 남깁니다. 파일로 남기려면 node server.js 로 연 화면에서 쓰세요.`, "warn");
    } finally {
      flushing = false;
    }
    updateDebugInfo();
  }

  // 마이크 입력 정보 (자동 음량 조절·잡음 제거가 켜져 있으면 부저가 깎일 수 있다)
  function micInfo() {
    const tr = st.stream && st.stream.getAudioTracks ? st.stream.getAudioTracks()[0] : null;
    let settings = null;
    try { settings = tr && tr.getSettings ? tr.getSettings() : null; } catch (e) {}
    return { label: tr ? tr.label : "", settings, sampleRate: st.srcRate, fftSize: st.analyser ? st.analyser.fftSize : null,
      binHz: st.analyser ? round1(st.srcRate / st.analyser.fftSize) : null, tones: st.tones };
  }

  // 오디오 묶음마다(약 0.085초): 1초 요약 쌓기 + 소리 그림 한 줄
  function debugFrame(db) {
    const h = st.det && st.det.last;
    if (!h) return;
    const now = h.t;
    if (!secAcc) secAcc = { t0: now, n: 0, onN: 0, maxR: 0, hzAtMaxR: 0, maxRatio: 0, hzAtMaxRatio: 0, medSum: 0, level: 0, toneMax: null };
    const a = secAcc;
    a.n++; if (h.on) a.onN++;
    if (h.r > a.maxR) { a.maxR = h.r; a.hzAtMaxR = h.fint; }
    if (h.ratio > a.maxRatio) { a.maxRatio = h.ratio; a.hzAtMaxRatio = h.fint; }
    if (Number.isFinite(h.medDb)) a.medSum += h.medDb;
    a.level = Math.max(a.level, st.level);
    if (h.toneRatios) a.toneMax = h.toneRatios.map((x, k) => Math.max(x, a.toneMax ? a.toneMax[k] : 0));
    if (now - a.t0 >= 1000) {
      dbg("sec", { frames: a.n, onFrames: a.onN, maxR: round1(a.maxR), hzAtMaxR: Math.round(a.hzAtMaxR), threshold: st.tones ? BUZZER.LEARNED_RATIO : BUZZER.GENERIC_RATIO,
        maxRatio: round1(a.maxRatio), hzAtMaxRatio: Math.round(a.hzAtMaxRatio), medDb: round1(a.medSum / a.n), level: round1(a.level),
        toneMax: a.toneMax ? a.toneMax.map(round1) : null, tones: st.tones });
      secAcc = null;
    }
    if (panelShowsDebug()) specColumn(db, h);
  }

  function panelShowsDebug() {
    return panel && prefs.debug && !panel.classList.contains("is-collapsed") && !panel.classList.contains("is-minimized") && panel.style.display !== "none";
  }
  const heat = v => `hsl(${Math.round(240 - 240 * v)},90%,${Math.round(14 + 46 * v)}%)`;
  const specY = hz => Math.round((SPEC.HI - hz) / (SPEC.HI - SPEC.LO) * SPEC.H);

  function specColumn(db, h) {
    const cv = panel.querySelector(".aa-spec");
    if (!cv || !st.analyser) return;
    const g = cv.getContext("2d");
    const W = cv.width, C = SPEC.COL;
    g.drawImage(cv, -C, 0);
    const x = W - C;
    g.fillStyle = "#0b1220";
    g.fillRect(x, 0, C, cv.height);
    const binHz = st.srcRate / st.analyser.fftSize;
    const med = h.medDb;
    for (let y = 0; y < SPEC.H; y++) {
      const fHi = SPEC.HI - (SPEC.HI - SPEC.LO) * (y / SPEC.H), fLo = SPEC.HI - (SPEC.HI - SPEC.LO) * ((y + 1) / SPEC.H);
      let m = -Infinity;
      for (let i = Math.floor(fLo / binHz); i <= Math.ceil(fHi / binHz) && i < db.length; i++) if (db[i] > m) m = db[i];
      const v = Math.max(0, Math.min(1, (m - med) / SPEC.RANGE_DB));
      if (v > 0.03) { g.fillStyle = heat(v); g.fillRect(x, y, C, 1); }
    }
    g.fillStyle = "rgba(148,163,184,.35)";
    [1000, 2000, 3000].forEach(hz => g.fillRect(x, specY(hz), C, 1));
    g.fillStyle = "rgba(250,204,21,.35)";   // 부저를 찾는 범위(400~2500Hz) 경계
    [400, 2500].forEach(hz => g.fillRect(x, specY(hz), C, 1));
    (st.tones || []).forEach(tz => { g.fillStyle = "#22d3ee"; g.fillRect(x, specY(tz), C, 1); });
    // 아래 띠: 판정값(dB) 막대 · 빨간 선 = 기준 · 위 노란 줄 = 소리가 기준을 넘어 이어지는 중
    const y0 = SPEC.H, sh = SPEC.STRIP;
    const thr = st.tones ? BUZZER.LEARNED_RATIO : BUZZER.GENERIC_RATIO;
    const rDb = h.r > 0 ? 20 * Math.log10(h.r) : 0, thrDb = 20 * Math.log10(thr);
    const bh = Math.max(0, Math.min(sh, rDb / SPEC.RANGE_DB * sh));
    g.fillStyle = h.on ? "#22c55e" : "#64748b";
    g.fillRect(x, y0 + sh - bh, C, bh);
    g.fillStyle = "#f87171";
    g.fillRect(x, y0 + sh - Math.round(thrDb / SPEC.RANGE_DB * sh), C, 1);
    if (st.det && st.det.inTone) { g.fillStyle = "#facc15"; g.fillRect(x, y0, C, 2); }
  }
  function specMark(color) {
    const cv = panel && panel.querySelector(".aa-spec");
    if (!cv || !panelShowsDebug()) return;
    const g = cv.getContext("2d");
    g.fillStyle = color;
    g.fillRect(cv.width - 2, 0, 2, cv.height);
  }

  // 파형: 화면을 그릴 때마다 지금 0.085초 소리
  const waveBuf = { data: null };
  function drawWave() {
    requestAnimationFrame(drawWave);
    if (!panelShowsDebug()) return;
    const cv = panel.querySelector(".aa-wave");
    if (!cv) return;
    const g = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    g.fillStyle = "#0b1220";
    g.fillRect(0, 0, W, H);
    g.fillStyle = "rgba(148,163,184,.35)";
    g.fillRect(0, H / 2, W, 1);
    if (!st.analyser) {
      g.fillStyle = "#94a3b8"; g.font = "12px sans-serif"; g.fillText("마이크 꺼짐", 8, H / 2 - 6);
      return;
    }
    const n = st.analyser.fftSize;
    if (!waveBuf.data || waveBuf.data.length !== n) waveBuf.data = new Float32Array(n);
    st.analyser.getFloatTimeDomainData(waveBuf.data);
    let peak = 0;
    g.strokeStyle = "#4ade80"; g.lineWidth = 1; g.beginPath();
    for (let x = 0; x < W; x++) {
      const i0 = Math.floor(x * n / W), i1 = Math.floor((x + 1) * n / W);
      let lo = 1, hi = -1;
      for (let i = i0; i < i1; i++) { const v = waveBuf.data[i]; if (v < lo) lo = v; if (v > hi) hi = v; const av = Math.abs(v); if (av > peak) peak = av; }
      g.moveTo(x + 0.5, H / 2 - hi * H / 2); g.lineTo(x + 0.5, H / 2 - lo * H / 2 + 1);
    }
    g.stroke();
    g.fillStyle = peak > 0.98 ? "#f87171" : "#e2e8f0";
    g.font = "11px ui-monospace,Consolas,monospace";
    g.fillText(`최대 ${Math.round(peak * 100)}%${peak > 0.98 ? " · 소리가 잘림(너무 큼)" : ""}`, 6, 13);
  }

  function updateDebugInfo() {
    if (!panel) return;
    const sinkEl = panel.querySelector(".aa-dbg-sink");
    if (sinkEl) sinkEl.textContent = sinkState === "ok" ? "로그: 서버 파일에 저장 중" : sinkState === "off" ? "로그: 브라우저 콘솔에만" : "로그: 연결 확인 중";
    const nowEl = panel.querySelector(".aa-dbg-now");
    if (!nowEl) return;
    const h = st.det && st.det.last;
    if (!st.on || !h) { nowEl.textContent = "마이크를 켜면 지금 소리 수치가 보입니다."; return; }
    const thr = st.tones ? BUZZER.LEARNED_RATIO : BUZZER.GENERIC_RATIO;
    const m = st.det.meter(Date.now(), 1000);
    nowEl.textContent = `판정값 ${Math.round(h.r)}배 / 기준 ${thr}배 (${h.on ? "넘음" : "못 넘음"})${st.det.inTone ? " · 소리 이어지는 중" : ""} │ 최근 1초 가장 센 음 ${m ? Math.round(m.hz) : "-"}Hz ${m ? Math.round(m.ratio) : "-"}배 │ 배경 ${Math.round(h.medDb)}dB`;
  }

  /** [🔔 부저 울림 표시]: 넘기지 않고, 최근 4초에 감지기가 본 것을 기록·진단한다 */
  function markBuzzer() {
    const now = Date.now();
    if (!st.on || !st.det) { addLog("마이크를 켠 뒤, 부저가 울릴 때 눌러 주세요.", "error"); return; }
    specMark("#ef4444");
    noteBuzzer(now);
    teacher.teach(now, "mark");   // 이 녹음엔 부저가 반드시 있다 → 예시로 쌓고 지문을 다시 만든다 · 녹음 저장
    const fr = st.det.recent(4000, now);
    if (!fr.length) { addLog("부저 표시 — 최근 4초에 들은 소리가 없습니다 (마이크 입력 확인).", "error"); return; }
    const thr = st.tones ? BUZZER.LEARNED_RATIO : BUZZER.GENERIC_RATIO;
    const best = fr.reduce((x, y) => (y.r > x.r ? y : x));
    const top = fr.reduce((x, y) => (y.ratio > x.ratio ? y : x));
    const frameSec = fr.length > 1 ? (fr[fr.length - 1].t - fr[0].t) / 1000 / (fr.length - 1) : 0.085;
    // 기준을 넘은 프레임이 가장 길게 이어진 길이 (2프레임까지 끊김 허용 = 감지기와 같음)
    let run = 0, bestRun = 0, gap = 0;
    for (const h of fr) {
      if (h.on) { run += 1 + gap; gap = 0; bestRun = Math.max(bestRun, run); }
      else if (run && ++gap > BUZZER.GAP_FRAMES) { run = 0; gap = 0; }
    }
    const runSec = Math.round(bestRun * frameSec * 100) / 100;
    // 판정값이 가장 컸던 프레임의 봉우리 5개 (400~2500Hz) — 부저 음 높이 확인용
    const binHz = st.srcRate / st.analyser.fftSize;
    const peaks = [];
    const rel = top.rel;
    for (let j = 1; j < rel.length - 1; j++) if (rel[j] > rel[j - 1] && rel[j] >= rel[j + 1]) peaks.push({ hz: Math.round((top.plo + j) * binHz), x: round1(rel[j]) });
    peaks.sort((p, q) => q.x - p.x);
    let why;
    if (best.r < thr) why = `판정값이 기준보다 약해서(최고 ${Math.round(best.r)}배 < ${thr}배) 못 잡았습니다`;
    else if (runSec < BUZZER.MIN_SEC) why = `기준은 넘었지만 ${runSec}초만 이어져(최소 ${BUZZER.MIN_SEC}초) 버렸습니다`;
    else if (runSec > BUZZER.MAX_SEC) why = `기준을 넘은 소리가 ${runSec}초로 너무 길게(최대 ${BUZZER.MAX_SEC}초) 이어져 버렸습니다`;
    else why = `기준을 넘어 ${runSec}초 이어졌습니다 — 감지 기록(감지/버림)을 확인하세요`;
    const tonesTxt = st.tones ? ` · 배운 음 ${tonesText(st.tones)}Hz 세기 ${best.toneRatios ? best.toneRatios.map(x => Math.round(x)).join("/") : "-"}배` : " · 배운 음 없음";
    addLog(`🔔 부저 표시 — ${why}. 가장 센 음 ${Math.round(top.fint)}Hz ${Math.round(top.ratio)}배${tonesTxt} · 봉우리 ${peaks.slice(0, 3).map(p => `${p.hz}Hz ${Math.round(p.x)}배`).join(", ")}`, "warn");
    dbg("mark", { why, threshold: thr, bestR: round1(best.r), hzAtBestR: Math.round(best.fint), topRatio: round1(top.ratio), topHz: Math.round(top.fint), runSec, frameSec: round1(frameSec * 1000),
      peaks: peaks.slice(0, 8), tones: st.tones, mic: micInfo(),
      frames: fr.map(h => ({ dt: h.t - now, hz: Math.round(h.fint), ratio: round1(h.ratio), r: round1(h.r), on: h.on, tr: h.toneRatios ? h.toneRatios.map(round1) : null, med: round1(h.medDb) })) });
  }

  // ---- 크롬 음성 인식 ----
  // 크롬 음성 인식(SpeechRecognition): 예전에는 오류를 패널에만 적고 0.3초마다 같은 객체로 다시 켜며 시작 실패를 삼켜서,
  // 권한·연결 문제로 계속 실패해도 기록에 아무것도 남지 않았다 (12-20 오후: 받은 문장 0개, '오류' 줄 0개).
  // 이제: 매번 새 객체 · 빨리 끝나면 점점 늦게 다시 켬(최대 30초) · 오류는 종류별로 기록 · 3분 넘게 문장이 없으면 경고하고 다시 켬.
  const SPEECH = { STALE_MS: 180000, REWARN_MS: 600000, FAST_END_MS: 1500, BACKOFF_MAX_MS: 30000, ERR_LOG_MS: 600000 };
  const SPEECH_HINT = {
    "not-allowed": "브라우저가 음성 인식을 막았습니다 (사이트 마이크 권한, 또는 화면을 누르지 않은 채 자동으로 켬) — 이 화면을 한 번 누르면 다시 시도합니다",
    "service-not-allowed": "브라우저가 음성 인식 서비스를 막았습니다 — 이 화면을 한 번 누르면 다시 시도합니다",
    "network": "구글 음성 인식 서버에 연결하지 못했습니다 (인터넷 확인)",
    "audio-capture": "음성 인식이 마이크 소리를 받지 못했습니다 (다른 앱이 마이크를 쓰는지 확인)",
    "aborted": "다른 탭·화면의 음성 인식이 이 인식을 멈췄습니다 (크롬은 한 번에 하나만 듣습니다 — 다른 탭의 마이크 자동 진행을 끄세요)",
    "language-not-supported": "이 브라우저는 한국어 음성 인식을 하지 못합니다"
  };
  const sp = { armedAt: 0, startedAt: 0, lastResultAt: 0, results: 0, errs: {}, lastErr: "", errLoggedAt: {}, fastEnds: 0, restarts: 0, stale: false, warnedAt: 0, blocked: false, timer: null };
  function frameHidden() {
    try { const f = window.frameElement; if (!f) return false; return f.offsetParent === null || getComputedStyle(f).display === "none" || getComputedStyle(f).visibility === "hidden"; } catch (e) { return false; }
  }
  function speechDiag() {
    const e = Object.entries(sp.errs).map(([k, n]) => `${k} ${n}번`).join(", ");
    return `오류 ${e || "없음"} · 다시 켬 ${sp.restarts}번 · 화면 ${document.visibilityState}${frameHidden() ? " · 숨은 대진표 칸" : ""}`;
  }
  function startSpeech(why = "마이크 켬") {
    const SR_ = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR_) { st.recError = "이 브라우저는 음성 인식이 없습니다 (크롬 권장) — whisper 로만 확인"; renderPanel(); return; }
    clearTimeout(sp.timer);
    if (why === "마이크 켬") { sp.armedAt = Date.now(); sp.stale = false; sp.blocked = false; sp.fastEnds = 0; }
    const old = st.rec; st.rec = null;
    try { old && old.abort(); } catch (e) {}
    const rec = new SR_();
    rec.lang = "ko-KR";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onstart = () => { if (st.rec === rec) { st.recOn = true; renderPanel(); } };
    rec.onresult = ev => {
      if (st.rec !== rec) return;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (!ev.results[i].isFinal) continue;
        const text = ev.results[i][0].transcript;
        st.pieces.push({ t: Date.now(), text });
        sp.results++;
        try { checkNextAnnouncement(); } catch (e) {}
      }
      const cut = Date.now() - RING_SEC * 1000;
      while (st.pieces.length && st.pieces[0].t < cut) st.pieces.shift();
      sp.lastResultAt = Date.now(); sp.fastEnds = 0; sp.blocked = false;
      if (sp.stale) { sp.stale = false; setSpeechWarn(false); addLog("음성 인식이 다시 문장을 받습니다.", "ok"); }
      st.recError = "";
      renderPanel();
    };
    rec.onerror = ev => {
      if (st.rec !== rec) return;
      const k = ev.error || "unknown";
      sp.errs[k] = (sp.errs[k] || 0) + 1; sp.lastErr = k;
      if (k === "no-speech") return;   // 조용했을 뿐
      if (k === "not-allowed" || k === "service-not-allowed") sp.blocked = true;
      st.recError = `음성 인식 오류: ${k}`;
      const now = Date.now();
      if (now - (sp.errLoggedAt[k] || 0) > SPEECH.ERR_LOG_MS) {   // 같은 오류는 10분에 한 번만 기록
        sp.errLoggedAt[k] = now;
        addLog(`음성 인식 오류 '${k}': ${SPEECH_HINT[k] || "알 수 없는 오류"} (${speechDiag()})`, "error");
      }
      renderPanel();
    };
    rec.onend = () => {
      if (st.rec !== rec) return;
      st.recOn = false;
      if (!st.on) return;
      if (sp.blocked) {
        // 막혔으면 사람이 화면을 누를 때(사용자 동작) 다시 켠다 — 그 전에는 3분 감시가 1번 더 시도
        const wake = () => { if (st.on && st.rec === rec) startSpeech("화면 누름"); };
        document.addEventListener("pointerdown", wake, { once: true, capture: true });
        document.addEventListener("keydown", wake, { once: true, capture: true });
        renderPanel();
        return;
      }
      const lived = Date.now() - sp.startedAt;
      sp.fastEnds = lived < SPEECH.FAST_END_MS ? sp.fastEnds + 1 : 0;
      const delay = Math.min(SPEECH.BACKOFF_MAX_MS, 300 * Math.pow(2, sp.fastEnds));
      sp.timer = setTimeout(() => { if (st.on && st.rec === rec) startSpeech("끝나서 다시"); }, delay);
      renderPanel();
    };
    st.rec = rec;
    sp.startedAt = Date.now();
    if (why !== "마이크 켬") sp.restarts++;
    try { rec.start(); }
    catch (e) {
      st.recOn = false;
      st.recError = `음성 인식 시작 실패: ${e.message || e}`;
      if (Date.now() - (sp.errLoggedAt.start || 0) > SPEECH.ERR_LOG_MS) { sp.errLoggedAt.start = Date.now(); addLog(`${st.recError} (${speechDiag()})`, "error"); }
      sp.fastEnds++;
      sp.timer = setTimeout(() => { if (st.on && st.rec === rec) startSpeech("시작 실패 뒤 다시"); }, Math.min(SPEECH.BACKOFF_MAX_MS, 1000 * Math.pow(2, sp.fastEnds)));
    }
    renderPanel();
  }
  function stopSpeech() {
    clearTimeout(sp.timer);
    const rec = st.rec; st.rec = null; st.recOn = false;
    try { rec && rec.abort(); } catch (e) {}
  }
  /** 마이크가 켜져 있는데 음성 인식 문장이 3분 넘게 0이면: 경고(패널·헤더 아이콘·기록) + 다시 켜기 */
  function checkSpeechAlive(now = Date.now()) {
    if (!st.on || !sp.armedAt || !(window.SpeechRecognition || window.webkitSpeechRecognition)) return;
    const ref = Math.max(sp.lastResultAt, sp.armedAt);
    if (now - ref < SPEECH.STALE_MS) return;
    if (!sp.stale || now - sp.warnedAt > SPEECH.REWARN_MS) {
      const first = !sp.stale;
      sp.stale = true; sp.warnedAt = now;
      setSpeechWarn(true);
      addLog(`${first ? "" : "여전히 "}음성 인식이 ${Math.round((now - ref) / 60000)}분 넘게 문장을 하나도 받지 못했습니다 (${speechDiag()}) — 다시 켭니다. 이대로면 안내를 못 알아들어 순서대로만 넘깁니다${prefs.autoWhisper ? "" : " · 서버 확인도 꺼져 있습니다"}.`, "error");
    }
    sp.armedAt = now;          // 다음 검사는 3분 뒤
    sp.blocked = false;
    startSpeech("3분 무응답");
  }
  function setSpeechWarn(on) {
    try { panel && panel.classList.toggle("is-speech-warn", on); } catch (e) {}
    try { miniBtn && miniBtn.classList.toggle("is-speech-warn", on); } catch (e) {}
    try { updateMiniBtn(); } catch (e) {}
  }

  // ---- 부저 → 결정 ----
  function expectedNext() {
    const s = o.getStatus() || {};
    const cur = Number(s.current_race_index) || 0;
    if (s.status === "finished") return null;
    return { cur, running: s.status === "running" || s.status === "paused", next: cur >= 1 && (s.status === "running" || s.status === "paused") ? cur + 1 : Math.max(1, cur) };
  }
  function candidatesAround(cur, next) {
    const races = o.getRaces() || [];
    const lo = Math.max(1, cur || next), hi = Math.min(races.length, next + 3);
    return races.filter(r => r.race_index >= lo && r.race_index <= hi);
  }
  function raceLabel(idx) {
    const r = (o.getRaces() || []).find(x => x.race_index === idx);
    return r ? `${r.primary_match_no}번 (${String(r.title || "").replace(/\s*결승$/, "")})` : `${idx}번째`;
  }

  /** 보관 중인 소리에서 [at-before초, at+after초] (녹음 모으기용) */
  function clipRange(atMs, beforeSec, afterSec) {
    const endAgoSamples = Math.max(0, Math.round((Date.now() - (atMs + afterSec * 1000)) / 1000 * SR));
    const len = Math.min(st.ringFilled - endAgoSamples, Math.round((beforeSec + afterSec) * SR));
    if (len <= SR) return null;
    const out = new Int16Array(len);
    const endPos = (st.ringPos - endAgoSamples + st.ring.length) % st.ring.length;
    for (let i = 0; i < len; i++) out[i] = st.ring[(endPos - len + i + st.ring.length * 2) % st.ring.length];
    return out;
  }
  /** 녹음에 붙일 정답 라벨: 저장하는 때(누른 뒤 4초)의 진행 상태 = 그 부저로 시작된 경기 */
  function labelAt(atMs) {
    const races = o.getRaces() || [], s = o.getStatus() || {};
    const pick = r => r ? { race_index: r.race_index, match_no: r.primary_match_no, title: r.title || "", heat: Number(String(r.primary_match_no || "").split("-")[1]) || null } : null;
    const cur = Number(s.current_race_index) || 0;
    return {
      race: pick(races.find(r => r.race_index === cur)), status: s.status || null, current_race_index: cur,
      started_at: s.started_at || s.race_started_at || null,
      next: pick(races.find(r => r.race_index === cur + 1)),
      auto_advance: Boolean(prefs.autoAdvance), page: location.pathname,
      // 그때 받아 적은 글(부저 전 45초~뒤 5초)과 안내 목소리 구간 — 안내를 찾았는지 나중에 평가하려고 (t: 녹음 시작부터 초)
      pieces: st.pieces.filter(p => p.t >= atMs - CLIP_BEFORE_SEC * 1000 && p.t <= atMs + 5000)
        .map(p => ({ at: round1((p.t - (atMs - CLIP_BEFORE_SEC * 1000)) / 1000), text: p.text })),
      voice: voice.segments.filter(v => v.end >= atMs - CLIP_BEFORE_SEC * 1000 && v.start <= atMs + 5000)
        .map(v => ({ start: round1((v.start - (atMs - CLIP_BEFORE_SEC * 1000)) / 1000), end: round1((v.end - (atMs - CLIP_BEFORE_SEC * 1000)) / 1000) }))
    };
  }

  /** 지금 경기가 시작된 시각(ms) — 진행 상태의 current_race_started_at */
  function curStartedAtMs() {
    const s = o.getStatus() || {};
    const t = Date.parse(s.current_race_started_at || "");
    return Number.isFinite(t) ? t : null;
  }
  /** race-infer.js inferRace 호출 (지금 경기 cur 에서 부저 atMs 가 울렸을 때) */
  function inferAt(atMs, pieces, cur, running, startedAtMs, acoustic = null) {
    const s = o.getStatus() || {};
    const r = inferRace({ races: o.getRaces() || [], cur, running, curStartedAtMs: startedAtMs, buzzerAtMs: atMs, history: s.history || [], pieces, voiceSegments: allVoice(), acoustic,
      listenSpans: ears.spans, heardBuzzers: ears.buzzers, paused: s.status === "paused" });
    dbg("infer", { cur, reach: r.reach, floor: r.floor, floorWhy: r.floorWhy, annCount: r.annCount, elapsed: r.elapsed && Math.round(r.elapsed), pick: r.index, confident: r.confident, why: r.why,
      top: r.scores.slice(0, 4).map(x => ({ no: x.match_no, total: Math.round(x.total * 100) / 100, text: x.text, num: x.num, prior: x.prior, time: x.time })) });
    return r;
  }

  function clipAround(atMs) {
    // 지금 보관 중인 소리에서 [at-45초, at+1.5초]
    const endAgoSamples = Math.max(0, Math.round((Date.now() - (atMs + CLIP_AFTER_SEC * 1000)) / 1000 * SR));
    const len = Math.min(st.ringFilled - endAgoSamples, Math.round((CLIP_BEFORE_SEC + CLIP_AFTER_SEC) * SR));
    if (len <= SR) return null;
    const out = new Int16Array(len);
    const endPos = (st.ringPos - endAgoSamples + st.ring.length) % st.ring.length;
    for (let i = 0; i < len; i++) out[i] = st.ring[(endPos - len + i + st.ring.length * 2) % st.ring.length];
    return out;
  }

  /** 부저를 감지했을 때 패널과 헤더 마이크 아이콘을 3번 반짝인다 */
  function flashBuzzer() {
    for (const el of [panel, miniBtn]) {
      if (!el) continue;
      el.classList.remove("is-buzz-flash");
      void el.offsetWidth;   // 같은 클래스를 다시 붙여도 애니메이션이 처음부터 돌게
      el.classList.add("is-buzz-flash");
      clearTimeout(el.__aaFlashT);
      el.__aaFlashT = setTimeout(() => el.classList.remove("is-buzz-flash"), 1900);
    }
  }

  async function onBuzzer(atMs, why) {
    noteBuzzer(atMs);
    if (!o.canControl()) { addLog("부저를 들었지만 관리자 로그인이 아니라 진행하지 않습니다.", "error"); return; }
    const exp = expectedNext();
    if (!exp) { addLog("모든 경기가 끝난 상태라 부저를 무시합니다."); return; }
    addLog(`부저 감지 (${why}) — 예상 다음 경기 ${raceLabel(exp.next)}`);
    await new Promise(r => setTimeout(r, SPEECH_SETTLE_MS));
    const pieces = st.pieces.filter(p => p.t >= atMs - CLIP_BEFORE_SEC * 1000 && p.t <= atMs + SPEECH_SETTLE_MS);
    // 어느 경기인가 (race-infer.js): 안내가 틀려도 비슷한 정도로 · 지난 시간이 허락하면 여러 경기 건너뜀 · 순서보다 빨리는 못 감
    const startedAtMs = curStartedAtMs();
    const inf = inferAt(atMs, pieces, exp.cur, exp.running, startedAtMs);
    const annText = inf.ann ? ` "${inf.ann.text}"` : "";
    if (inf.confident && inf.index === exp.cur && exp.running) {
      addLog(`안내${annText} 가 지금 경기를 가리킴 → 재출발로 보고 넘기지 않음`, "warn");
      noteOutcome("ann");
      st.lastClip = { atMs, clip: clipAround(atMs), applied: exp.cur, prevCur: exp.cur, prevStartedAt: startedAtMs };
      return;
    }
    const target = Math.max(exp.next, inf.index);
    const how = `${inf.why}${annText}`;
    const needWhisper = !inf.confident;
    const clip = clipAround(atMs);
    st.lastClip = { atMs, clip, applied: target, prevCur: exp.cur, prevStartedAt: startedAtMs };
    if (prefs.autoAdvance) {
      try {
        await o.applyStart(target, { at: atMs, reason: how, source: "buzzer" });
        addLog(`▶ ${raceLabel(target)} 시작 · ${how}`, target === exp.next && !needWhisper ? "ok" : "warn");
      } catch (e) {
        addLog(`경기 시작 실패: ${e.message || e}`, "error");
        return;
      }
    } else {
      addLog(`(자동 넘기기 꺼짐) 넘긴다면 ${raceLabel(target)} · ${how}`);
    }
    // 기기 안 확인 실패 세기 → 연속 N번이면 서버로 확인
    st.localMiss = needWhisper ? (st.localMiss || 0) + 1 : 0;
    noteOutcome(needWhisper ? "miss" : "ann");
    const n = getServerAfter();
    // 서버 확인이 꺼진 채 N번 연속 못 찾으면 켤지 묻는다 (30분에 한 번)
    if (needWhisper && !prefs.autoWhisper && n > 0 && st.localMiss >= n && Date.now() - (st.askedServerAt || 0) > 30 * 60000) {
      st.askedServerAt = Date.now();
      askServerCheck(st.localMiss);
    }
    if (needWhisper && prefs.autoWhisper && clip && n > 0 && st.localMiss >= n) {
      if (st.localMiss === n) addLog(`기기 안에서 안내를 ${n}번 연속 확인하지 못했습니다 → 이제부터 서버(작업 PC whisper)로 확인합니다 (설정 > 기본 설정에서 바꿈).`, "warn");
      if (workerAlive()) sendWhisper(st.lastClip, `자동 · 기기 안 ${st.localMiss}번 연속 실패`);
      else addLog("서버(작업 PC) 응답 기록이 없어 보내지 않았습니다 — 작업 PC 일꾼이 켜져 있는지 확인하세요.", "warn");
    }
    renderPanel();
  }

  // ---- whisper (집 PC) ----
  async function checkWorker() {
    try {
      const hb = await fsGet(`asr_worker_${o.compId}`);
      st.workerSeenAt = hb && hb.updated_at ? new Date(hb.updated_at) : null;
    } catch (e) { st.workerSeenAt = null; }
    renderPanel();
  }
  function workerAlive() { return st.workerSeenAt && Date.now() - st.workerSeenAt.getTime() < 120000; }

  async function sendWhisper(job, label) {
    if (!job || !job.clip) { addLog("보낼 녹음이 없습니다.", "error"); return; }
    const docId = `asr_${o.compId}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const cands = candidatesAround(job.prevCur, Math.max(job.applied, (job.prevCur || 0) + 1));
    try {
      await fsCreate(docId, {
        type: "asr_request", comp_id: o.compId, status: "pending",
        created_at: new Date().toISOString(), buzzer_at: new Date(job.atMs).toISOString(),
        sample_rate: SR, encoding: "mulaw", audio: muLawEncode(job.clip),
        candidates: cands.map(c => c.primary_match_no),
        // 작업 PC 가 안내 목소리 구간을 이 문장들에 하나씩 맞춰 보고 점수를 돌려준다 (받아 적기보다 덜 틀림)
        candidate_texts: cands.map(c => spokenAnnouncement(c)),
        buzzer_in_clip: CLIP_BEFORE_SEC
      });
    } catch (e) { addLog(`whisper 요청 실패: ${e.message || e}`, "error"); return; }
    addLog(`whisper 확인 요청 (${label}) — 집 PC ${workerAlive() ? "연결됨" : "응답 기록 없음 (일꾼이 켜져 있는지 확인)"}`);
    const t0 = Date.now();
    while (Date.now() - t0 < WHISPER_TIMEOUT_MS) {
      await new Promise(r => setTimeout(r, 2500));
      let doc = null;
      try { doc = await fsGet(docId); } catch (e) { continue; }
      if (!doc || doc.status === "pending" || doc.status === "working") continue;
      if (doc.status === "error") { addLog(`whisper 오류: ${doc.error || ""}`, "error"); return; }
      const segs = Array.isArray(doc.segments) ? doc.segments : [];
      // 조각 시각: 녹음 시작(부저 45초 전) + start 초
      const clipStart = job.atMs - CLIP_BEFORE_SEC * 1000;
      const pieces = segs.map(s => ({ t: clipStart + (Number(s.start) || 0) * 1000, text: s.text || "" }));
      const acoustic = Array.isArray(doc.scores) && doc.scores.length ? Object.fromEntries(doc.scores.map(x => [x.no, Number(x.score)])) : null;
      const inf = inferAt(job.atMs, pieces, job.prevCur, true, job.prevStartedAt || null, acoustic);
      if (acoustic) dbg("acoustic", { scores: doc.scores, region: doc.region, pick: inf.index, confident: inf.confident });
      if (!inf.confident) {
        addLog(`whisper: 안내를 분명히 찾지 못함 ("${String(doc.text || "").slice(-60)}") — 그대로 둠`, "warn");
        return;
      }
      applyCorrection(job, { index: inf.index, ann: { text: `${inf.why}${inf.ann ? ` · ${inf.ann.text}` : ""}` } }, "whisper");
      return;
    }
    addLog("whisper 응답이 90초 안에 오지 않았습니다 (집 PC 일꾼 확인).", "error");
  }

  /** 서버 확인이 꺼져 있는데 안내를 연속으로 못 찾을 때: 켤지 묻는다 (헤더 아이콘 아래 말풍선 · 기록) */
  function askServerCheck(times) {
    addLog(`안내를 ${times}번 연속 찾지 못했는데 서버(작업 PC whisper) 확인이 꺼져 있습니다 — 패널의 '서버 확인'을 켜면 다음 부저부터 서버로 확인합니다.`, "warn");
    const turnOn = () => {
      prefs.autoWhisper = true; savePrefs();
      addLog("서버 확인을 켰습니다.", "ok");
      if (st.lastClip && st.lastClip.clip && workerAlive()) sendWhisper(st.lastClip, "서버 확인 켬 · 방금 부저");
      renderPanel();
    };
    const anchor = miniBtn && miniBtn.isConnected && miniBtn.offsetParent ? miniBtn : panel && panel.querySelector(".aa-head");
    if (!anchor || !anchor.offsetParent) return;   // 숨은 화면이면 기록만
    try { askToStart(anchor, { question: `안내를 ${times}번 연속 못 찾았습니다.<br>서버(작업 PC) 확인을 켤까요?`, startLabel: "서버 확인 켜기", onStart: turnOn, onOpen: () => { try { setMinimized(false); } catch (e) {} panel && panel.classList.remove("is-collapsed"); drawPanel(); } }); } catch (e) {}
  }

  async function applyCorrection(job, pick, src) {
    const s = o.getStatus() || {};
    const cur = Number(s.current_race_index) || 0;
    const ok = src === "다음 안내" ? "next" : "server";
    if (pick.index === job.applied) { addLog(`${src}: ${raceLabel(pick.index)} 맞음 ✓ ("${pick.ann.text}")`, "ok"); noteOutcome(`${ok}-ok`); return; }
    if (cur !== job.applied) { addLog(`${src}: ${raceLabel(pick.index)} 로 보이나 그 사이 순서가 바뀌어 고치지 않음 ("${pick.ann.text}")`, "warn"); return; }
    if (!prefs.autoAdvance) { addLog(`${src}: ${raceLabel(pick.index)} 로 보임 ("${pick.ann.text}") — 자동 넘기기가 꺼져 있어 그대로 둠`, "warn"); return; }
    try {
      if (pick.index > job.applied) {
        await o.applyStart(pick.index, { at: job.atMs, reason: `${src} 보정`, source: "correction" });
      } else if (pick.index >= job.prevCur && pick.index < job.applied) {
        // 넘긴 것이 틀림 (재출발 등) → 한 경기씩 되돌린다
        for (let i = job.applied; i > pick.index; i--) await o.applyCancel(i);
      } else {
        addLog(`${src}: ${raceLabel(pick.index)} 은 고칠 수 있는 범위 밖이라 그대로 둠`, "warn");
        return;
      }
      job.applied = pick.index;
      addLog(`${src} 보정: ${raceLabel(pick.index)} 로 바로잡음 ("${pick.ann.text}")`, "warn");
      noteOutcome(`${ok}-fix`);
    } catch (e) {
      addLog(`${src} 보정 실패: ${e.message || e}`, "error");
    }
  }

  // ---- 화면 ----
  function esc(s) { return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  let renderQueued = false;
  function renderPanel() {
    if (!panel || renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; drawPanel(); });
  }
  function drawPanel() {
    if (!panel) return;
    const body = panel.querySelector(".aa-body");
    if (!body || panel.classList.contains("is-collapsed")) return;
    const lastSpeech = st.pieces.slice(-3).map(p => p.text).join(" / ");
    const worker = st.workerSeenAt ? (workerAlive() ? "연결됨" : `마지막 응답 ${st.workerSeenAt.toLocaleTimeString()}`) : "응답 없음";
    body.innerHTML = `
      <div class="aa-row"><button type="button" data-aa="toggle" class="aa-btn ${st.on ? "is-on" : ""}">${st.on ? "■ 마이크 끄기" : "🎙 마이크 켜기"}</button>
        <span class="aa-level"><span style="width:${Math.min(100, Math.round(st.level * 300))}%"></span></span></div>
      <div class="aa-row aa-small" title="1) 기본 부저 → 2) 다른 기기에서 학습한 이 대회 부저 → 3) 이 기기에서 [방금 소리가 부저]로 5번 이상 가르친 부저 순으로 우선">부저: ${teacher.active
        ? `<b>${teacher.sourceLabel}</b> · ${teacher.describe()}${teacher.source !== "own" && teacher.count ? ` · 이 기기 예시 ${teacher.count}개 섞음` : ""}`
        : st.tones ? `<b>${tonesText(st.tones)}Hz</b> (배움 · ${st.tones.length >= 2 ? "두 음 함께" : "한 음"})` : `<b style="color:#b45309">아직 안 배움</b> — 비슷한 소리는 알리기만`}
        <button type="button" data-aa="calibrate" class="aa-link">방금 소리가 부저</button>${st.tones || teacher.count ? `<button type="button" data-aa="forget" class="aa-link">이 기기 학습 지우기</button>` : ""}${teacher.source === "shared" ? `<button type="button" data-aa="forgetShared" class="aa-link" title="다른 기기 공유본이 이 대회 부저와 안 맞을 때 — 기본 부저로 돌아감">공유본 안 씀</button>` : ""}</div>
      <div class="aa-row aa-small aa-meter" data-aa-meter>${esc(meterText())}</div>
      <div class="aa-row aa-small">음성 인식: ${st.recError ? `<b style="color:#b91c1c">${esc(st.recError)}</b>` : (st.recOn ? "듣는 중" : (st.on ? "다시 켜는 중" : "꺼짐"))}${st.on ? ` · 받은 문장 ${sp.results}개${sp.lastResultAt ? ` (마지막 ${new Date(sp.lastResultAt).toLocaleTimeString()})` : ""}` : ""}${sp.stale ? ` <b style="color:#b91c1c">⚠ 3분 넘게 문장 없음</b>` : ""}</div>
      <div class="aa-row aa-small aa-speech">${esc(lastSpeech || "(받아 적은 글 없음)")}</div>
      <div class="aa-row aa-small">whisper(집 PC): ${esc(worker)} <button type="button" data-aa="whisper" class="aa-link">마지막 부저 whisper로 확인</button></div>
      <div class="aa-row aa-small">
        <label><input type="checkbox" data-aa="auto" ${prefs.autoAdvance ? "checked" : ""}> 자동으로 넘기기</label>
        <label title="설정 > 기본 설정에서 몇 번인지 바꿉니다"><input type="checkbox" data-aa="autow" ${prefs.autoWhisper ? "checked" : ""}> 기기 안 확인 ${getServerAfter() || "∞"}번 연속 실패 시 서버 확인 (지금 ${st.localMiss || 0}번)</label>
        <button type="button" data-aa="manual" class="aa-link">지금 부저(수동)</button>
      </div>
      <div class="aa-row aa-small"><label><input type="checkbox" data-aa="debug" ${prefs.debug ? "checked" : ""}> 디버그 보기 (파형 · 소리 그림 · 부저 표시 · 로그 저장)</label></div>
      <div class="aa-row aa-small" style="margin:6px 0 0"><b>${esc(outcomeSummary())}</b></div>
      <ol class="aa-log">${st.log.map(l => `<li class="aa-${l.kind}"><span>${l.t.toLocaleTimeString()}</span> ${esc(l.msg)}</li>`).join("")}</ol>`;
  }

  function mount() {
    if (panel) return;
    const style = document.createElement("style");
    style.textContent = `
      #audioAssistPanel{position:fixed;left:10px;bottom:10px;z-index:9000;width:min(380px,calc(100vw - 20px));background:#fff;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 28px rgba(15,23,42,.18);font-size:12.5px;color:#0f172a}
      #audioAssistPanel .aa-head{display:flex;align-items:center;justify-content:space-between;padding:7px 10px;background:#0f172a;color:#fff;border-radius:12px 12px 0 0;cursor:pointer;font-weight:800}
      #audioAssistPanel.is-collapsed .aa-head{border-radius:12px}
      #audioAssistPanel .aa-state.is-off{border:1px solid rgba(255,255,255,.45);border-radius:999px;padding:1px 8px;background:rgba(255,255,255,.12);cursor:pointer}
      #audioAssistPanel.is-collapsed .aa-body{display:none}
      #audioAssistPanel .aa-body{padding:8px 10px;max-height:55vh;overflow:auto}
      #audioAssistPanel .aa-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
      #audioAssistPanel .aa-small{font-size:12px;color:#334155}
      #audioAssistPanel .aa-speech{background:#f8fafc;border-radius:6px;padding:4px 6px;min-height:18px;color:#475569}
      #audioAssistPanel .aa-meter{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:#0f172a;background:#f1f5f9;border-radius:6px;padding:3px 6px}
      #audioAssistPanel .aa-btn{border:1px solid #0284c7;background:#0284c7;color:#fff;border-radius:8px;padding:5px 12px;font-weight:800;cursor:pointer}
      #audioAssistPanel .aa-btn.is-on{background:#dc2626;border-color:#dc2626}
      #audioAssistPanel .aa-link{border:1px solid #cbd5e1;background:#fff;border-radius:6px;padding:2px 7px;font-size:11.5px;cursor:pointer}
      #audioAssistPanel .aa-level{flex:1;height:8px;background:#e2e8f0;border-radius:4px;overflow:hidden}
      #audioAssistPanel .aa-level span{display:block;height:100%;background:#22c55e}
      #audioAssistPanel .aa-log{margin:6px 0 0;padding-left:16px;font-size:11.5px;line-height:1.5}
      #audioAssistPanel .aa-log span{color:#94a3b8}
      #audioAssistPanel .aa-ok{color:#15803d}#audioAssistPanel .aa-warn{color:#b45309}#audioAssistPanel .aa-error{color:#b91c1c}
      #audioAssistPanel{max-height:calc(100vh - 20px);overflow-y:auto}
      #audioAssistPanel.is-debug .aa-body{max-height:26vh}
      #audioAssistPanel .aa-debug{display:none;padding:8px 10px 4px;border-bottom:1px solid #e2e8f0;background:#f8fafc}
      #audioAssistPanel.is-debug:not(.is-collapsed) .aa-debug{display:block}
      #audioAssistPanel .aa-dbg-top{display:flex;align-items:center;gap:8px;margin-bottom:6px}
      #audioAssistPanel .aa-mark{border:1px solid #b91c1c;background:#dc2626;color:#fff;border-radius:8px;padding:7px 12px;font-weight:900;font-size:13px;cursor:pointer;flex:1}
      #audioAssistPanel .aa-mark:active{transform:scale(.97);background:#991b1b}
      #audioAssistPanel .aa-dbg-sink{font-size:11px;color:#475569;white-space:nowrap}
      #audioAssistPanel .aa-dbg-cap{font-size:10.5px;color:#64748b;margin:2px 0}
      #audioAssistPanel .aa-dbg-cap b{font-weight:900}
      #audioAssistPanel canvas{display:block;width:100%;border-radius:6px;background:#0b1220;margin-bottom:4px}
      #audioAssistPanel .aa-dbg-now{margin:2px 0 4px}
      #audioAssistPanel .aa-head-right{display:inline-flex;align-items:center;gap:8px}
      #audioAssistPanel .aa-min{border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;border-radius:6px;width:24px;height:22px;padding:0;font-weight:900;line-height:1;cursor:pointer}
      #audioAssistPanel .aa-min:hover{background:rgba(255,255,255,.28)}
      #audioAssistPanel.is-minimized{display:none !important}
      #audioAssistMiniBtn{position:relative;display:none}
      #audioAssistMiniBtn.is-shown{display:inline-flex}
      #audioAssistMiniBtn.is-on{background:#15803d;border-color:#4ade80;color:#fff}
      #audioAssistMiniBtn.is-on::after{content:'';position:absolute;top:-3px;right:-3px;width:8px;height:8px;border-radius:50%;background:#4ade80;box-shadow:0 0 6px #4ade80;animation:aaMiniPulse 1.4s ease-in-out infinite}
      #audioAssistPanel.is-buzz-flash{animation:aaBuzzFlash .6s ease-in-out 3}
      #audioAssistPanel.is-buzz-flash .aa-head{animation:aaBuzzHead .6s ease-in-out 3}
      #audioAssistMiniBtn.is-buzz-flash{animation:aaBuzzFlash .6s ease-in-out 3}
      #audioAssistMiniBtn.is-speech-warn{position:relative;box-shadow:0 0 0 2px #f97316 inset}
      #audioAssistMiniBtn.is-speech-warn::after{content:"!";position:absolute;top:-4px;right:-4px;width:14px;height:14px;border-radius:50%;background:#f97316;color:#fff;font:900 10px/14px sans-serif;text-align:center}
      #audioAssistPanel.is-speech-warn .aa-head{background:#9a3412}
      @keyframes aaBuzzFlash{0%,100%{box-shadow:0 8px 28px rgba(15,23,42,.18)}50%{box-shadow:0 0 0 4px #facc15,0 0 22px 6px rgba(250,204,21,.85)}}
      @keyframes aaBuzzHead{0%,100%{background:#0f172a;color:#fff}50%{background:#facc15;color:#0f172a}}
      @keyframes aaMiniPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(.7)}}`;
    document.head.appendChild(style);
    panel = document.createElement("div");
    panel.id = "audioAssistPanel";
    panel.className = "is-collapsed";
    panel.innerHTML = `<div class="aa-head" data-aa="collapse"><span>🎙 마이크 자동 진행</span><span class="aa-head-right"><span class="aa-state">꺼짐</span><button type="button" class="aa-min" data-aa="minimize" title="작게 표시 (대진표 위 마이크 아이콘으로)" aria-label="마이크 패널 작게 표시">–</button></span></div>
      <div class="aa-debug">
        <div class="aa-dbg-top"><button type="button" class="aa-mark" data-aa="mark" title="부저가 울린 순간에 누르세요 (경기는 넘기지 않음 · 키보드 B)">🔔 부저 울림 표시 (B)</button><span class="aa-dbg-sink">로그: 연결 확인 중</span></div>
        <div class="aa-dbg-cap">파형 (지금 0.085초)</div>
        <canvas class="aa-wave" width="360" height="56"></canvas>
        <div class="aa-dbg-cap">최근 10초 소리 · 위 ${SPEC.HI}Hz ~ 아래 ${SPEC.LO}Hz · 회색 선 1000/2000/3000Hz · 노란 점선 영역 = 부저 찾는 400~2500Hz · 청록 = 배운 음</div>
        <canvas class="aa-spec" width="360" height="${SPEC.H + SPEC.STRIP}"></canvas>
        <div class="aa-dbg-cap">아래 띠: 판정값 막대(초록 = 기준 넘음) · 빨간 선 = 기준 │ 세로줄 <b style="color:#ef4444">빨강</b> 부저 표시 · <b style="color:#ca8a04">노랑</b> 감지 · <b style="color:#ea580c">주황</b> 버림</div>
        <div class="aa-small aa-meter aa-dbg-now">마이크를 켜면 지금 소리 수치가 보입니다.</div>
      </div>
      <div class="aa-body"></div>`;
    document.body.appendChild(panel);
    panel.classList.toggle("is-debug", Boolean(prefs.debug));
    requestAnimationFrame(drawWave);
    setInterval(flushDbg, 1000);
    // 키보드 B = [부저 울림 표시] (글 입력 중이 아닐 때, 디버그 보기가 켜져 있을 때)
    document.addEventListener("keydown", ev => {
      if (!prefs.debug || ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key !== "b" && ev.key !== "B" && ev.key !== "ㅠ") return;
      const ae = document.activeElement;
      if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) return;
      if (!panel || panel.style.display === "none") return;
      ev.preventDefault();
      markBuzzer();
    });

    // 작게 표시: 패널을 숨기고 대진표 상단 헤더(o.miniHost)에 마이크 아이콘만 남긴다. 아이콘을 누르면 패널이 돌아온다.
    miniBtn = document.createElement("button");
    miniBtn.type = "button";
    miniBtn.id = "audioAssistMiniBtn";
    miniBtn.className = "ctrl-icon-btn";
    miniBtn.innerHTML = `<svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>`;
    // 켜져 있으면 패널을 연다. 꺼져 있으면 "켤까요?" 묻고 [켜기]면 작게 둔 채 바로 켠다
    miniBtn.addEventListener("click", () => {
      if (st.on) { setMinimized(false); return; }
      askToStart(miniBtn, { question: "마이크 자동 진행을 켤까요?", startLabel: "🎙 켜기", onStart: () => start(), onOpen: () => setMinimized(false) });
    });
    if (o.miniHost) o.miniHost.insertBefore(miniBtn, o.miniHost.firstChild);
    else { miniBtn.style.cssText = "position:fixed;left:10px;bottom:10px;z-index:9000;background:#0f172a"; document.body.appendChild(miniBtn); }
    applyMinimized();

    panel.addEventListener("click", ev => {
      // 머리의 '꺼짐 ▶' 을 누르면 펼치기 대신 바로 켠다
      if (!st.on && ev.target.closest(".aa-state")) { ev.stopPropagation(); start(); return; }
      const el = ev.target.closest("[data-aa]");
      if (!el) return;
      const a = el.getAttribute("data-aa");
      if (a === "minimize") { setMinimized(true); }
      else if (a === "mark") { markBuzzer(); }
      else if (a === "collapse") { panel.classList.toggle("is-collapsed"); drawPanel(); }
      else if (a === "toggle") { st.on ? stop() : start(); }
      else if (a === "calibrate") calibrate();
      else if (a === "forget") forgetCalibration();
      else if (a === "forgetShared") { teacher.forgetShared(); addLog(`다른 기기 공유본을 쓰지 않습니다 → ${teacher.sourceLabel} 지문(${teacher.describe()})으로 감지합니다. 이 기기에서 [방금 소리가 부저]로 가르치면 그것을 씁니다.`, "warn"); }
      else if (a === "manual") { const t = Date.now(); if (st.det) st.det.mark(t); teacher.mark(t); onBuzzer(t, "수동"); }
      else if (a === "whisper") {
        // 마지막 부저의 녹음을 다시 보낸다. 부저를 아직 못 들었으면 지금까지 45초를 지금 경기 확인용으로 보낸다.
        let job = st.lastClip;
        if (!job) {
          const cur = Number((o.getStatus() || {}).current_race_index) || 0;
          const at = Date.now() - CLIP_AFTER_SEC * 1000;
          job = { atMs: at, clip: clipAround(at), applied: cur, prevCur: Math.max(0, cur - 1) };
        }
        sendWhisper(job, "수동");
      }
    });
    panel.addEventListener("change", ev => {
      const a = ev.target.getAttribute && ev.target.getAttribute("data-aa");
      if (a === "auto") { prefs.autoAdvance = ev.target.checked; savePrefs(); }
      if (a === "autow") { prefs.autoWhisper = ev.target.checked; savePrefs(); }
      if (a === "debug") {
        prefs.debug = ev.target.checked;
        savePrefs();
        panel.classList.toggle("is-debug", prefs.debug);
        if (prefs.debug) { sinkState = "unknown"; dbg("debug-on", st.on ? micInfo() : { mic: "off" }); }
        addLog(prefs.debug ? "디버그 보기 켬 — 부저가 울릴 때 [🔔 부저 울림 표시] 또는 키보드 B 를 눌러 주세요." : "디버그 보기 끔");
      }
    });
    // 소리 크기 막대·상태 글을 1초마다 새로 그림
    setInterval(() => {
      const s = panel.querySelector(".aa-state");
      if (s) {
        s.textContent = st.on ? (sp.stale ? "듣는 중 ⚠ 음성 인식 없음" : st.recError ? "듣는 중 (음성 인식 X)" : "듣는 중") : "꺼짐 ▶";
        s.classList.toggle("is-off", !st.on);
        s.title = st.on ? "" : "누르면 바로 마이크를 켭니다";
      }
      panel.querySelector(".aa-head").style.background = st.on ? "#15803d" : "#0f172a";
      const meterEl = panel.querySelector("[data-aa-meter]");
      if (meterEl) meterEl.textContent = meterText();
      const bar = panel.querySelector(".aa-level span");
      if (bar) bar.style.width = `${Math.min(100, Math.round(st.level * 300))}%`;
      updateMiniBtn();
      if (panelShowsDebug()) updateDebugInfo();
    }, 300);
    setInterval(checkWorker, 60000);
  }

  function updateMiniBtn() {
    if (!miniBtn) return;
    miniBtn.classList.toggle("is-on", st.on);
    const label = st.on ? (sp.stale ? "마이크 듣는 중 · ⚠ 음성 인식이 3분 넘게 문장 없음" : st.recError ? "마이크 듣는 중 (음성 인식 X)" : "마이크 듣는 중") : "마이크 꺼짐";
    miniBtn.title = `${label} · 누르면 마이크 자동 진행 패널 열기`;
    miniBtn.setAttribute("aria-label", miniBtn.title);
  }

  function applyMinimized() {
    if (!panel) return;
    const min = Boolean(prefs.minimized);
    panel.classList.toggle("is-minimized", min);
    if (miniBtn) miniBtn.classList.toggle("is-shown", min && visible);
    updateMiniBtn();
    if (!min) drawPanel();
  }

  function setMinimized(v) {
    prefs.minimized = Boolean(v);
    savePrefs();
    applyMinimized();
  }

  function setVisible(v) {
    visible = Boolean(v);
    if (v) mount();
    if (panel) panel.style.display = v ? "" : "none";
    applyMinimized();
    if (!v && st.on) stop("logout");
    if (v && resumePending && !st.on) {
      resumePending = false;
      addLog("새 버전으로 새로고침되어 마이크를 다시 켭니다 (기록은 이어서).", "info");
      start();
    }
  }

  /**
   * 다른 기기가 경기를 넘겼을 때 (live-service.js 'swimmers:live-remote-change' → live-schedule.js 가 부른다)
   * d = { who, lastAction: {source, action, race_index, status, at}, fromRaceIndex, toRaceIndex, status, initial }
   * 기록에 남기고, 부저로 넘긴 것이면 이 기기가 그 부저를 들었는지 '들은 기록'과 맞춰 본다.
   */
  function noteRemote(d) {
    if (!d) return;
    const la = d.lastAction || {};
    dbg("remote-change", { who: d.who, from: d.fromRaceIndex, to: d.toRaceIndex, status: d.status, source: la.source, action: la.action, at: la.at, initial: Boolean(d.initial) });
    if (d.initial) return;   // 화면을 연 뒤 처음 받은 상태 — 새 변경이 아닐 수 있다
    const verb = { advance: "시작", cancel: "되돌림", finish: "종료", pause: "멈춤", resume: "다시 진행" }[la.action] || la.action || "변경";
    const to = Number(d.toRaceIndex) || Number(la.race_index) || 0;
    let extra = "";
    const atMs = typeof la.at === "number" ? la.at : Date.parse(la.at || "");
    if (la.source === "buzzer" && Number.isFinite(atMs)) {
      // 그 부저 때 이 기기가 듣고 있었나 (부저 시각 ±3초)
      const heard = ears.buzzers.some(t => Math.abs(t - atMs) < 3000);
      const listening = ears.spans.some(sp => sp.from <= atMs - 1000 && sp.to >= atMs + 1000);
      extra = heard ? " · 이 기기도 그 부저를 들음" : listening ? " · 이 기기는 듣고 있었지만 그 부저를 못 잡음" : "";
      // 듣고 있었는데 못 잡은 부저도 '부저가 울렸다'는 사실로 남겨 둔다 (다음 추론의 하한에 쓰임)
      if (!heard && !ears.buzzers.some(t => Math.abs(t - atMs) < 2000)) ears.buzzers.push(atMs);
    }
    addLog(`📡 ${d.who || "다른 기기"} → ${to ? raceLabel(to) : "경기"} ${verb}${extra}`, "info");
  }

  return { setVisible, start, stop, calibrate, noteRemote, get state() { return st; } };
}
export const __test = { muLawEncode, fsCreate, fsGet, fsPatch };   // 시험용 (scratchpad 시험 스크립트)
