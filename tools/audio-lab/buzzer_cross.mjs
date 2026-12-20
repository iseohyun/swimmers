// ==========================================================================
// 부저 지문을 다른 대회에 그대로 쓸 수 있나? — '기본 부저'(학습 없이 처음부터 쓰는 지문) 시험대
//
// 대회 A 녹음의 부저로 예시를 만들어 지문(buzzer-model.js buildModel)을 짓고, 대회 B 녹음에 그 지문 감지기를 돌려
//   맞게 잡음(부저 -1~+1.5초) · 놓침 · 헛감지(나머지 구간, 시간당)를 센다. 같은 대회 안(앞 절반 학습 → 뒤 절반 시험)도 함께 잰다.
// 녹음: recordings/lab-clips/<대회>/*.wav|json (buzzer_source "출발음"만) · recordings/live-clips/<대회>/<날짜>/*.wav|json
// 브라우저와 같은 프레임: 16kHz → 48kHz 선형 보간, fftSize 4096 Blackman (buzzer_eval.mjs 와 같음)
//
// 사용: node tools/audio-lab/buzzer_cross.mjs --a recordings/lab-clips/busan-2026 --b recordings/live-clips/gyeongnam-2026 [--max 60]
//        [--write-default buzzer-default.js]   (A+B 예시로 기본 지문을 만들어 파일로 씀)
// ==========================================================================
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { frameFeatures } = await import(pathToFileURL(path.join(ROOT, "live-audio-assist.js")).href);
const { exampleFromFrames, buildModel, createModelDetector, describeModel, BZM } = await import(pathToFileURL(path.join(ROOT, "buzzer-model.js")).href);
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const MAX = Number(arg("--max", 60));

// ---- AnalyserNode 흉내 ----
const FS = 48000, N = 4096, BIN_HZ = FS / N, HALF = N / 2, FRAME_SEC = N / FS;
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
/** wav 하나 → 프레임 [{t(ms, 녹음 시작부터), rel, plo}] */
function clipFrames(wav) {
  const b = readFileSync(wav);
  let pos = 12, off = 44, len = b.length - 44;
  while (pos < Math.min(b.length - 8, 4096)) { const id = b.toString("ascii", pos, pos + 4), sz = b.readUInt32LE(pos + 4); if (id === "data") { off = pos + 8; len = Math.min(sz || 1e12, b.length - off); break; } pos += 8 + sz; }
  const n16 = len >> 1, x = new Float32Array(n16);
  for (let i = 0; i < n16; i++) x[i] = b.readInt16LE(off + i * 2) / 32768;
  const out = [], frame = new Float32Array(N), db = new Float32Array(HALF);
  let fill = 0, t48 = 0;
  for (let i = 0; i + 1 < n16; i++) for (let k = 0; k < 3; k++) {
    frame[fill++] = x[i] + (x[i + 1] - x[i]) * k / 3; t48++;
    if (fill === N) { fill = 0; const f = frameFeatures(spectrum(frame, db), BIN_HZ); out.push({ t: t48 / FS * 1000, rel: f.rel, plo: f.plo }); }
  }
  return out;
}
function listClips(dir) {
  const out = [];
  (function walk(d) { for (const e of readdirSync(d)) { const p = path.join(d, e); if (statSync(p).isDirectory()) walk(p); else if (e.endsWith(".json") && !e.startsWith("races")) out.push(p); } })(dir);
  return out.map(f => ({ f, j: JSON.parse(readFileSync(f, "utf8")) }))
    .filter(c => Number(c.j.buzzer_in_clip) >= 8 && (!c.j.buzzer_source || c.j.buzzer_source === "출발음"))
    .map(c => ({ wav: c.f.replace(/\.json$/, ".wav"), bz: Number(c.j.truth && c.j.truth.buzzer && c.j.truth.buzzer.start != null ? c.j.truth.buzzer.start : c.j.buzzer_in_clip), name: path.basename(c.f, ".json") }))
    .slice(0, MAX);
}
function load(dir) {
  const clips = listClips(dir);
  for (const c of clips) {
    c.frames = clipFrames(c.wav);
    const mark = (c.bz + 2) * 1000;   // 사람이 부저 2초 뒤 [방금 소리가 부저]를 누른 것처럼
    const ex = exampleFromFrames(c.frames.filter(f => f.t > mark - 6000 && f.t <= mark), BIN_HZ);
    c.ex = ex.error ? null : ex;
  }
  console.log(`${dir}: 녹음 ${clips.length}개 · 예시 ${clips.filter(c => c.ex).length}개`);
  return clips;
}
function test(model, clips) {
  let tp = 0, fp = 0, sec = 0;
  for (const c of clips) {
    const d = createModelDetector(model);
    let hit = false;
    for (const f of c.frames) {
      const ev = d.push({ t: f.t, rel: f.rel }, FRAME_SEC);
      if (!ev) continue;
      const at = ev.at / 1000;
      if (at >= c.bz - 1 && at <= c.bz + 1.5) { if (!hit) tp++; hit = true; } else fp++;
    }
    sec += c.frames.length * FRAME_SEC;
  }
  return { n: clips.length, tp, recall: tp / clips.length, fp, fpPerHour: fp / (sec / 3600) };
}
const pct = x => `${(x * 100).toFixed(0)}%`;
const show = (name, m, clips) => { const r = test(m, clips); console.log(`${name.padEnd(34)} 맞게 ${r.tp}/${r.n} (${pct(r.recall)}) · 헛감지 ${r.fp}번 (시간당 ${r.fpPerHour.toFixed(1)}) · 지문 ${describeModel(m)}`); return r; };

