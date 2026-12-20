// ==========================================================================
// 지난 대회 녹음(16kHz mono wav)에서 경기마다 [출발 45초 전 ~ 3초 뒤]를 잘라 라벨링 도구용 녹음으로 만든다.
//   → recordings/lab-clips/<대회>/<경기번호>.wav + .json (대회 중 모은 live-clips 와 같은 모양)
// json 에는 reconcile.py 가 정한 출발 시각(buzzer_in_clip)·근거와, whisper large-v3 가 받아 적은 글(asr)을
// 어림으로 넣는다. 정답(truth)은 label.html 에서 사람이 표시한다.
//
// 사용 (저장소 루트):
//   node tools/audio-lab/cut_lab_clips.mjs --wav recordings/busan-2026/busan-2026-fOmKYOjN2rg_16k.wav \
//     --reconciled recordings/busan-2026/reconciled.json --asr recordings/busan-2026/work/asr_large-v3 \
//     --comp busan-2026 [--only-beep]
// ==========================================================================
import { openSync, readSync, readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, fstatSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { wavHeader } = require("./clip-store.cjs");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const BEFORE = 45, AFTER = 3, SR = 16000;
const comp = arg("--comp", "past");
const outDir = path.join(arg("--recordings", path.join(HERE, "..", "..", "recordings")), "lab-clips", comp);
mkdirSync(outDir, { recursive: true });

const rec = JSON.parse(readFileSync(arg("--reconciled"), "utf8"));
const segs = [];
if (arg("--asr") && existsSync(arg("--asr")))
  for (const f of readdirSync(arg("--asr")).filter(f => f.endsWith(".json")).sort())
    for (const s of JSON.parse(readFileSync(path.join(arg("--asr"), f), "utf8"))) segs.push({ start: s.start, end: s.end, text: s.text });

const fd = openSync(arg("--wav"), "r");
const head = Buffer.alloc(4096);
readSync(fd, head, 0, 4096, 0);
let p = 12, dataOff = 44;
while (p < 4088) { const id = head.toString("ascii", p, p + 4), sz = head.readUInt32LE(p + 4); if (id === "data") { dataOff = p + 8; break; } p += 8 + sz; }
const total = Math.floor((fstatSync(fd).size - dataOff) / 2);

let n = 0;
for (const r of rec.races) {
  if (r.start_sec == null || (argv.includes("--only-beep") && r.source !== "출발음")) continue;
  const t0 = Math.max(0, r.start_sec - BEFORE), t1 = Math.min(total / SR, r.start_sec + AFTER);
  const s0 = Math.round(t0 * SR), len = Math.round((t1 - t0) * SR);
  const pcm = Buffer.alloc(len * 2);
  readSync(fd, pcm, 0, len * 2, dataOff + s0 * 2);
  const base = String(r.match_no).replace(/[^0-9A-Za-z-]/g, "_");
  writeFileSync(path.join(outDir, base + ".wav"), Buffer.concat([wavHeader(pcm.length, SR), pcm]));
  const heat = Number(String(r.match_no).split("-")[1]) || null;
  writeFileSync(path.join(outDir, base + ".json"), JSON.stringify({
    v: 1, comp_id: comp, kind: "past", buzzer_at: r.start_kst || null, sample_rate: SR, clip_sec: Math.round((t1 - t0) * 100) / 100,
    clip_start_sec: Math.round(t0 * 100) / 100, buzzer_in_clip: Math.round((r.start_sec - t0) * 100) / 100,
    buzzer_source: r.source, race: { match_no: r.match_no, title: r.title, heat },
    asr: segs.filter(s => s.end > t0 && s.start < t1).map(s => ({ start: Math.round((s.start - t0) * 100) / 100, end: Math.round((s.end - t0) * 100) / 100, text: s.text }))
  }, null, 1));
  n++;
}
console.log(`${n}개 잘라 ${outDir} 에 저장`);
