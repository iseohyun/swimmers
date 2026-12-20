// ==========================================================================
// 작업 PC whisper 일꾼 벤치마크 — 휴대폰이 안내를 연속 N번 못 확인해 서버로 보낼 때, 서버가 믿을 만한가?
//
// recordings/live-clips/<대회>/<날짜>/*.wav|json (대회 중 저장된 부저 전 45초 녹음 + 그때 경기 라벨)을
// tools/live-asr-worker/asr_server.py 에 일꾼과 똑같이 넣고(후보 안내 문장 = 정답 앞 1경기 ~ 뒤 3경기),
//   · 걸린 시간 (한 건마다, 모델 불러오기 제외)
//   · 맞춰 보기 1등 = 정답 경기인가, 정답이 몇 등인가, 1등과 2등 차이(ACOUSTIC_MIN_GAP 을 넘었나)
//   · 받아 적은 글이 남았나(환각·프롬프트 따라 쓰기 거른 뒤)
// 를 센다. Firestore 왕복(올리기·내려받기)은 재지 않는다 — 노트북 패널 로그의 'whisper 확인 요청 → 보정' 시각으로 본다.
//
// 사용 (작업 PC, 저장소 루트):
//   node tools/audio-lab/worker_bench.mjs --clips recordings/live-clips/gyeongnam-2026/2026-12-20 \
//     --races recordings/live-clips/gyeongnam-2026/races.json [--python <python.exe>] [--model large-v3] [--out bench.json]
// 학습시킨 모델을 비교할 때는 --model 에 그 모델 폴더를 준다 (같은 녹음으로 전·후 비교).
// ==========================================================================
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import readline from "node:readline";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { spokenAnnouncement, INFER } = await import(pathToFileURL(path.join(ROOT, "race-infer.js")).href);
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const CLIPS = arg("--clips"), RACES = arg("--races");
const PY = arg("--python", "python"), MODEL = arg("--model", "large-v3"), OUT = arg("--out");

const races = JSON.parse(readFileSync(RACES, "utf8"));
const byNo = new Map(races.map(r => [r.primary_match_no, r]));
const clips = readdirSync(CLIPS).filter(f => f.endsWith(".json") && !f.startsWith("races"))
  .map(f => ({ f, j: JSON.parse(readFileSync(path.join(CLIPS, f), "utf8")) }))
  .filter(c => c.j.race && byNo.has(c.j.race.match_no) && c.j.buzzer_in_clip > 30);
const jobs = clips.map(c => {
  const t = byNo.get(c.j.race.match_no);
  const cands = races.filter(r => r.race_index >= t.race_index - 1 && r.race_index <= t.race_index + 3);
  return { id: c.f.replace(/\.json$/, ""), wav: path.resolve(CLIPS, c.f.replace(/\.json$/, ".wav")), truth: t.primary_match_no, kind: c.j.kind,
    candidates: cands.map(r => ({ no: r.primary_match_no, text: spokenAnnouncement(r) })), buzzer_in_clip: c.j.buzzer_in_clip };
});
console.log(`녹음 ${jobs.length}개 · 모델 ${MODEL} — 불러오는 중…`);

const py = spawn(PY, ["-X", "utf8", path.join(ROOT, "tools", "live-asr-worker", "asr_server.py"), MODEL], { stdio: ["pipe", "pipe", "inherit"] });
const lines = readline.createInterface({ input: py.stdout });
const next = () => new Promise(res => lines.once("line", l => res(JSON.parse(l))));
let m = await next();
while (!m.ready) m = await next();
console.log(`준비됨 (${m.device})`);

const rows = [];
for (const j of jobs) {
  const t0 = Date.now();
  py.stdin.write(JSON.stringify({ id: j.id, wav: j.wav, candidates: j.candidates, buzzer_in_clip: j.buzzer_in_clip }) + "\n");
  let r = await next();
  while (r.log || r.id !== j.id) r = await next();
  const sec = (Date.now() - t0) / 1000;
  const sc = (r.scores || []).slice().sort((a, b) => b.score - a.score);
  const rank = sc.findIndex(x => x.no === j.truth) + 1;
  const gap = sc.length >= 2 ? sc[0].score - sc[1].score : 0;
  rows.push({ id: j.id, truth: j.truth, top: sc[0] && sc[0].no, rank, gap: Math.round(gap * 100) / 100, clear: gap >= INFER.ACOUSTIC_MIN_GAP,
    region: r.region, sec: Math.round(sec * 10) / 10, text: r.text || "" });
  console.log(`${j.id.padEnd(24)} 정답 ${j.truth.padEnd(6)} 1등 ${String(sc[0] && sc[0].no).padEnd(6)} ${rank === 1 ? "✓" : `✗(${rank || "-"}등)`} 차이 ${gap.toFixed(2)}${gap >= INFER.ACOUSTIC_MIN_GAP ? " 확실" : ""} · ${sec.toFixed(1)}초 · 글 "${(r.text || "").slice(0, 30)}"`);
}
py.stdin.end();

const n = rows.length, pct = k => (n ? `${Math.round(100 * k / n)}%` : "-");
const top1 = rows.filter(r => r.rank === 1).length;
const clear = rows.filter(r => r.clear), clearOk = clear.filter(r => r.rank === 1).length;
const secs = rows.map(r => r.sec).sort((a, b) => a - b);
const noRegion = rows.filter(r => !r.region).length;
console.log(`\n== 요약 (${MODEL}) ==`);
console.log(`정답 경기 1등: ${top1}/${n} (${pct(top1)}) · 후보 5개 중 (우연이면 20%)`);
console.log(`'확실'(1·2등 차이 ≥ ${INFER.ACOUSTIC_MIN_GAP}): ${clear.length}/${n} · 그중 맞음 ${clearOk}/${clear.length}`);
console.log(`안내 목소리 구간 못 찾음: ${noRegion}/${n}`);
console.log(`걸린 시간: 가운데 ${secs[Math.floor(n / 2)]}초 · 가장 김 ${secs[n - 1]}초 (Firestore 왕복 제외)`);
console.log(`받아 적은 글이 남은 녹음: ${rows.filter(r => r.text).length}/${n}`);
if (OUT) writeFileSync(OUT, JSON.stringify({ model: MODEL, at: new Date().toISOString(), rows }, null, 1));
