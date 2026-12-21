// ==========================================================================
// 부저 지문 (여러 번 알려 준 부저에서 공통 특징을 모아 만든 판별기)
//
// 지금까지의 [방금 소리가 부저]는 '최근 6초에서 한두 음'을 골라 앞의 것을 덮어썼다.
//   · 한 번 잘못 배우면(목소리·함성) 다음에 다시 누를 때까지 엉뚱한 소리로 넘긴다.
//   · 기준(중앙값의 18배)이 고정이라 마이크가 멀거나 울림이 크면 부저가 기준을 못 넘는다.
// 이 모듈은 알려 준 부저마다 '예시'(칸별 고른 음 점수 · 부저 동안의 칸별 세기 · 길이)를 남겨 두고,
// 예시들에 공통으로 나오는 음만 부저 음으로 삼는다. 기준은 예시에서 잰 세기에 맞춰 정한다.
//   · 목소리는 예시마다 음 높이가 달라 공통 음이 되지 못한다 (예시 3개 중 2개 이상에 나와야 함).
//   · 부저의 배음(2배·3배 음)도 늘 함께 나오므로 저절로 지문에 들어간다 → 한 음짜리 부저도 덜 헷갈린다.
//   · 세기 기준 = 예시에서 잰 그 음 세기의 아래쪽(25%) − 여유. 멀리서 작게 들리면 예시도 작게 잡혀 기준이 낮아진다.
//
// 순수 계산이라 브라우저(live-audio-assist.js)와 시험대(swimmers-audio-lab/audio-lab)가 같은 코드를 쓴다.
// 프레임 입력은 createBuzzerDetector 의 hist 와 같다: { t(ms), rel: 400~2500Hz 칸별 '중앙값 대비 배수', plo }
// ==========================================================================

export const BZM = {
  ON_DB: 25,              // 예시 찾기: 칸 세기가 중앙값보다 25dB(18배) 넘는 프레임이 이어진 묶음
  GAP_FRAMES: 2,
  RUN_MIN_SEC: 0.3, RUN_MAX_SEC: 3.5,
  STEADY_HZ: 4,           // 고른 음: 가운데 주파수 ±4Hz 안
  MIN_STEADY: 0.5,
  TONE_MIN_SCORE: 0.4,    // 예시 안에서 부저 음 후보 = 가장 좋은 묶음 점수의 40% 이상
  TONE_MIN_DB: 12,        //   그리고 부저 동안 세기가 12dB 이상인 봉우리
  MAX_TONES: 4,
  NEED_SHARE: 0.75,       // 음이 4개면 3개 이상 함께 울려야
  AGREE_SHARE: 0.6,       // 지문 음 = 예시의 60% 이상(예시 1개면 그 하나)에 나온 음 (경남 노트북: 891Hz 가 4개 중 2개에만 나와 두 음 조건이 짧은 부저를 놓침)
  THR_MARGIN_DB: 6,       // 기준 = 예시 세기 아래쪽 25% − 6dB (부산 시험: 8dB 는 헛감지↑, 4dB 는 놓침↑)
  THR_MIN_DB: 9, THR_MAX_DB: 26,
  SINGLE_LOCAL_BINS: 4,   // 한 음 지문: 그 음이 ±4칸(±47Hz) 안에서 가장 센 음이어야 (±12칸이면 부저의 다른 음 890Hz 가 더 셀 때 1020Hz 지문이 안 걸림)
  SINGLE_STEADY: 0.6,     //   그리고 소리 동안 60% 이상 프레임이 ±4Hz 안
  MULTI_STEADY: 0.4,      // 여러 음 지문: 첫 음이 40% 이상 프레임에서 ±4Hz 안
  DUR_HARD_MIN: 0.2, DUR_MIN_FLOOR: 0.45, DUR_MIN_SHARE: 0.5,   // 최소 길이 = max(0.45초, 예시 길이 가운데 값 × 0.5) — 부산: 헛감지 대부분이 0.34~0.5초
  DUR_MAX_FLOOR: 2.5, DUR_MAX_SHARE: 1.6, DUR_MAX_PAD: 0.6,
  MAX_EXAMPLES: 12
};

