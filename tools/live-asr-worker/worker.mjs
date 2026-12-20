// ==========================================================================
// 마이크 자동 진행의 whisper 보조 확인 일꾼 (집 PC 에서 켜 둔다)
//
// 대회장 노트북(대진표 화면 · 🎙 마이크 자동 진행)이 부저 전 45초 녹음을
// Firestore competition_live_status/asr_<대회>_<시각>_<무작위> 문서(type: asr_request, status: pending,
// audio: 16kHz μ-law bytes)로 올리면, 이 일꾼이 받아 whisper(large-v3)로 받아 적고
// status: done · text · segments 를 써 준다(녹음은 지운다). 노트북이 그 글로 경기 번호를 다시 맞춰 본다.
//
// 같은 컬렉션의 asr_worker_<대회> 문서에 30초마다 살아 있음을 적는다(노트북 화면에 '연결됨' 표시).
// 권한: 이 PC 의 Firebase CLI 로그인(프로젝트 소유자)으로 읽고 쓴다 — 규칙상 일반 기기는 목록 조회가 막혀 있다.
//
// 준비: firebase login (한 번), python 에 faster-whisper (tools/race-timeline 과 같은 환경)
// 사용: node tools/live-asr-worker/worker.mjs [--comp gyeongnam-2026] [--model large-v3] [--python python]
// ==========================================================================
import { execSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";

const PROJECT_ID = "gmdc-swim-records";
const COLLECTION = "competition_live_status";
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const POLL_MS = 2000;
const HEARTBEAT_MS = 30000;
const MAX_AGE_MS = 5 * 60 * 1000;          // 5분 지난 요청은 버린다 (이미 다음 경기로 넘어감)

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const COMP = arg("--comp", "gyeongnam-2026");
const MODEL = arg("--model", "large-v3");
const PYTHON = arg("--python", "python");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(os.tmpdir(), "swimmers-asr");
mkdirSync(TMP, { recursive: true });

const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

// ---- 소유자 토큰 (upload-bracket.mjs 와 같은 방식) ----
let tokenCache = { token: null, until: 0 };
async function getToken() {
  if (tokenCache.token && Date.now() < tokenCache.until) return tokenCache.token;
  const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
  const require = createRequire(path.join(globalRoot, "firebase-tools", "package.json"));
  const auth = require("./lib/auth.js");
  const account = auth.getGlobalDefaultAccount();
  if (!account || !account.tokens || !account.tokens.refresh_token) throw new Error("Firebase CLI 로그인이 없습니다. 먼저 'firebase login' 하세요.");
  const tok = await auth.getAccessToken(account.tokens.refresh_token, []);
  tokenCache = { token: tok.access_token, until: Date.now() + 45 * 60 * 1000 };
  return tokenCache.token;
}
async function api(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json", ...(opts.headers || {}) } });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}
const sv = s => ({ stringValue: String(s) });
async function patch(docId, fields, removeFields = []) {
  const mask = [...Object.keys(fields), ...removeFields].map(f => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join("&");
  return api(`${FS}/${COLLECTION}/${encodeURIComponent(docId)}?${mask}`, { method: "PATCH", body: JSON.stringify({ fields }) });
}

// ---- whisper 상주 프로세스 ----
const py = spawn(PYTHON, ["-X", "utf8", path.join(HERE, "asr_server.py"), MODEL], { stdio: ["pipe", "pipe", "inherit"] });
const waiting = new Map();
let ready = false;
readline.createInterface({ input: py.stdout }).on("line", line => {
  let m; try { m = JSON.parse(line); } catch (e) { log("[py]", line); return; }
  if (m.ready) { ready = true; log(`whisper 준비됨 (${m.model}, ${m.device})`); return; }
  if (m.log) { log("[py]", m.log); return; }
  const w = waiting.get(m.id);
  if (w) { waiting.delete(m.id); w(m); }
});
py.on("exit", code => { log(`whisper 프로세스 종료 (${code}) — 일꾼을 끝냅니다`); process.exit(1); });
function transcribe(id, wav, candidates = [], buzzerInClip = null) {
  return new Promise(resolve => {
    waiting.set(id, resolve);
    py.stdin.write(JSON.stringify({ id, wav, candidates, buzzer_in_clip: buzzerInClip }) + "\n");
  });
}

// μ-law → 16bit wav
function muLawToWav(bytes, sampleRate) {
  const pcm = Buffer.alloc(bytes.length * 2);
  for (let i = 0; i < bytes.length; i++) {
    const u = ~bytes[i] & 0xff;
    const sign = u & 0x80, exp = (u >> 4) & 0x07, mant = u & 0x0f;
    let x = ((mant << 3) + 0x84) << exp;
    x -= 0x84;
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, sign ? -x : x)), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// ---- 할 일 찾기 ----
async function pending() {
  const body = {
    structuredQuery: {
      from: [{ collectionId: COLLECTION }],
      where: { compositeFilter: { op: "AND", filters: [
        { fieldFilter: { field: { fieldPath: "type" }, op: "EQUAL", value: sv("asr_request") } },
        { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: sv("pending") } },
        { fieldFilter: { field: { fieldPath: "comp_id" }, op: "EQUAL", value: sv(COMP) } }
      ] } },
      limit: 5
    }
  };
  const rows = await api(`${FS}:runQuery`, { method: "POST", body: JSON.stringify(body) });
  return rows.filter(r => r.document).map(r => r.document);
}

async function handle(doc) {
  const id = doc.name.split("/").pop();
  const f = doc.fields || {};
  const created = Date.parse(f.created_at?.stringValue || "") || 0;
  if (Date.now() - created > MAX_AGE_MS) {
    await patch(id, { status: sv("expired") }, ["audio"]);
    log(`${id}: 오래된 요청이라 버림`);
    return;
  }
  await patch(id, { status: sv("working"), worker_at: sv(new Date().toISOString()) });
  const bytes = Buffer.from(f.audio?.bytesValue || "", "base64");
  const rate = Number(f.sample_rate?.integerValue || 16000);
  const wavPath = path.join(TMP, `${id}.wav`);
  writeFileSync(wavPath, muLawToWav(bytes, rate));
  const t0 = Date.now();
  // 후보 경기 안내 문장 (노트북이 보냄) → whisper 가 안내 목소리 구간을 하나씩 맞춰 보고 점수
  const nos = (f.candidates?.arrayValue?.values || []).map(v => v.stringValue || "");
  const texts = (f.candidate_texts?.arrayValue?.values || []).map(v => v.stringValue || "");
  const candidates = nos.map((no, i) => ({ no, text: texts[i] || "" })).filter(c => c.no && c.text);
  const bic = Number(f.buzzer_in_clip?.integerValue ?? f.buzzer_in_clip?.doubleValue ?? NaN);
  const r = await transcribe(id, wavPath, candidates, Number.isFinite(bic) ? bic : null);
  try { unlinkSync(wavPath); } catch (e) {}
  if (r.error) {
    await patch(id, { status: sv("error"), error: sv(r.error), finished_at: sv(new Date().toISOString()) }, ["audio"]);
    log(`${id}: 오류 ${r.error}`);
    return;
  }
  const segs = (r.segments || []).map(s => ({ mapValue: { fields: {
    start: { doubleValue: s.start }, end: { doubleValue: s.end }, text: sv(s.text)
  } } }));
  const scores = (r.scores || []).map(x => ({ mapValue: { fields: { no: sv(x.no), score: { doubleValue: x.score } } } }));
  await patch(id, {
    status: sv("done"), text: sv(r.text || ""), segments: { arrayValue: { values: segs } },
    scores: { arrayValue: { values: scores } },
    region: { arrayValue: { values: (r.region || []).map(x => ({ doubleValue: x })) } },
    finished_at: sv(new Date().toISOString()), model: sv(MODEL)
  }, ["audio"]);
  const top = (r.scores || []).slice().sort((a, b) => b.score - a.score).slice(0, 2).map(x => `${x.no} ${x.score.toFixed(2)}`).join(", ");
  log(`${id}: ${((Date.now() - t0) / 1000).toFixed(1)}초 · "${(r.text || "").slice(-80)}"${top ? ` · 맞춰 보기 ${top}` : ""}`);
}

async function heartbeat() {
  try {
    await patch(`asr_worker_${COMP}`, { type: sv("asr_worker"), comp_id: sv(COMP), updated_at: sv(new Date().toISOString()), model: sv(MODEL), ready: { booleanValue: ready } });
  } catch (e) { log("살아 있음 기록 실패:", e.message); }
}

log(`일꾼 시작: 대회 ${COMP}, 모델 ${MODEL} — whisper 불러오는 중…`);
await getToken();
await heartbeat();
setInterval(heartbeat, HEARTBEAT_MS);
const busy = new Set();
for (;;) {
  if (ready) {
    try {
      for (const d of await pending()) {
        const id = d.name.split("/").pop();
        if (busy.has(id)) continue;
        busy.add(id);
        await handle(d).catch(e => log(`${id}: 처리 실패 ${e.message}`)).finally(() => busy.delete(id));
      }
    } catch (e) { log("조회 실패:", e.message); }
  }
  await new Promise(r => setTimeout(r, POLL_MS));
}
