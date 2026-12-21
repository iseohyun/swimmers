// ==========================================================================
// 부저가 울렸을 때 "어느 경기가 시작됐나" 추론 (live-audio-assist.js 가 쓴다 · 시험대 swimmers-audio-lab/audio-lab/infer_eval.mjs)
//
// 1) 갈 수 있는 범위(시간): 경기는 순서대로만 가고, 앞 경기를 건너뛰었다면 그 경기들도 최소한 헤엄친 시간이 지났어야 한다.
//    현재 경기 시작부터 부저까지 지난 시간 ≥ 건너뛴 경기들의 최소 소요 시간 합 → 그 경기까지 후보.
//    최소 소요 = 예정 소요(base_duration_sec) × 오늘 실제로 가장 빨랐던 비율(기록 10% 지점, 없으면 0.6).
//    늦어지는 건 얼마든지 가능하므로 시간이 길다고 건너뛰지는 않는다 — 건너뛰려면 안내가 그 경기를 가리켜야 한다.
// 2) 안내 맞추기(유추): 받아 적은 글이 틀려도 후보마다 만든 안내 문장
//    ("경기번호 일일구 다시 사 남자 일반부 칠그룹 자유형 오십미터 결승")과 얼마나 비슷한지(글자 두 개씩 겹침)로 점수를 준다.
//    번호·조를 분명히 읽었으면 가산/감산한다. 숫자는 "119" / "일일구" / "백십구" 를 같은 것으로 본다.
// 3) 고르기: 점수 = 안내 비슷함 + 번호·조 + 건너뛰기 비용(건너뛸수록 감점, 시간이 그만큼 지났으면 덜 감점).
//    1등이 2등보다 충분히 앞설 때만 그 경기, 아니면 다음 경기(순서대로).
// ==========================================================================
import { parseAnnouncements, raceFeatures } from "./live-audio-assist.js?v=20261221v55";

export const INFER = {
  MAX_AHEAD: 8,               // 한 번에 최대 몇 경기까지 건너뛰나 (시간이 허락해도)
  MIN_RATIO_DEFAULT: 0.6,     // 오늘 기록이 없을 때 최소 소요 = 예정 × 0.6
  MIN_RATIO_CLAMP: [0.4, 1.0],
  MIN_CYCLE_SEC: 25,
  SKIP_COST: 0.12,            // 한 경기 건너뛸 때마다 감점 (안내 비슷함 0~1 단위 · 부저를 놓치는 일은 드묾)
  TIME_W: 0.25,               // 시간 맞음 점수 무게: 지난 시간 vs 그 경기까지 보통 걸리는 시간
  TIME_SIGMA_SHORT: 0.25,     //   보통보다 빨리 온 쪽은 엄격하게 (경기는 더 빨리 갈 수 없다)
  TIME_SIGMA_LONG: 0.45,      //   늦은 쪽은 너그럽게 (지연은 흔하다)
  RESTART_COST: 0.1,          // 지금 경기(재출발) 감점
  RESTART_MAX_SHARE: 0.5,     // 재출발은 지금 경기 보통 소요의 절반이 지나기 전에만 (출발 직후 다시 부른다)
  NOTEXT_SKIP_COST: 0.45,     // 안내 없이 시간만으로 건너뛸 때의 감점 (지연이 흔해 더 엄격하게 — 부산: 평소 98% 유지, 1경기 놓친 뒤 39% 회복)
  NUM_EXACT: 0.6, NUM_MAJOR: 0.25, HEAT_OK: 0.3, HEAT_BAD: -0.3, NUM_WRONG: -0.3,
  ANN_MIN_SEC: 3, ANN_MAX_SEC: 12,   // 안내 목소리 구간 길이 (경남 12-20: 5~6초, 부저 15~20초 전)
  ANN_COUNT_BONUS: 0.35,      // 안내 구간 개수가 가리키는 경기 가산 (안내 글이 없을 때)
  ANN_COUNT_BONUS_TEXT: 0.12, //   안내 글이 있을 때
  ACOUSTIC_W: 1.0,            // 작업 PC 소리 맞춰 보기 점수(평균 로그 확률) 차이의 무게
  ACOUSTIC_MIN_GAP: 0.3,      // 1등 후보가 2등보다 이만큼 높아야 근거로 본다 (경남 12-20 녹음: 0.15 면 평소 경기를 1번 틀림)
  MIN_TEXT: 0.35,             // 안내 비슷함이 이보다 낮고 번호·조 근거도 없으면 '안내 없음'
  MARGIN: 0.06,               // 1등이 2등보다 이만큼 앞서야 고른다
  // 최소한 여기까지는 왔다 (못 들은 동안의 시간 + 들었지만 넘기지 않은 부저)
  MAX_RATIO_DEFAULT: 1.8,     // 오늘 기록이 없을 때 한 경기 최대 소요 = 예정 × 1.8 (+ 여유)
  MAX_RATIO_CLAMP: [1.4, 3.0],
  MAX_CYCLE_SLACK_SEC: 30,    // 경기마다 더 주는 여유 (출발 대기·재출발)
  FLOOR_TIME_MAX_SEC: 1200,   // 못 들은 시간이 20분을 넘으면 쉬는 시간이었을 수 있어 시간 하한은 20분까지만 센다
  FLOOR_COST: 0.2,            // 하한보다 앞선 경기 감점 (경기마다 · 안내 번호가 정확히 맞으면(0.6) 2~3경기 앞까지 넘을 수 있게)
  HEARD_BUZZER_GAP_MS: 20000  // 들은 부저 사이가 이보다 가까우면 한 번으로 (재출발·울림 겹침)
};

