// ==========================================================================
// 부저 감지 시험대 — 녹음 한 개(16kHz mono wav)에 브라우저 감지기를 그대로 돌려 맞게 잡음 · 놓침 · 헛감지를 센다.
//
// 브라우저와 같게: 16kHz 녹음을 48kHz 로 늘려 AnalyserNode(fftSize 4096, Blackman, smoothing 0)와 같은
// dB 스펙트럼을 4096 표본(85ms)마다 만든다 → live-audio-assist.js 의 createBuzzerDetector 와
// buzzer-model.js 의 지문 감지기에 같은 프레임을 넣는다.
//
// 사람이 [방금 소리가 부저]를 누른 것처럼: 정답 부저 시각 + 2초에 누른 것으로 보고
//   · 현재 방식: 그 앞 6초에서 learn() (앞의 것을 덮어씀)
//   · 지문 방식: 누른 부저마다 예시를 쌓아 buildModel()
// 시험 구간은 학습에 쓴 앞쪽 부저(기본 20개) 뒤부터라 모든 방식이 같은 부저를 놓고 겨룬다.
//
// 조건(--cond): clean(녹음 그대로) · far(부저를 -12dB 줄이고 다른 때 소리를 그대로 섞음 = 멀리 있는 휴대폰)
//               · reverb(울림 RT60 1.8초를 더하고 far 와 같이 섞음 = 실내 수영장)
//
// 사용 (저장소 루트):
//   node tools/audio-lab/buzzer_eval.mjs --wav recordings/busan-2026/busan-2026-fOmKYOjN2rg_16k.wav \
//     --truth recordings/busan-2026/reconciled.json --beeps recordings/busan-2026/work/beeps_890_1023.json \
//     --cond clean --out recordings/audio-lab/buzzer_clean.json
//   정답(--truth): reconcile.py 의 reconciled.json 에서 source "출발음"(전광판 결과로 확인된 출발) 또는
//                  tools/audio-lab/dataset.mjs 가 만든 {"buzzers":[초,...]} 파일
// ==========================================================================
import { openSync, readSync, readFileSync, writeFileSync, mkdirSync, fstatSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..", "..");
const { createBuzzerDetector, frameFeatures, BUZZER } = await import(pathToFileURL(path.join(ROOT, "live-audio-assist.js")).href);
const { exampleFromFrames, buildModel, createModelDetector, describeModel, BZM } = await import(pathToFileURL(path.join(ROOT, "buzzer-model.js")).href);

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const WAV = arg("--wav");
const COND = arg("--cond", "clean");
const N_TRAIN = Number(arg("--train", 20));
const OUT = arg("--out");
const LIMIT_SEC = Number(arg("--limit", 0));     // 시험용: 앞 몇 초만
for (const kv of (arg("--bzm", "") || "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); BZM[k] = Number(v); }   // 예: --bzm ON_DB=18

// ---- 정답 ----
function loadTruth(file) {
  const j = JSON.parse(readFileSync(file, "utf8"));
  if (Array.isArray(j.buzzers)) return j.buzzers.map(Number).sort((a, b) => a - b);
  return j.races.filter(r => r.source === "출발음" && r.start_sec != null).map(r => r.start_sec).sort((a, b) => a - b);
}
const truth = loadTruth(arg("--truth"));
const otherBeeps = arg("--beeps") ? JSON.parse(readFileSync(arg("--beeps"), "utf8")).map(Number) : [];

// ---- wav 읽기 (16bit mono) ----
const fd = openSync(WAV, "r");
const head = Buffer.alloc(4096);
readSync(fd, head, 0, 4096, 0);
let pos = 12, SR = 16000, dataOff = 44, dataLen = 0;
while (pos < 4088) {
  const id = head.toString("ascii", pos, pos + 4), sz = head.readUInt32LE(pos + 4);
  if (id === "fmt ") SR = head.readUInt32LE(pos + 12);
  if (id === "data") { dataOff = pos + 8; dataLen = sz || (fstatSync(fd).size - dataOff); break; }
  pos += 8 + sz;
}
const TOTAL = Math.floor(Math.min(dataLen, fstatSync(fd).size - dataOff) / 2);
const TOTAL_SEC = LIMIT_SEC || TOTAL / SR;
function readRaw(s0, n) {           // s0 은 표본 위치 (넘치면 처음으로 돌아감)
  const out = new Float32Array(n);
  let done = 0;
  while (done < n) {
    const p = ((s0 + done) % TOTAL + TOTAL) % TOTAL, m = Math.min(n - done, TOTAL - p);
    const buf = Buffer.alloc(m * 2);
    readSync(fd, buf, 0, m * 2, dataOff + p * 2);
    for (let i = 0; i < m; i++) out[done + i] = buf.readInt16LE(i * 2) / 32768;
    done += m;
  }
  return out;
}

// ---- 조건 ----
const FAR_GAIN = Math.pow(10, -12 / 20);
const MIX_SHIFT = Math.round(1234.5 * SR);     // 섞을 '다른 때 소리' (20분 34.5초 뒤)
function makeReverb(rt60 = 1.8) {
  const combD = [565, 587, 541, 516].map(d => Math.round(d * SR / 16000) * 3);   // 약 100ms 안팎
  const combs = combD.map(d => ({ d, g: Math.pow(10, -3 * d / (rt60 * SR)), buf: new Float32Array(d), i: 0 }));
  const aps = [82, 202].map(d => ({ d, g: 0.5, buf: new Float32Array(d), i: 0 }));
  const norm = combs.map(c => Math.sqrt(1 - c.g * c.g));
  return x => {
    let s = 0;
    combs.forEach((c, k) => { const y = c.buf[c.i]; c.buf[c.i] = x + c.g * y; c.i = (c.i + 1) % c.d; s += y * norm[k]; });
    s /= 2;
    for (const a of aps) { const b = a.buf[a.i]; const y = -a.g * s + b; a.buf[a.i] = s + a.g * y; a.i = (a.i + 1) % a.d; s = y; }
    return 0.35 * x + s;
  };
}
function makeSource(cond, s0) {     // s0 부터 차례로 읽는 16kHz 소리 (조건 적용)
  let p = s0;
  const rev = cond === "reverb" ? makeReverb() : null;
  return n => {
    const x = readRaw(p, n);
    if (cond === "far" || cond === "reverb") {
      const y = readRaw(p + MIX_SHIFT, n);
      for (let i = 0; i < n; i++) x[i] = (rev ? rev(x[i]) : x[i]) * FAR_GAIN + y[i];
    }
    p += n;
    return x;
  };
}

// ---- AnalyserNode 흉내 (48kHz, fftSize 4096) ----
const FS = 48000, N = 4096, BIN_HZ = FS / N, HALF = N / 2;
const win = Float32Array.from({ length: N }, (_, i) => 0.42 - 0.5 * Math.cos(2 * Math.PI * i / N) + 0.08 * Math.cos(4 * Math.PI * i / N));
const rev = new Uint16Array(N);
for (let i = 0, j = 0; i < N; i++) { rev[i] = j; let b = N >> 1; while (j & b) { j ^= b; b >>= 1; } j |= b; }
const cosT = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(-2 * Math.PI * i / N));
const sinT = Float64Array.from({ length: N / 2 }, (_, i) => Math.sin(-2 * Math.PI * i / N));
const re = new Float64Array(N), im = new Float64Array(N);
function spectrum(frame, out) {
  for (let i = 0; i < N; i++) { re[rev[i]] = frame[i] * win[i]; im[rev[i]] = 0; }
  for (let size = 2; size <= N; size <<= 1) {
    const h = size >> 1, step = N / size;
    for (let s = 0; s < N; s += size) for (let k = 0; k < h; k++) {
      const c = cosT[k * step], si = sinT[k * step], a = s + k, b = a + h;
      const tr = re[b] * c - im[b] * si, ti = re[b] * si + im[b] * c;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
  for (let k = 0; k < HALF; k++) out[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / N + 1e-20);
  return out;
}

/** [t0, t1) 초를 브라우저처럼 프레임으로: cb(db, tMs) — tMs 는 프레임 끝 시각 */
function frames(cond, t0, t1, cb) {
  const warm = cond === "reverb" ? 3 : 0;
  const src = makeSource(cond, Math.round((t0 - warm) * SR));
  const db = new Float32Array(HALF), frame = new Float32Array(N);
  const step = SR / FS;   // 16k 한 표본 = 48k 세 표본
  let carry = src(1)[0], acc = 0, fill = 0, t48 = 0;
  const startMs = (t0 - warm) * 1000;
  const CH = SR * 10;
  for (let s = 0; s < (t1 - t0 + warm) * SR; s += CH) {
    const x = src(CH);
    for (let i = 0; i < CH; i++) {
      const a = carry, b = x[i];
      for (; acc < 1; acc += step) {
        frame[fill++] = a + (b - a) * acc;
        t48++;
        if (fill === N) {
          fill = 0;
          const tMs = startMs + t48 / FS * 1000;
          if (tMs >= t0 * 1000) cb(spectrum(frame, db), tMs);
        }
      }
      acc -= 1; carry = b;
    }
  }
}
const FRAME_SEC = N / FS;

// ---- 학습 (사람이 부저 +2초에 누름) ----
const MARK_DELAY = 2.0;
const train = truth.slice(0, N_TRAIN);
const learned = [], examples = [];
for (const g of train) {
  const mark = g + MARK_DELAY;
  const det = createBuzzerDetector(BIN_HZ);
  const fr = [];
  frames(COND, mark - 8, mark, (db, t) => { det.push(db, t, FRAME_SEC); const f = frameFeatures(db, BIN_HZ); fr.push({ t, rel: f.rel, plo: f.plo }); });
  const r = det.learn(mark * 1000);
  learned.push(r.error ? null : r.tones);
  const ex = exampleFromFrames(fr.filter(f => f.t > (mark - 6) * 1000), BIN_HZ);
  examples.push(ex.error ? null : ex);
  console.log(`학습 ${g.toFixed(1)}초: 현재 방식 ${r.error ? "실패" : r.tones.map(Math.round).join("+") + "Hz"} · 예시 ${ex.error ? "실패" : ex.hz + "Hz " + ex.dur + "초"}`);
}

// ---- 시험할 감지기들 ----
const variants = [];
variants.push({ name: "현재·배우기 전(알리기만)", group: "generic", det: createBuzzerDetector(BIN_HZ), old: true });
learned.slice(0, 10).forEach((t, i) => variants.push({ name: `현재·${i + 1}번째 부저로 배움`, group: "cur1", tones: t, det: t ? createBuzzerDetector(BIN_HZ, t) : null, old: true }));
const addModel = (group, idxs) => {
  const m = buildModel(idxs.map(i => examples[i]).filter(Boolean));
  variants.push({ name: `지문·예시${idxs.length}(${idxs.map(i => i + 1).join(",")})`, group, model: m ? describeModel(m) : null, thr: m ? m.tones.map(t => t.thrDb) : null, det: m ? createModelDetector(m) : null });
};
for (let i = 0; i < 10; i++) addModel("model1", [i]);
for (let i = 0; i + 3 <= N_TRAIN; i += 3) addModel("model3", [i, i + 1, i + 2]);
for (let i = 0; i + 5 <= N_TRAIN; i += 5) addModel("model5", [i, i + 1, i + 2, i + 3, i + 4]);
for (const v of variants) v.events = [];

// ---- 시험 (학습에 쓴 부저 뒤부터 끝까지) ----
const testFrom = train[train.length - 1] + 10;
const t0 = Date.now();
let nf = 0;
frames(COND, testFrom, TOTAL_SEC, (db, t) => {
  const f = frameFeatures(db, BIN_HZ), h = { t, rel: f.rel };
  for (const v of variants) {
    if (!v.det) continue;
    const ev = v.old ? v.det.push(db, t, FRAME_SEC) : v.det.push(h, FRAME_SEC);
    if (ev) v.events.push({ at: ev.at / 1000, dur: ev.dur, hz: Math.round(ev.hz), kind: ev.kind });
  }
  if (++nf % 20000 === 0) console.log(`  ${(t / 1000 / 3600).toFixed(2)}시간 / ${(TOTAL_SEC / 3600).toFixed(2)} · ${((Date.now() - t0) / 1000).toFixed(0)}초`);
});

// ---- 채점 ----
const testTruth = truth.filter(g => g >= testFrom && g < TOTAL_SEC);
const others = [...otherBeeps, ...(COND === "far" || COND === "reverb" ? otherBeeps.map(b => b - MIX_SHIFT / SR) : [])];
function score(events) {
  const used = new Set();
  let tp = 0, other = 0, fp = 0;
  const fps = [], tpDur = [];
  for (const e of events) {
    const k = testTruth.findIndex((g, i) => !used.has(i) && e.at >= g - 1.0 && e.at <= g + 1.5);
    if (k >= 0) { used.add(k); tp++; tpDur.push(Math.round(e.dur * 100) / 100); continue; }
    if (others.some(b => Math.abs(e.at - b) < 2.5) || testTruth.some(g => Math.abs(e.at - g) < 8)) { other++; continue; }
    fp++; fps.push([Math.round(e.at), Math.round(e.dur * 100) / 100]);
  }
  return { tp, miss: testTruth.length - tp, fp, other, recall: tp / testTruth.length, fpPerHour: fp / ((TOTAL_SEC - testFrom) / 3600), fps: fps.slice(0, 40), tpDur };
}
const results = variants.map(v => ({ name: v.name, group: v.group, tones: v.tones, model: v.model, thr: v.thr, ok: Boolean(v.det), ...(v.det ? score(v.events) : {}) }));
const summary = {};
for (const g of ["generic", "cur1", "model1", "model3", "model5"]) {
  const rs = results.filter(r => r.group === g);
  const ok = rs.filter(r => r.ok);
  const mean = k => ok.reduce((s, r) => s + r[k], 0) / Math.max(1, ok.length);
  summary[g] = { runs: rs.length, failedToLearn: rs.length - ok.length, recall: mean("recall"), fp: mean("fp"), fpPerHour: mean("fpPerHour"),
    worstRecall: ok.length ? Math.min(...ok.map(r => r.recall)) : null, worstFp: ok.length ? Math.max(...ok.map(r => r.fp)) : null,
    // 배우기에 실패한 경우는 부저를 하나도 못 잡은 것으로 친 평균
    recallCountingFails: rs.reduce((s, r) => s + (r.ok ? r.recall : 0), 0) / Math.max(1, rs.length) };
}
console.log(`\n조건 ${COND} · 시험 부저 ${testTruth.length}개 · ${((TOTAL_SEC - testFrom) / 3600).toFixed(2)}시간 · ${((Date.now() - t0) / 1000).toFixed(0)}초 걸림`);
for (const [g, s] of Object.entries(summary)) console.log(`${g.padEnd(8)} 맞게 ${(s.recall * 100).toFixed(1)}% (최악 ${s.worstRecall == null ? "-" : (s.worstRecall * 100).toFixed(1)}%) · 헛감지 ${s.fp.toFixed(1)}번 (최악 ${s.worstFp}) · 못 배움 ${s.failedToLearn}/${s.runs}`);
for (const r of results) console.log(`  ${r.name.padEnd(28)} ${r.ok ? `맞게 ${r.tp} 놓침 ${r.miss} 헛감지 ${r.fp} 기타부저 ${r.other}` : "못 배움"} ${r.tones ? r.tones.map(Math.round).join("+") + "Hz" : r.model || ""}`);
if (OUT) {
  mkdirSync(path.dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ cond: COND, wav: path.basename(WAV), testFrom, testBuzzers: testTruth.length, hours: (TOTAL_SEC - testFrom) / 3600, summary, results }, null, 1));
}