const A = load(arg("--a")), B = load(arg("--b"));
const exs = cs => cs.filter(c => c.ex).map(c => c.ex);
// 같은 대회 안: 앞 12개 예시 → 뒤 절반
const half = cs => cs.slice(Math.floor(cs.length / 2));
for (const [nm, cs] of [["A", A], ["B", B]]) {
  const m = buildModel(exs(cs.slice(0, Math.floor(cs.length / 2))).slice(-BZM.MAX_EXAMPLES));
  if (m) show(`${nm} 안: 자기 대회 예시로 → 뒤 절반`, m, half(cs));
}
// 다른 대회로
const mA = buildModel(exs(A).slice(-BZM.MAX_EXAMPLES)), mB = buildModel(exs(B).slice(-BZM.MAX_EXAMPLES));
if (mA) show("A 지문 → B 전체", mA, B);
if (mB) show("B 지문 → A 전체", mB, A);
// 두 대회 섞은 지문
const mix = [...exs(A).slice(0, 6), ...exs(B).slice(0, 6)];
const mAB = buildModel(mix);
if (mAB) { show("A+B 섞은 지문 → A 뒤 절반", mAB, half(A)); show("A+B 섞은 지문 → B 뒤 절반", mAB, half(B)); }
if (arg("--write-default") && mAB) {
  const ex = mix.map(e => ({ ...e, kind: "default" }));
  writeFileSync(path.join(ROOT, arg("--write-default")), `// 기본 부저 지문 예시 (tools/audio-lab/buzzer_cross.mjs --write-default 가 만듦 · ${new Date().toISOString().slice(0, 10)})\n` +
    `// 부산 2026·경남 2026 부저(약 890Hz + 1020Hz)에서 6개씩 — 학습도 공유도 없을 때 이 예시로 지문을 만든다 (buzzer-teacher.js)\n` +
    `export const DEFAULT_BUZZER_EXAMPLES = ${JSON.stringify(ex)};\n`);
  console.log(`기본 지문 예시 ${ex.length}개를 ${arg("--write-default")} 에 썼습니다: ${describeModel(mAB)}`);
}