const toDb = r => 20 * Math.log10(r + 1e-9);
const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const quantile = (a, q) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))] : 0; };

/** 봉우리 칸 m 근처의 보간 주파수 */
function interpHz(row, m, plo, binHz) {
  const a = row[m - 1], b = row[m], c = row[m + 1], den = a - 2 * b + c;
  const p = Math.abs(den) > 1e-9 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
  return (plo + m + p) * binHz;
}

/**
 * 부저 직후에 누른 시각 앞의 프레임들(약 6초) → 예시 하나.
 *   { s: 칸별 고른 음 점수(0~100), lv: 가장 좋은 묶음 동안의 칸별 세기(dB), dur, hz, plo, n, binHz } 또는 { error }
 */
export function exampleFromFrames(frames, binHz) {
  const K = frames.length;
  if (K < 4) return { error: "들은 소리가 너무 적습니다." };
  const n = frames[0].rel.length, plo = frames[0].plo;
  const frameSec = (frames[K - 1].t - frames[0].t) / 1000 / Math.max(1, K - 1);
  const db = frames.map(f => Float32Array.from(f.rel, toDb));
  const score = new Float32Array(n), lvOwn = new Float32Array(n);
  let best = null;
  for (let j = 2; j < n - 2; j++) {
    let start = -1, last = -1, gap = 0;
    const close = () => {
      const len = last - start + 1, dur = len * frameSec;
      start = -1; gap = 0;
      if (dur < BZM.RUN_MIN_SEC || dur > BZM.RUN_MAX_SEC) return;
      const k0 = last - len + 1, fs = [];
      let own = 0;
      for (let k = k0; k <= last; k++) {
        const r = db[k];
        let m = j;
        if (r[j - 1] > r[m]) m = j - 1;
        if (r[j + 1] > r[m]) m = j + 1;
        if (m === j) own++;
        if (r[m] > BZM.ON_DB) fs.push(interpHz(r, m, plo, binHz));
      }
      // 옆 칸이 더 센 프레임이 많으면 이 칸은 봉우리 옆자리 → 점수를 주지 않는다 (봉우리 칸에만 점수)
      if (!fs.length || own * 2 < len) return;
      const mid = median(fs), steady = fs.filter(f => Math.abs(f - mid) <= BZM.STEADY_HZ).length / fs.length;
      if (steady < BZM.MIN_STEADY) return;
      const sc = Math.min(dur, 2) * Math.pow(steady, 4);
      if (sc > score[j]) {
        score[j] = sc;
        const lvs = [];
        for (let k = k0; k <= last; k++) lvs.push(db[k][j]);
        lvOwn[j] = median(lvs);
      }
      if (!best || sc > best.sc) best = { sc, j, k0, k1: last, dur, hz: mid };
    };
    for (let k = 0; k < K; k++) {
      const v = Math.max(db[k][j - 1], db[k][j], db[k][j + 1]);
      if (v > BZM.ON_DB) { if (start < 0) start = k; last = k; gap = 0; }
      else if (start >= 0 && ++gap > BZM.GAP_FRAMES) close();
    }
    if (start >= 0) close();
  }
  if (!best) return { error: "최근 소리에서 부저처럼 고른 음을 찾지 못했습니다." };
  return {
    s: Array.from(score, x => Math.round(100 * x / best.sc)),
    lv: Array.from(lvOwn, x => Math.round(x)),
    dur: Math.round(best.dur * 100) / 100, hz: Math.round(best.hz * 10) / 10, plo, n, binHz,
    at: Math.round(frames[best.k0].t - frameSec * 1000)     // 찾은 부저가 시작된 시각(ms)
  };
}

/**
 * 예시들 → 지문. 예시마다 칸 묶음이 같아야 한다(같은 마이크·같은 표본율).
 *   칸별 '고른 음 점수'(예시 안 최고점 대비)를 예시들끼리 평균 → 모든 예시에 늘 나오는 음이 높다.
 *   목소리·함성은 예시마다 음 높이가 달라 평균이 낮다. 예시 1개면 그 예시의 가장 고른 음(+함께 울린 음).
 *   { tones: [{ j, hz, thrDb, lvDb, share }], need, dmin, dmax, plo, binHz, n, examples }
 */
