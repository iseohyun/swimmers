// ==========================================================================
// 부저 → 경기 추론 시험 (race-infer.js vs 기존 pickFromAnnouncements 방식)
//
// 자료: recordings/lab-clips/<대회>/*.json (cut_lab_clips.mjs — 경기마다 출발 45초 전~3초 뒤, whisper 받아 적은 글 asr)
//       + 대진표 data_races_*.json (race_index, base_duration_sec)
// 상황: 정답 경기 앞의 부저를 m번(0~3) 놓쳤다고 보고, 지금 경기 = 정답 - 1 - m, 그 경기 시작 시각 = 실제 시작 시각.
//       받아 적은 글은 그대로(whisper large-v3) · 글자 15%를 망가뜨린 것(정확히 못 들은 음성 인식) 두 가지.
// 사용: node tools/audio-lab/infer_eval.mjs --clips recordings/lab-clips/busan-2026 --races data_races_busan_student_2026.json data_races_busan_adult_2026.json
// ==========================================================================
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { parseAnnouncements, raceFeatures, scoreAnnouncement } = await import(pathToFileURL(path.join(ROOT, "live-audio-assist.js")).href);
const { inferRace, INFER, announceText, normalizeSpoken } = await import(pathToFileURL(path.join(ROOT, "race-infer.js")).href);

const argv = process.argv.slice(2);
const arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const list = k => { const i = argv.indexOf(k); if (i < 0) return []; const out = []; for (let j = i + 1; j < argv.length && !argv[j].startsWith("--"); j++) out.push(argv[j]); return out; };
const clipDir = arg("--clips");
const NOISE = Number(arg("--noise") || 0.15);
for (const kv of (arg("--infer") || "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); INFER[k] = Number(v); }   // 예: --infer SKIP_COST=0.2

// 경기 목록 (부별 race_index)
const divisions = list("--races").map(f => { const j = JSON.parse(readFileSync(f, "utf8")); return Array.isArray(j) ? j : Object.values(j)[0]; });
const byNo = new Map();
divisions.forEach((races, d) => races.forEach(r => byNo.set(r.primary_match_no, { d, r })));
// 녹음 → 실제 출발 시각·받아 적은 글
const clips = readdirSync(clipDir).filter(f => f.endsWith(".json")).map(f => JSON.parse(readFileSync(path.join(clipDir, f), "utf8")))
  .filter(j => j.race && byNo.has(j.race.match_no) && j.buzzer_at);
const startOf = new Map(clips.map(j => [j.race.match_no, Date.parse(j.buzzer_at)]));

// 기존 방식 (live-audio-assist.js onBuzzer 와 같음): 후보 cur..next+3, 엄격한 점수 3 이상 · 2등과 1.5 차
function oldPick(races, cur, pieces) {
  const next = cur + 1;
  const cands = races.filter(r => r.race_index >= Math.max(1, cur) && r.race_index <= next + 3);
  const anns = parseAnnouncements(pieces);
  for (const a of [...anns].reverse()) {
    const sc = cands.map(c => ({ i: c.race_index, s: scoreAnnouncement(a, raceFeatures(c)) })).sort((p, q) => q.s - p.s);
    if (!sc.length || sc[0].s < 3) continue;
    if (sc[1] && sc[0].s - sc[1].s < 1.5) return next;
    return sc[0].i === cur ? cur : sc[0].i;   // cur = 재출발로 보고 넘기지 않음
  }
  return next;
}
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
function corrupt(text) {
  const pool = [...text.replace(/[^가-힣]/g, "")];
  return [...text].map(ch => (/[가-힣]/.test(ch) && rnd() < NOISE ? (rnd() < 0.3 ? "" : pool[Math.floor(rnd() * pool.length)] || ch) : ch)).join("");
}

const rows = [];
// --synthetic: 경남식 안내("경기번호 일일구 다시 사 …")를 부저 20초 전에 한 번 받아 적었다고 보고 시험 (글자 망가뜨림은 같음)
const SYN = argv.includes("--synthetic");
const spoken = r => normalizeSpoken(announceText(r)).replace(/(경기번호|다시|남자|여자|일반부|그룹|형|영|미터)/g, "$1 ");
for (const noisy of [false, true]) for (const miss of [0, 1, 2, 3]) {
  const tally = { old: { ok: 0, n: 0 }, neu: { ok: 0, n: 0, sure: 0, sureOk: 0 }, oldNext: 0 };
  for (const j of clips) {
    if (j.buzzer_source !== "출발음") continue;                 // 출발 시각이 전광판으로 확인된 것만
    const { d, r: truth } = byNo.get(j.race.match_no);
    const races = divisions[d];
    const cur = truth.race_index - 1 - miss;
    if (cur < 1) continue;
    const curRace = races.find(x => x.race_index === cur);
    const curStart = startOf.get(curRace.primary_match_no);
    if (!curStart) continue;
    const buzzer = Date.parse(j.buzzer_at);
    const clipStart = buzzer - j.buzzer_in_clip * 1000;
    let pieces = (j.asr || []).filter(s => s.start <= j.buzzer_in_clip + 1.5).map(s => ({ t: clipStart + s.start * 1000, text: s.text }));
    if (SYN) pieces = [{ t: buzzer - 20000, text: spoken(truth) }];
    if (noisy) pieces = pieces.map(p => ({ ...p, text: corrupt(p.text) }));
    // 오늘 그때까지의 기록(실제 소요 시간)
    const history = races.filter(x => x.race_index < cur && startOf.has(x.primary_match_no)).map(x => {
      const nx = races.find(y => y.race_index === x.race_index + 1);
      const s = startOf.get(x.primary_match_no), e = nx && startOf.get(nx.primary_match_no);
      return e ? { race_index: x.race_index, duration_sec: (e - s) / 1000 } : null;
    }).filter(Boolean);
    const o = oldPick(races, cur, pieces);
    const n = inferRace({ races, cur, running: true, curStartedAtMs: curStart, buzzerAtMs: buzzer, history, pieces });
    tally.old.n++; if (o === truth.race_index) tally.old.ok++;
    tally.neu.n++; if (n.index === truth.race_index) tally.neu.ok++;
    if (argv.includes("--show") && miss === 0 && !noisy && n.index !== truth.race_index) console.log("틀림", truth.primary_match_no, "→", races.find(x => x.race_index === n.index)?.primary_match_no, n.why, "경과", Math.round(n.elapsed), "초", JSON.stringify(n.scores.slice(0, 3).map(x => [x.match_no, +x.total.toFixed(2), x.text, x.num, x.prior, x.time])));
    if (n.confident) { tally.neu.sure++; if (n.index === truth.race_index) tally.neu.sureOk++; }
  }
  rows.push({ noisy, miss, ...tally });
}
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + "%" : "-");
console.log("| 받아 적기 | 놓친 부저 | 경우 | 기존 맞음 | 새 방식 맞음 | 새 방식 '안내로 확신' (그중 맞음) |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${SYN ? "경남식 안내 " : ""}${r.noisy ? `글자 ${NOISE * 100}% 망가짐` : "그대로"} | ${r.miss} | ${r.old.n} | ${pct(r.old.ok, r.old.n)} | ${pct(r.neu.ok, r.neu.n)} | ${pct(r.neu.sure, r.neu.n)} (${pct(r.neu.sureOk, r.neu.sure)}) |`);