// ---- 숫자 읽기 ----
const D = ["영", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"];
export function sino(n) {           // 0~999 → 오십, 십이, 백십구
  n = Number(n);
  if (!Number.isFinite(n) || n < 0 || n > 999) return String(n);
  if (n === 0) return "영";
  const h = Math.floor(n / 100), t = Math.floor(n / 10) % 10, o = n % 10;
  return (h ? (h > 1 ? D[h] : "") + "백" : "") + (t ? (t > 1 ? D[t] : "") + "십" : "") + (o ? D[o] : "");
}
const digitwise = s => [...String(s)].map(c => D[Number(c)] ?? c).join("");   // 119 → 일일구

// ---- 받아 적은 글 거르기 ----
// whisper 가 지어내는 글, 프롬프트 낱말만 따라 쓴 글은 안내가 아니다 (swimmers-audio-lab/live-asr-worker/asr_server.py 와 같은 규칙)
const HALLUCINATIONS = ["시청해주셔서 감사합니다", "시청해 주셔서 감사합니다", "구독과 좋아요", "다음 영상에서 만나요", "한국국토정보공사",
  "자막 제공", "자막은 설정", "한글자막", "자막제공", "배달의민족", "기상캐스터", "이 시각 세계", "광고를 포함", "인터넷 방송국", "안녕히 계세요"];
const PROMPT_WORDS = new Set(("경기번호 다시 남자 여자 학생부 일반부 12세이하 15세이하 1그룹 2그룹 3그룹 4그룹 5그룹 6그룹 7그룹 8그룹 " +
  "핀자유형 자유형 배영 평영 접영 계영 혼계영 50m 100m 200m 결승 1조 2조 경기 오십미터 백미터 이백미터").split(" "));
export function isJunkText(text) {
  const t = String(text || "").trim();
  if (!t) return true;
  if (HALLUCINATIONS.some(h => t.includes(h))) return true;
  const words = t.replace(/[.,!?]/g, " ").split(/\s+/).filter(Boolean);
  // 프롬프트만 따라 씀 ("2조 1그룹 5그룹 6그룹 … 10그룹" 처럼 숫자만 바꿔 늘어놓은 것 포함)
  return words.length > 0 && words.every(w => PROMPT_WORDS.has(w) || /^\d+(그룹|조|m)$/.test(w));
}

// ---- 안내 목소리 구간 (소리 세기) ----
// 사회자 목소리는 대회장 마이크에 크게 들어온다: 50ms 세기가 최근 60초 바탕(하위 20%)보다 12dB 크면 '큰 소리',
// 0.6초 안의 틈은 잇고, 3~12초짜리를 안내 구간으로 본다. 부저 하나 앞에 하나씩 있다 (경남 12-20 녹음 24개 중 거의 전부).
export function createVoiceTracker() {
  const FR = 0.05, HIST = 1200;
  const t = { buf: 0, n: 0, prev: 0, db: [], floor: null, sinceFloor: 0, onStart: null, lastOn: null, segments: [] };
  function frame(db, at) {
    t.db.push(db); if (t.db.length > HIST) t.db.shift();
    if (++t.sinceFloor >= 20 || t.floor == null) { const s = [...t.db].sort((a, b) => a - b); t.floor = s[Math.floor(s.length * 0.2)]; t.sinceFloor = 0; }
    if (t.db.length < 100) return;   // 5초는 바탕을 익힌다
    const on = db > t.floor + 12;
    if (on) { if (t.onStart == null) t.onStart = at - FR * 1000; t.lastOn = at; return; }
    if (t.onStart != null && at - t.lastOn > 600) {
      const dur = (t.lastOn - t.onStart) / 1000;
      if (dur >= INFER.ANN_MIN_SEC && dur <= INFER.ANN_MAX_SEC) {
        t.segments.push({ start: t.onStart, end: t.lastOn });
        if (t.segments.length > 60) t.segments.shift();
      }
      t.onStart = null;
    }
  }
  return {
    /** ch: 마이크 소리 묶음, rate: 그 표본율, nowMs: 묶음 끝 시각 */
    push(ch, rate, nowMs) {
      const hop = Math.round(rate * FR);
      for (let i = 0; i < ch.length; i++) {
        const d = ch[i] - 0.95 * t.prev; t.prev = ch[i];   // 낮은 웅웅거림은 덜 세게
        t.buf += d * d;
        if (++t.n >= hop) { frame(10 * Math.log10(t.buf / t.n + 1e-12), nowMs - (ch.length - 1 - i) / rate * 1000); t.buf = 0; t.n = 0; }
      }
    },
    get segments() { return t.segments; },
    get talking() { return t.onStart != null; }
  };
}

/** 안내 비교용 정규화: 숫자를 한글 읽기로, 띄어쓰기·문장부호 없앰 */
export function normalizeSpoken(text) {
  let s = String(text || "");
  s = s.replace(/(\d+)\s*(?:m|M|미터|메터|엠)\b/g, (_, n) => `${sino(n)}미터`);
  s = s.replace(/(\d)\s*[-–]\s*(\d)/g, "$1 다시 $2");
  s = s.replace(/(\d+)\s*(?:G|g)\b/g, (_, n) => `${sino(n)}그룹`);
  s = s.replace(/\d{3,}/g, m => digitwise(m));
  s = s.replace(/\d+/g, m => sino(m));
  s = s.replace(/대시|데시/g, "다시").replace(/경기\s*번호/g, "경기번호").replace(/성인부/g, "일반부");
  return s.replace(/[^가-힣a-zA-Z]/g, "");
}

/** 경기 → 소리 내어 읽은 안내 문장 (작업 PC 가 소리에 맞춰 볼 후보): "경기번호 일일구 다시 사 남자 일반부 칠그룹 자유형 오십미터 결승" */
export function spokenAnnouncement(race) {
  const [maj, min] = String(race.primary_match_no || "").split("-");
  const title = String(race.title || "")
    .replace(/\b(\d+)\s*G\b/g, (_, n) => `${sino(n)}그룹`)
    .replace(/(\d+)\s*m\b/g, (_, n) => `${sino(n)}미터`)
    .replace(/(\d+)\s*세/g, (_, n) => `${sino(n)}세`)
    .replace(/\s+/g, " ").trim();
  return `경기번호 ${digitwise(maj || "").replace(/영/g, "공")}${min ? ` 다시 ${sino(min)}` : ""} ${title}`.trim();
}

/** 경기 → 사회자 안내 문장 (2026 경남 틀) */
export function announceText(race) {
  const no = String(race.primary_match_no || "");
  const title = String(race.title || "").replace(/\s*결승\s*$/, " 결승");
  return `경기번호 ${no} ${title}`;
}

function bigrams(s) {
  const m = new Map();
  for (let i = 0; i + 1 < s.length; i++) { const b = s.slice(i, i + 2); m.set(b, (m.get(b) || 0) + 1); }
  return m;
}
/** 들은 글 heard 안에서 expected 와 가장 비슷한 구간의 비슷함 (0~1, 글자 두 개씩 겹침) */
export function textSimilarity(heardNorm, expectedNorm) {
  if (!heardNorm || expectedNorm.length < 2) return 0;
  const E = bigrams(expectedNorm), nE = Math.max(1, expectedNorm.length - 1);
  const W = Math.min(heardNorm.length, expectedNorm.length + 4);
  let best = 0;
  for (let st = 0; st + W <= heardNorm.length; st += 1) {
    const win = bigrams(heardNorm.slice(st, st + W));
    let common = 0;
    for (const [b, c] of E) common += Math.min(c, win.get(b) || 0);
    const v = 2 * common / (nE + Math.max(1, W - 1));
    if (v > best) best = v;
  }
  return Math.min(1, best);
}

// ---- 시간 ----
const baseSec = r => (r && (r.base_duration_sec || (r.is_relay ? 210 : 85))) || 85;
/** 오늘 실제 소요 / 예정 소요 의 10% 지점 (빠른 쪽) — 기록이 5개 미만이면 기본값 */
export function minRatioFrom(history, races) {
  const byIdx = new Map((races || []).map(r => [r.race_index, r]));
  const rs = (history || []).filter(h => h && !h.is_interpolated && h.duration_sec > 0 && byIdx.has(h.race_index))
    .map(h => h.duration_sec / baseSec(byIdx.get(h.race_index))).sort((a, b) => a - b);
  if (rs.length < 5) return INFER.MIN_RATIO_DEFAULT;
  const q = rs[Math.floor(rs.length * 0.1)];
  return Math.max(INFER.MIN_RATIO_CLAMP[0], Math.min(INFER.MIN_RATIO_CLAMP[1], q));
}

/** 한 경기 최대 소요 비율: 오늘 실제/예정 의 90% 지점 × 1.2 (느린 쪽 · 기록 5개 미만이면 기본값) */
export function maxRatioFrom(history, races) {
  const byIdx = new Map((races || []).map(r => [r.race_index, r]));
  const rs = (history || []).filter(h => h && !h.is_interpolated && h.duration_sec > 0 && byIdx.has(h.race_index))
    .map(h => h.duration_sec / baseSec(byIdx.get(h.race_index))).sort((a, b) => a - b);
  if (rs.length < 5) return INFER.MAX_RATIO_DEFAULT;
  const q = rs[Math.min(rs.length - 1, Math.floor(rs.length * 0.9))] * 1.2;
  return Math.max(INFER.MAX_RATIO_CLAMP[0], Math.min(INFER.MAX_RATIO_CLAMP[1], q));
}

/** [from, to] 가운데 들은(마이크가 소리를 받은) 시간 (초) */
export function coveredSec(spans, from, to) {
  let s = 0;
  for (const sp of spans || []) { const a = Math.max(from, sp.from), b = Math.min(to, sp.to); if (b > a) s += b - a; }
  return s / 1000;
}

/**
 * 최소한 여기까지는 왔다: 지금 경기 cur 시작 뒤 [curStartedAtMs, buzzerAtMs] 사이에
 *  · 들었지만 넘기지 않은 부저 h 번 (관리자 아님·자동 넘기기 꺼짐·넘기기 실패 — 부저는 거의 놓치지 않는다)
 *  · 마이크가 듣지 못한 시간 U 초 동안 적어도 m 경기 (한 경기가 아무리 길어도 최대 소요를 넘지 않는다)
 * → 하한 = next + h + m. 들은 시간 동안 부저가 없었다면 그동안은 경기가 시작되지 않은 것으로 본다.
 */
export function progressFloor(o) {
  const races = o.races || [];
  const byIdx = new Map(races.map(r => [r.race_index, r]));
  const cur = Number(o.cur) || 0;
  const next = cur >= 1 && o.running ? cur + 1 : Math.max(1, cur);
  const out = { floor: next, heard: 0, unheardSec: 0, byTime: 0 };
  if (!o.running || !o.curStartedAtMs || !o.buzzerAtMs || o.buzzerAtMs <= o.curStartedAtMs) return out;
  const t0 = o.curStartedAtMs, t1 = o.buzzerAtMs;
  let lastB = -Infinity;
  for (const b of (o.heardBuzzers || []).slice().sort((a, c) => a - c)) {
    if (b <= t0 + INFER.HEARD_BUZZER_GAP_MS || b >= t1 - INFER.HEARD_BUZZER_GAP_MS) continue;
    if (b - lastB > INFER.HEARD_BUZZER_GAP_MS) out.heard++;
    lastB = b;
  }
  if (Array.isArray(o.listenSpans) && !o.paused) {
    out.unheardSec = Math.max(0, (t1 - t0) / 1000 - coveredSec(o.listenSpans, t0, t1));
    const U = Math.min(out.unheardSec, INFER.FLOOR_TIME_MAX_SEC);
    const mr = maxRatioFrom(o.history, races);
    let need = 0;
    for (let i = cur + out.heard; byIdx.has(i + 1); i++) {
      need += baseSec(byIdx.get(i)) * mr + INFER.MAX_CYCLE_SLACK_SEC;
      if (need <= U) out.byTime++; else break;
    }
  }
  const last = races.length ? races[races.length - 1].race_index : next;
  out.floor = Math.min(last, next + out.heard + out.byTime);
  return out;
}

/** 오늘 실제 소요 / 예정 소요 의 가운데 값 (보통 걸리는 시간) — 기록이 5개 미만이면 1 */
export function typicalRatioFrom(history, races) {
  const byIdx = new Map((races || []).map(r => [r.race_index, r]));
  const rs = (history || []).filter(h => h && !h.is_interpolated && h.duration_sec > 0 && byIdx.has(h.race_index))
    .slice(-40).map(h => h.duration_sec / baseSec(byIdx.get(h.race_index))).sort((a, b) => a - b);
  return rs.length < 5 ? 1 : Math.max(0.5, Math.min(2, rs[Math.floor(rs.length / 2)]));
}

/**
 * 부저 → 시작된 경기 추론
 * @param o races(race_index 순), cur(지금 경기 index, 0=시작 전), running, curStartedAtMs, buzzerAtMs, history,
 *          pieces([{t, text}] 부저 전 45초 받아 적은 글)
 *          listenSpans([{from,to}] 마이크가 소리를 받은 때), heardBuzzers([ms] 들은 부저), paused — 하한 progressFloor
 * @returns { index, confident, why, reach, scores:[{index, total, text, num, prior}] , ann }
 */
export function inferRace(o) {
  const races = o.races || [];
  const byIdx = new Map(races.map(r => [r.race_index, r]));
  const cur = Number(o.cur) || 0;
  const next = cur >= 1 && o.running ? cur + 1 : Math.max(1, cur);
  const last = races.length ? races[races.length - 1].race_index : next;
  // 1) 시간으로 갈 수 있는 끝
  const elapsed = o.running && o.curStartedAtMs && o.buzzerAtMs ? (o.buzzerAtMs - o.curStartedAtMs) / 1000 : null;
  const ratio = minRatioFrom(o.history, races);
  const fl = progressFloor(o);
  const floor = fl.floor;
  let reach = Math.min(last, Math.max(next + 3, floor + 3));
  const mu = typicalRatioFrom(o.history, races);
  const expectSum = k => { let s = 0; for (let i = cur; i < k; i++) s += baseSec(byIdx.get(i)) * mu; return s; };
  if (elapsed != null) {
    reach = next;
    // k 로 가려면 cur..k-1 이 모두 지나야 한다 (지금 경기 + 건너뛴 경기들의 최소 소요 합)
    const minCycle = i => Math.max(INFER.MIN_CYCLE_SEC, baseSec(byIdx.get(i)) * ratio);
    let need = minCycle(cur);
    for (let k = next + 1; k <= Math.min(last, Math.max(next + INFER.MAX_AHEAD, floor + 3)); k++) {
      need += minCycle(k - 1);
      if (elapsed >= need) reach = k; else break;
    }
    reach = Math.max(reach, floor);
  }
  // 들은 기록이 있으면: 들은 동안은 들은 부저만큼 진행한 것으로 보고(부저는 거의 놓치지 않는다),
  // 시간으로 가늠하는 건 못 들은 시간뿐이다. 놓친 부저는 안내 번호·안내 목소리 횟수로만 되찾는다.
  const ears = elapsed != null && Array.isArray(o.listenSpans);
  const heardNext = next + fl.heard;
  const fullyHeard = ears && fl.unheardSec <= 0.1 * elapsed;
  // 2) 안내
  const pieces = (o.pieces || []).filter(p => !isJunkText(p.text));
  const heard = normalizeSpoken(pieces.map(p => p.text).join(" "));
  const anns = parseAnnouncements(pieces);
  const ann = [...anns].reverse().find(a => a.number || a.major || a.heat != null) || null;
  const cands = [];
  if (o.running && cur >= 1 && byIdx.has(cur) && (elapsed == null || elapsed < INFER.RESTART_MAX_SHARE * baseSec(byIdx.get(cur)) * mu)) cands.push(cur);
  for (let k = next; k <= reach; k++) if (byIdx.has(k)) cands.push(k);
  // 작업 PC 소리 맞춰 보기 점수 { "119-4": -5.2, … } (없으면 null)
  const acoustic = o.acoustic ? new Map(Object.entries(o.acoustic).filter(([no]) => cands.some(k => byIdx.get(k).primary_match_no === no))) : null;
  const acVals = acoustic ? [...acoustic.values()].sort((a, b) => b - a) : [];
  const acMax = acVals.length ? acVals[0] : 0;
  const acClear = acVals.length >= 2 && acVals[0] - acVals[1] >= INFER.ACOUSTIC_MIN_GAP;
  const scores = cands.map(k => {
    const r = byIdx.get(k), f = raceFeatures(r);
    const text = heard ? textSimilarity(heard, normalizeSpoken(announceText(r))) : 0;
    let num = 0;
    if (ann) {
      if (ann.number) num += ann.number[0] === f.major && ann.number[1] === f.minor ? INFER.NUM_EXACT
        : ann.number[0] === f.major ? INFER.NUM_MAJOR + INFER.HEAT_BAD : INFER.NUM_WRONG;
      else if (ann.major) num += ann.major === f.major ? INFER.NUM_MAJOR : INFER.NUM_WRONG;
      if (!ann.number && ann.heat != null) num += ann.heat === f.minor ? INFER.HEAT_OK : INFER.HEAT_BAD;
    }
    let prior, time = 0;
    if (k === cur && k < next) prior = -INFER.RESTART_COST;
    else {
      prior = -(k - next) * INFER.SKIP_COST;
      // 시간 맞음: ln(지난 시간 / 그 경기까지 보통 걸리는 시간) 이 0 에 가까울수록 높다
      if (ears) {
        // 들은 부저 뒤로 r 경기 더: 못 들은 시간 U 에 보통 들어가는 경기 수 U/B 에 가까울수록 높다 (B = 그 둘레 경기 보통 소요)
        const r = k - heardNext, B = Math.max(INFER.MIN_CYCLE_SEC, baseSec(byIdx.get(Math.max(cur, heardNext - 1))) * mu);
        const rExp = fl.unheardSec / B, sg = 1 + 0.3 * rExp;
        time = -INFER.TIME_W * ((r - rExp) ** 2) / (2 * sg * sg);
      } else if (elapsed != null && elapsed > 0) {
        const z = Math.log(elapsed / Math.max(1, expectSum(k))), sg = z < 0 ? INFER.TIME_SIGMA_SHORT : INFER.TIME_SIGMA_LONG;
        time = -INFER.TIME_W * (z * z) / (2 * sg * sg);
      }
    }
    const ac = acoustic && acoustic.has(r.primary_match_no) ? INFER.ACOUSTIC_W * (acoustic.get(r.primary_match_no) - acMax) : 0;
    // 하한보다 앞선 경기는 감점 (건너뛰기 비용은 하한부터 센다 — 하한까지는 이미 지난 것으로 본다)
    const below = Math.max(0, floor - k);
    if (k >= next && floor > next) { prior = -Math.max(0, k - floor) * INFER.SKIP_COST - below * INFER.FLOOR_COST; if (below) time = 0; }   // 하한 아래는 하한 감점만
    return { index: k, match_no: r.primary_match_no, total: text + num + prior + time + ac, ac: Math.round(ac * 100) / 100, base: prior + time, text: Math.round(text * 100) / 100, num, prior: Math.round(prior * 100) / 100, time: Math.round(time * 100) / 100 };
  }).sort((a, b) => b.total - a.total);
  const textEvidence = scores.some(x => x.text >= INFER.MIN_TEXT || x.num > 0) || acClear;
  // 안내 구간 개수: 지금 경기 시작 10초 뒤 ~ 부저 3초 전 사이 안내가 n번 → 그동안 n경기가 출발 대기 (n-1 경기를 놓침)
  let annCount = null;
  if (elapsed != null && Array.isArray(o.voiceSegments)) {
    // 20초 안에 붙은 구간은 한 번의 안내로 센다 (안내 뒤 이어지는 응원·선수 소개 등 — 경기 사이 안내는 최소 1분 간격)
    const vs = o.voiceSegments.filter(v => v.start > o.curStartedAtMs + 10000 && v.end < o.buzzerAtMs - 3000).sort((a, b) => a.start - b.start);
    annCount = 0;
    let lastEnd = -Infinity;
    for (const v of vs) { if (v.start - lastEnd > 20000) annCount++; lastEnd = Math.max(lastEnd, v.end); }
    if (annCount >= 2) {
      const k = Math.min(reach, next + annCount - 1);
      const bonus = textEvidence ? INFER.ANN_COUNT_BONUS_TEXT : INFER.ANN_COUNT_BONUS;
      for (const sc of scores) if (sc.index === k) { sc.total += bonus; sc.base = (sc.base || 0) + bonus; sc.ann = bonus; }
      scores.sort((a, b) => b.total - a.total);
    }
  }
  const best = scores[0], second = scores[1];
  const evidence = best && (best.text >= INFER.MIN_TEXT || best.num > 0 || (acClear && best.ac === 0));
  const res = { reach, elapsed, ratio, ann, annCount, scores, floor, floorWhy: fl };
  const floorTxt = floor > next ? ` · 최소 ${floor - next}경기 지남(${[fl.heard ? `넘기지 않은 부저 ${fl.heard}번` : "", fl.byTime ? `못 들은 ${Math.round(fl.unheardSec / 60)}분` : ""].filter(Boolean).join(" · ")})` : "";
  if (!best || !evidence) {
    // 안내가 없으면 시간으로만: 다음 경기부터 갈 수 있는 끝까지 중 '건너뛰기 비용 + 시간 맞음'이 가장 좋은 경기
    // 하한(최소한 여기까지는 왔다)부터 센다
    // (12-20 16:55 경남 167-1 → 168-1 오판: '다 들었는데 부저 없음 + 안내 목소리 2번'에 건너뛰기 감점을 지웠더니 경기 중 함성 한 번에 1경기 건너뜀
    //  → 다 들었으면 부저를 놓쳤을 가능성이 오히려 낮다. 목소리 횟수 가산은 예전처럼 건너뛰기 감점보다 작게 둔다)
    const byTime = scores.filter(s => s.index >= floor).map(s => ({ ...s, base: s.time - (s.index - floor) * INFER.NOTEXT_SKIP_COST + (fullyHeard ? 0 : (s.ann || 0)) })).sort((a, b) => b.base - a.base)[0];
    const pick = byTime ? byTime.index : floor;
    return { ...res, index: pick, confident: false, why: pick > next
      ? `안내 글 없음 · 지난 ${Math.round(elapsed)}초${annCount >= 2 ? ` · 안내 목소리 ${annCount}번` : ""}${floorTxt} → ${pick - next}경기 건너뜀` : "안내 못 찾음 (순서대로)" };
  }
  if (second && best.total - second.total < INFER.MARGIN) {
    // 비슷한 후보끼리면 순서상 가까운 쪽 (다음 경기가 그 안에 있으면 다음 경기)
    const tie = scores.filter(s => best.total - s.total < INFER.MARGIN).map(s => s.index);
    const pick = tie.includes(floor) ? floor : Math.min(...tie.filter(i => i >= floor).concat([floor]));
    return { ...res, index: pick, confident: false, why: `안내가 여러 경기와 비슷함 (${tie.map(i => byIdx.get(i).primary_match_no).join("·")})${floorTxt} → ${byIdx.get(pick) ? byIdx.get(pick).primary_match_no : pick}` };
  }
  return { ...res, index: best.index, confident: true, why: `안내 비슷함 ${Math.round(best.text * 100)}%${best.num ? ` · 번호/조 ${best.num > 0 ? "맞음" : "다름"}` : ""}${best.index > next ? ` · ${best.index - next}경기 건너뜀(시간상 ${reach - next}경기까지 가능)` : ""}${floorTxt}` };
}