export function buildModel(examples) {
  const ex = (examples || []).filter(e => e && e.s && e.n);
  if (!ex.length) return null;
  const { n, plo, binHz } = ex[ex.length - 1];
  const same = ex.filter(e => e.n === n && e.plo === plo && Math.abs(e.binHz - binHz) < 1e-6);
  const E = same.length;
  const A = new Float32Array(n), present = new Float32Array(n);
  for (const e of same) for (let j = 1; j < n - 1; j++) {
    const v = Math.min(1, (0.5 * e.s[j - 1] + e.s[j] + 0.5 * e.s[j + 1]) / 100);   // ±1칸을 가운데 무겁게 (예시마다 봉우리 칸이 한 칸씩 흔들림)
    A[j] += v / E;
    if (v >= BZM.TONE_MIN_SCORE) present[j] += 1 / E;
  }
  const cand = [];
  for (let j = 2; j < n - 2; j++) if (A[j] > 0 && A[j] >= A[j - 1] && A[j] >= A[j + 1]) cand.push({ j, a: A[j] });
  cand.sort((x, y) => y.a - x.a);
  if (!cand.length) return null;
  const top = cand[0].a, tones = [];
  for (const c of cand) {
    if (c.a < top * 0.5 || present[c.j] < Math.min(BZM.AGREE_SHARE, 1)) break;
    // 봉우리 자리 다듬기: ±1칸 안에서 예시들의 평균 세기가 가장 큰 칸
    let jj = c.j, bestLv = -Infinity;
    for (let j = Math.max(1, c.j - 1); j <= Math.min(n - 2, c.j + 1); j++) {
      const m = same.reduce((acc, e) => acc + e.lv[j], 0) / E;
      if (m > bestLv) { bestLv = m; jj = j; }
    }
    c.j = jj;
    if (tones.some(t => Math.abs(t.j - c.j) <= 4)) continue;
    // 세기 기준: 예시마다 그 칸(±1)이 고르게 울린 동안의 세기 → 아래쪽 25% − 여유
    const lvs = same.map(e => Math.max(e.lv[c.j - 1], e.lv[c.j], e.lv[c.j + 1])).filter(x => x > 0);
    const thrDb = Math.max(BZM.THR_MIN_DB, Math.min(BZM.THR_MAX_DB, quantile(lvs, 0.25) - BZM.THR_MARGIN_DB));
    tones.push({ j: c.j, hz: Math.round((plo + c.j) * binHz * 10) / 10, thrDb, lvDb: Math.round(median(lvs)), share: Math.round(present[c.j] * 100) });
    if (tones.length >= BZM.MAX_TONES) break;
  }
  if (!tones.length) return null;
  const durs = same.map(e => e.dur);
  return {
    tones, need: tones.length <= 3 ? tones.length : Math.ceil(tones.length * BZM.NEED_SHARE),
    // 최소 길이: 예시 가운데 값 × 0.5 와 0.45초 중 큰 값 (0.3초대 헛감지 거름) — 단, 예시들보다 길게 잡지는 않는다
    //   (경남 노트북 마이크 시험: 부저가 0.43초만 기준을 넘어 0.45초 기준에 버려졌다 → 예시 길이 가운데 값의 60%까지 낮춤. 여러 음 지문은 음들이 함께 넘는 길이가 예시보다 짧다)
    dmin: Math.max(BZM.DUR_HARD_MIN, Math.min(Math.max(BZM.DUR_MIN_FLOOR, median(durs) * BZM.DUR_MIN_SHARE), median(durs) * 0.6)),
    dmax: Math.max(BZM.DUR_MAX_FLOOR, Math.max(...durs) * BZM.DUR_MAX_SHARE + BZM.DUR_MAX_PAD),
    plo, binHz, n, examples: same.length
  };
}

/**
 * 프레임 하나가 지문에 맞는가. rel = 400~2500Hz 칸별 배수(createBuzzerDetector hist 와 같음)
 *   { on, r(맞은 음들의 평균 배수), hz(첫 음 보간 주파수) }
 */
