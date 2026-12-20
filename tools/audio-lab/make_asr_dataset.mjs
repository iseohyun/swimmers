// ==========================================================================
// 서버 whisper 학습(미세 조정)용 자료 만들기 — 대회 중 저장된 녹음에서 '안내 목소리 + 정답 문장' 짝을 뽑는다.
//
// 녹음(recordings/live-clips/<대회>/<날짜>/*.wav|json)마다
//   · 안내 목소리 구간: 라벨링 도구에서 사람이 표시한 음성 구간(truth.speech)이 있으면 그것, 없으면 소리 세기로 찾은 구간
//     (race-infer.js createVoiceTracker 와 같은 규칙, 부저 4~32초 전에 시작하는 가장 긴 것)
//   · 정답 문장: 라벨링 도구에서 고친 안내(truth.announce.text)가 있으면 그것, 없으면 그 녹음에 붙은 경기의 안내 문장
//     (race-infer.js spokenAnnouncement — "경기번호 일일구 다시 삼 남자 일반부 칠그룹 자유형 오십미터 결승")
// 을 dataset/<이름>.jsonl 로 쓴다: {"audio": 절대 경로, "start": 초, "end": 초, "text": 문장, "race": "119-3", "source": "auto|truth"}
//
// 주의: 자동으로 넘긴 녹음(kind auto)의 경기 라벨은 그때 앱이 고른 경기라 틀렸을 수 있다 → 라벨링 도구에서 '경기 맞음'(race_ok)을
// 확인한 것만 쓰려면 --verified. 경기 번호가 붙지 않은 녹음, 안내 구간을 못 찾은 녹음은 뺀다.
//
// 사용: node tools/audio-lab/make_asr_dataset.mjs --clips recordings/live-clips/gyeongnam-2026 --races recordings/live-clips/gyeongnam-2026/races.json
//        [--verified] [--out recordings/asr-dataset/gyeongnam-2026.jsonl]
// 학습 자체(작업 PC, torch + transformers 필요)는 README '서버 whisper 학습' 참고.
// ==========================================================================
import { readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { spokenAnnouncement, createVoiceTracker } = await import(pathToFileURL(path.join(ROOT, "race-infer.js")).href);
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const CLIPS = arg("--clips"), RACES = arg("--races"), VERIFIED = argv.includes("--verified");
const OUT = arg("--out", path.join(ROOT, "recordings", "asr-dataset", `${path.basename(CLIPS)}.jsonl`));

const races = JSON.parse(readFileSync(RACES, "utf8"));
const byNo = new Map(races.map(r => [r.primary_match_no, r]));
const files = [];
(function walk(d) { for (const e of readdirSync(d)) { const p = path.join(d, e); if (statSync(p).isDirectory()) walk(p); else if (e.endsWith(".json") && !e.startsWith("races")) files.push(p); } })(CLIPS);

function voiceRegion(wavPath, bz) {
  const b = readFileSync(wavPath);
  const pcm = new Int16Array(b.buffer, b.byteOffset + 44, (b.length - 44) >> 1);
  const v = createVoiceTracker(), sr = 16000, blk = 4096;
  const x = Float32Array.from(pcm, s => s / 32768);
  for (let i = 0; i + blk <= x.length; i += blk) v.push(x.subarray(i, i + blk), sr, (i + blk) / sr * 1000);
  const regs = v.segments.map(s => ({ start: s.start / 1000, end: s.end / 1000 })).filter(r => r.start >= bz - 32 && r.start <= bz - 4);
  return regs.sort((a, b) => (b.end - b.start) - (a.end - a.start))[0] || null;
}

const rows = [], skipped = { noRace: 0, notVerified: 0, noVoice: 0 };
for (const f of files) {
  const j = JSON.parse(readFileSync(f, "utf8"));
  const t = j.truth || null;
  const no = (t && t.announce && t.announce.match_no && t.announce.heat) ? `${t.announce.match_no}-${t.announce.heat}` : (j.race && j.race.match_no);
  const race = byNo.get(no);
  if (!race) { skipped.noRace++; continue; }
  if (VERIFIED && !(t && t.race_ok)) { skipped.notVerified++; continue; }
  const wav = f.replace(/\.json$/, ".wav");
  const sp = t && Array.isArray(t.speech) && t.speech.length ? t.speech.slice().sort((a, b) => (b.end - b.start) - (a.end - a.start))[0] : null;
  const reg = sp ? { start: sp.start, end: sp.end } : voiceRegion(wav, Number(j.buzzer_in_clip) || 45);
  if (!reg) { skipped.noVoice++; continue; }
  const text = (t && t.announce && t.announce.text) || spokenAnnouncement(race);
  rows.push({ audio: path.resolve(wav), start: Math.round(reg.start * 100) / 100, end: Math.round(reg.end * 100) / 100, text, race: no, source: t ? "truth" : (j.kind || "auto") });
}
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, rows.map(r => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
console.log(`${OUT}: ${rows.length}개 (뺀 것: 경기 없음 ${skipped.noRace} · 미확인 ${skipped.notVerified} · 안내 구간 없음 ${skipped.noVoice})`);