export function modelFrame(model, rel) {
  let hit = 0, sum = 0;
  const lv = model.tones.map(t => {
    let m = t.j;
    if (rel[t.j - 1] > rel[m]) m = t.j - 1;
    if (rel[t.j + 1] > rel[m]) m = t.j + 1;
    const d = toDb(rel[m]);
    if (d > t.thrDb) { hit++; sum += rel[m]; }
    return { m, d };
  });
  let on = hit >= model.need;
  const t0 = model.tones[0];
  const row = Array.from({ length: 3 }, (_, i) => toDb(rel[lv[0].m - 1 + i] || 1e-9));
  const hz = interpHz(row, 1, model.plo + lv[0].m - 1, model.binHz);
  if (on && model.tones.length === 1) {
    // 한 음 지문: 그 음이 둘레(±12칸)에서 가장 센 음이어야 (목소리·함성의 넓은 소리에 묻힌 경우 거름)
    const lo = Math.max(0, t0.j - BZM.SINGLE_LOCAL_BINS), hi = Math.min(rel.length - 1, t0.j + BZM.SINGLE_LOCAL_BINS);
    for (let j = lo; j <= hi; j++) if (Math.abs(j - lv[0].m) > 1 && rel[j] > rel[lv[0].m]) { on = false; break; }
  }
  return { on, r: hit ? sum / hit : 0, hz };
}

/**
 * 지문 감지기: push 마다 { at, dur, kind: "learned", hz, spread, ratio } 또는 null (createBuzzerDetector 와 같은 모양)
 * 프레임 입력은 { t, rel } (createBuzzerDetector 가 만든 hist 한 줄)
 */
export function createModelDetector(model, { refractoryMs = 8000, onDebug = null } = {}) {
  const d = { tone: null, lastAt: -Infinity };
  function push(h, frameSec) {
    const f = modelFrame(model, h.rel);
    if (f.on) {
      if (!d.tone) d.tone = { start: h.t - frameSec * 1000, gap: 0, n: 0, maxR: 0, hz: [] };
      const t = d.tone;
      t.gap = 0; t.n++; t.maxR = Math.max(t.maxR, f.r); t.hz.push(f.hz);
      return null;
    }
    if (!d.tone) return null;
    if (++d.tone.gap <= BZM.GAP_FRAMES) return null;
    const t = d.tone;
    d.tone = null;
    const dur = (h.t - t.start) / 1000 - t.gap * frameSec;
    const mid = median(t.hz), steady = t.hz.filter(x => Math.abs(x - mid) <= BZM.STEADY_HZ).length / t.hz.length;
    let why = null;
    if (dur < model.dmin) why = `버림: 너무 짧음(${model.dmin.toFixed(2)}초 미만)`;
    else if (dur > model.dmax) why = `버림: 너무 김(${model.dmax.toFixed(2)}초 초과)`;
    else if (steady < (model.tones.length === 1 ? BZM.SINGLE_STEADY : BZM.MULTI_STEADY)) why = "버림: 음 높이가 흔들림";
    else if (t.start - d.lastAt <= refractoryMs) why = "버림: 직전 부저 8초 안";
    if (onDebug) try { onDebug({ type: "tone-end", kind: "model", start: t.start, dur: Math.round(dur * 100) / 100, frames: t.n, hz: Math.round(mid), steadyPct: Math.round(steady * 100), maxRatio: Math.round(t.maxR), outcome: why || "감지: 부저 지문" }); } catch (e) {}
    if (why) return null;
    d.lastAt = t.start;
    return { at: t.start, dur, kind: "learned", hz: mid, spread: Math.max(...t.hz) - Math.min(...t.hz), ratio: t.maxR };
  }
  return {
    push, model,
    get inTone() { return Boolean(d.tone); },
    mark(atMs) { d.lastAt = Math.max(d.lastAt, atMs); },
    reset() { d.tone = null; }
  };
}

/** 사람이 읽을 지문 설명 */
export function describeModel(m) {
  if (!m) return "지문 없음";
  return `${m.tones.map(t => `${Math.round(t.hz)}Hz`).join("+")} (예시 ${m.examples}개 · ${m.need}/${m.tones.length}음 · ${m.dmin.toFixed(2)}~${m.dmax.toFixed(1)}초)`;
}
