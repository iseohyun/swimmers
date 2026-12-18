// ==========================================================================
// Swimmers - 마이크 자동 진행 (대진표 화면, 관리자 전용)
//
// 노트북 마이크로 수영장 소리를 듣는다.
//   1) 출발 부저 감지: 마이크 소리의 주파수를 보고 '삐-' 소리(0.35~2.5초 이어지는 고른 음)를 찾는다.
//      대회장마다 부저 음이 달라서, 부저가 울린 직후 [방금 소리가 부저]를 누르면 그 음을 배워 그 음만 본다.
//   2) 안내 방송 확인: 크롬 음성 인식(Web Speech, ko-KR)이 받아 적은 글에서 부저 전 45초 안의 안내
//      ("남자 일반부 5그룹 핀자유형 100미터 결승 1조", "101번 1조" …)를 찾아 대진표의 다음 경기들과 맞춰 본다.
//   3) 순서 넘기기: 부저가 울리면 다음 경기를 시작한다. 안내가 다른 경기(건너뜀 등)를 분명히 가리키면 그 경기로,
//      안내가 지금 경기를 가리키면(재출발) 넘기지 않는다.
//   4) whisper 보조 확인: 음성 인식이 안 되거나 안내를 못 찾으면, 부저 전 45초 녹음을 집 PC 의 whisper 일꾼
//      (tools/live-asr-worker)에 보낸다(Firestore competition_live_status 의 asr_ 문서). 결과가 다른 경기를
//      분명히 가리키면 바로잡는다. [whisper로 확인] 버튼으로 손으로도 보낼 수 있다.
//
// 의존: 없음 (Firestore 는 REST 로 쓴다). live-schedule.js 가 createAudioAssist() 로 만들고 콜백을 넘긴다.
// 내보내기: createAudioAssist, parseAnnouncements, scoreAnnouncement, raceFeatures (시험용)
// ==========================================================================

const PROJECT_ID = "gmdc-swim-records";
const API_KEY = "AIzaSyBA0ykFrEfU9YS33Zp_HNf3OnBX39WCEkA";   // 공개 웹 API 키 (firebase-config.js 와 동일)
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const ASR_COLLECTION = "competition_live_status";   // 규칙: get·create·update 허용, list 막힘 → 무작위 문서 이름으로 주고받는다

const SR = 16000;                 // 녹음 보관 표본율 (whisper 입력)
const RING_SEC = 70;              // 녹음 보관 길이
const CLIP_BEFORE_SEC = 45;       // 부저 전 몇 초를 확인하나 (부산 녹음 시험에서 45초가 가장 잘 맞음)
const CLIP_AFTER_SEC = 1.5;
const SPEECH_SETTLE_MS = 1800;    // 부저 뒤 음성 인식 마지막 문장이 들어올 때까지 기다림
const MIN_TONE_SEC = 0.35;
const MAX_TONE_SEC = 2.5;
const REFRACTORY_MS = 8000;       // 부저 한 번에 한 번만 (끝음·울림 무시)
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
const NO_RE = new RegExp(`(\\d{3}|${KN}{2,4})\\s*번?\\s*(?:[-–.·]|의|다시|대시|에|번)\\s*(\\d{1,2}|${KN})\\s*조?`);
const MAJOR_RE = new RegExp(`(?:경기\\s*번호\\s*)?(\\d{3}|백${KN}{0,3})\\s*번`);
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
    const major = number ? number[0] : (mm ? koreanToInt(mm[1]) : null);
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
async function fsGet(docId) {
  const res = await fetch(`${FS_BASE}/${ASR_COLLECTION}/${encodeURIComponent(docId)}?key=${API_KEY}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`문서 읽기 실패 (${res.status})`);
  const doc = await res.json();
  return Object.fromEntries(Object.entries(doc.fields || {}).map(([k, v]) => [k, fromFsValue(v)]));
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
  const freqKey = `swimmers_buzzer_freqs_${o.compId}`;
  const prefKey = `swimmers_audio_assist_prefs_${o.compId}`;
  const prefs = Object.assign({ autoAdvance: true, autoWhisper: true }, readJson(prefKey) || {});
  const st = {
    on: false, stream: null, ctx: null, proc: null, analyser: null, srcRate: 48000,
    ring: new Int16Array(SR * RING_SEC), ringPos: 0, ringFilled: 0, resampleAcc: 0,
    freqs: readJson(freqKey) || null,          // 배운 부저 음 [Hz, …]
    toneStart: null, toneGap: 0, toneFreq: null, lastBuzzerAt: 0,
    peakHist: [],                               // 최근 5초 프레임별 [ms, 최고 주파수, 비율]
    level: 0,
    rec: null, recOn: false, recError: "", pieces: [],   // 음성 인식 조각 [{t, text}]
    log: [], lastClip: null, workerSeenAt: null
  };
  let panel = null;

  function readJson(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function savePrefs() { try { localStorage.setItem(prefKey, JSON.stringify(prefs)); } catch (e) {} }

  function addLog(msg, kind = "info") {
    const t = new Date();
    st.log.unshift({ t, msg, kind });
    st.log = st.log.slice(0, 40);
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
    st.proc.onaudioprocess = ev => onAudio(ev.inputBuffer.getChannelData(0));
    st.on = true;
    startSpeech();
    addLog(st.freqs ? `마이크 켬 · 배운 부저 음 ${st.freqs.map(f => Math.round(f)).join("+")}Hz 로 감지` : "마이크 켬 · 부저 음을 아직 배우지 않아 일반 감지(고른 음)로 시작합니다. 첫 부저 뒤 [방금 소리가 부저]를 눌러 주세요.");
    checkWorker();
  }

  function stop() {
    st.on = false;
    try { st.proc && (st.proc.onaudioprocess = null); } catch (e) {}
    try { st.stream && st.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    try { st.ctx && st.ctx.close(); } catch (e) {}
    stopSpeech();
    st.stream = st.ctx = st.proc = st.analyser = null;
    addLog("마이크 끔");
  }

  // 들어온 소리: 16kHz 로 줄여 보관 + 주파수 검사
  const freqBuf = { data: null };
  function onAudio(ch) {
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
    // 2) 주파수 검사
    if (!st.analyser) return;
    const n = st.analyser.frequencyBinCount;
    if (!freqBuf.data || freqBuf.data.length !== n) freqBuf.data = new Float32Array(n);
    st.analyser.getFloatFrequencyData(freqBuf.data);
    analyseFrame(freqBuf.data, Date.now(), ch.length / st.srcRate);
  }

  function analyseFrame(db, nowMs, frameSec) {
    const binHz = st.srcRate / st.analyser.fftSize;
    const mag = i => Math.pow(10, db[i] / 20);
    const lo = Math.floor(300 / binHz), hi = Math.ceil(4000 / binHz);
    const vals = [];
    for (let i = lo; i <= hi; i++) vals.push(mag(i));
    vals.sort((a, b) => a - b);
    const med = vals[Math.floor(vals.length / 2)] + 1e-9;
    // 가장 센 음 (400~2500Hz: 휘슬(대개 2.5kHz 이상)과 사람 목소리는 고른 음이 아니라 덜 걸린다)
    let best = 0, bestI = 0;
    for (let i = Math.floor(400 / binHz); i <= Math.ceil(2500 / binHz); i++) { const m = mag(i); if (m > best) { best = m; bestI = i; } }
    const peakHz = bestI * binHz, peakRatio = best / med;
    st.peakHist.push([nowMs, peakHz, peakRatio]);
    while (st.peakHist.length && st.peakHist[0][0] < nowMs - 6000) st.peakHist.shift();

    let on;
    if (st.freqs && st.freqs.length) {
      on = st.freqs.every(fz => {
        let m = 0;
        for (let i = Math.floor((fz - 15) / binHz); i <= Math.ceil((fz + 15) / binHz); i++) m = Math.max(m, mag(i));
        return m / med > 18;
      });
    } else {
      on = peakRatio > 30 && (st.toneFreq == null || Math.abs(peakHz - st.toneFreq) < 40);
    }
    if (on) {
      if (st.toneStart == null) { st.toneStart = nowMs - frameSec * 1000; st.toneFreq = peakHz; }
      st.toneGap = 0;
    } else if (st.toneStart != null) {
      st.toneGap++;
      if (st.toneGap > 2) {                    // 2프레임까지 끊겨도 이어 본다
        const dur = (nowMs - st.toneStart) / 1000 - st.toneGap * frameSec;
        const startedAt = st.toneStart;
        st.toneStart = null; st.toneFreq = null; st.toneGap = 0;
        if (dur >= MIN_TONE_SEC && dur <= MAX_TONE_SEC && startedAt - st.lastBuzzerAt > REFRACTORY_MS) {
          st.lastBuzzerAt = startedAt;
          onBuzzer(startedAt, `소리 ${dur.toFixed(2)}초`);
        }
      }
    }
  }

  /** 방금(최근 5초) 울린 소리를 부저 음으로 배운다 */
  function calibrate() {
    const now = Date.now();
    const frames = st.peakHist.filter(([t, , r]) => t > now - 5000 && r > 12);
    if (frames.length < 3) { addLog("최근 5초 안에 고른 음이 없습니다. 부저가 울린 직후에 눌러 주세요.", "error"); return; }
    // 많이 나온 음(25Hz 묶음) 위에서부터 2개
    const bins = new Map();
    for (const [, hz, r] of frames) { const k = Math.round(hz / 25) * 25; bins.set(k, (bins.get(k) || 0) + r); }
    const top = [...bins.entries()].sort((a, b) => b[1] - a[1]).map(([hz]) => hz);
    const picked = [top[0]];
    if (top[1] != null && Math.abs(top[1] - top[0]) > 60 && bins.get(top[1]) > bins.get(top[0]) * 0.4) picked.push(top[1]);
    st.freqs = picked;
    try { localStorage.setItem(freqKey, JSON.stringify(picked)); } catch (e) {}
    addLog(`부저 음을 배웠습니다: ${picked.join(" + ")}Hz. 이제 이 음만 부저로 봅니다.`, "ok");
  }
  function forgetCalibration() {
    st.freqs = null;
    try { localStorage.removeItem(freqKey); } catch (e) {}
    addLog("배운 부저 음을 지웠습니다 (일반 감지로 돌아감).");
  }

  // ---- 크롬 음성 인식 ----
  function startSpeech() {
    const SR_ = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR_) { st.recError = "이 브라우저는 음성 인식이 없습니다 (크롬 권장) — whisper 로만 확인"; renderPanel(); return; }
    const rec = new SR_();
    rec.lang = "ko-KR";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = ev => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (!ev.results[i].isFinal) continue;
        const text = ev.results[i][0].transcript;
        st.pieces.push({ t: Date.now(), text });
      }
      const cut = Date.now() - RING_SEC * 1000;
      while (st.pieces.length && st.pieces[0].t < cut) st.pieces.shift();
      st.recError = "";
      renderPanel();
    };
    rec.onerror = ev => {
      if (ev.error === "no-speech" || ev.error === "aborted") return;
      st.recError = `음성 인식 오류: ${ev.error}`;
      renderPanel();
    };
    rec.onend = () => {               // 크롬은 잠시 조용하면 멈춘다 → 다시 켠다
      st.recOn = false;
      if (st.on && st.rec === rec) setTimeout(() => { try { rec.start(); st.recOn = true; } catch (e) {} }, 300);
    };
    try { rec.start(); st.recOn = true; st.rec = rec; } catch (e) { st.recError = `음성 인식 시작 실패: ${e.message || e}`; }
  }
  function stopSpeech() {
    const rec = st.rec; st.rec = null; st.recOn = false;
    try { rec && rec.stop(); } catch (e) {}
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

  async function onBuzzer(atMs, why) {
    if (!o.canControl()) { addLog("부저를 들었지만 관리자 로그인이 아니라 진행하지 않습니다.", "error"); return; }
    const exp = expectedNext();
    if (!exp) { addLog("모든 경기가 끝난 상태라 부저를 무시합니다."); return; }
    addLog(`부저 감지 (${why}) — 예상 다음 경기 ${raceLabel(exp.next)}`);
    await new Promise(r => setTimeout(r, SPEECH_SETTLE_MS));
    const pieces = st.pieces.filter(p => p.t >= atMs - CLIP_BEFORE_SEC * 1000 && p.t <= atMs + SPEECH_SETTLE_MS);
    const anns = parseAnnouncements(pieces);
    const cands = candidatesAround(exp.cur, exp.next);
    const pick = pickFromAnnouncements(anns, cands);
    let target = exp.next, how = "안내 못 찾음 (순서대로)";
    let needWhisper = !pick || pick.index == null;
    if (pick && pick.index != null) {
      if (pick.index === exp.cur && exp.running) {
        addLog(`안내 "${pick.ann.text}" 가 지금 경기를 가리킴 → 재출발로 보고 넘기지 않음`, "warn");
        st.lastClip = { atMs, clip: clipAround(atMs), applied: exp.cur, prevCur: exp.cur };
        return;
      }
      target = pick.index;
      how = target === exp.next ? `안내 확인 "${pick.ann.text}"` : `안내 "${pick.ann.text}" 에 따라 ${raceLabel(target)}로 건너뜀`;
    } else if (pick && pick.ambiguous) {
      how = `안내 "${pick.ann.text}" 가 여러 경기와 비슷함 (순서대로)`;
    }
    const clip = clipAround(atMs);
    st.lastClip = { atMs, clip, applied: target, prevCur: exp.cur };
    if (prefs.autoAdvance) {
      try {
        await o.applyStart(target, { at: atMs, reason: how });
        addLog(`▶ ${raceLabel(target)} 시작 · ${how}`, target === exp.next && !needWhisper ? "ok" : "warn");
      } catch (e) {
        addLog(`경기 시작 실패: ${e.message || e}`, "error");
        return;
      }
    } else {
      addLog(`(자동 넘기기 꺼짐) 넘긴다면 ${raceLabel(target)} · ${how}`);
    }
    if (needWhisper && prefs.autoWhisper && clip) sendWhisper(st.lastClip, "자동");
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
        candidates: cands.map(c => c.primary_match_no)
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
      const anns = parseAnnouncements(pieces);
      const pick = pickFromAnnouncements(anns, cands);
      if (!pick || pick.index == null) {
        addLog(`whisper: 안내를 분명히 찾지 못함 ("${String(doc.text || "").slice(-60)}") — 그대로 둠`, "warn");
        return;
      }
      applyCorrection(job, pick, "whisper");
      return;
    }
    addLog("whisper 응답이 90초 안에 오지 않았습니다 (집 PC 일꾼 확인).", "error");
  }

  async function applyCorrection(job, pick, src) {
    const s = o.getStatus() || {};
    const cur = Number(s.current_race_index) || 0;
    if (pick.index === job.applied) { addLog(`${src}: ${raceLabel(pick.index)} 맞음 ✓ ("${pick.ann.text}")`, "ok"); return; }
    if (cur !== job.applied) { addLog(`${src}: ${raceLabel(pick.index)} 로 보이나 그 사이 순서가 바뀌어 고치지 않음 ("${pick.ann.text}")`, "warn"); return; }
    if (!prefs.autoAdvance) { addLog(`${src}: ${raceLabel(pick.index)} 로 보임 ("${pick.ann.text}") — 자동 넘기기가 꺼져 있어 그대로 둠`, "warn"); return; }
    try {
      if (pick.index > job.applied) {
        await o.applyStart(pick.index, { at: job.atMs, reason: `${src} 보정` });
      } else if (pick.index >= job.prevCur && pick.index < job.applied) {
        // 넘긴 것이 틀림 (재출발 등) → 한 경기씩 되돌린다
        for (let i = job.applied; i > pick.index; i--) await o.applyCancel(i);
      } else {
        addLog(`${src}: ${raceLabel(pick.index)} 은 고칠 수 있는 범위 밖이라 그대로 둠`, "warn");
        return;
      }
      job.applied = pick.index;
      addLog(`${src} 보정: ${raceLabel(pick.index)} 로 바로잡음 ("${pick.ann.text}")`, "warn");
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
      <div class="aa-row aa-small">부저 음: ${st.freqs ? `${st.freqs.join(" + ")}Hz (배움)` : "일반 감지"}
        <button type="button" data-aa="calibrate" class="aa-link">방금 소리가 부저</button>${st.freqs ? `<button type="button" data-aa="forget" class="aa-link">지우기</button>` : ""}</div>
      <div class="aa-row aa-small">음성 인식: ${st.recError ? `<b style="color:#b91c1c">${esc(st.recError)}</b>` : (st.recOn ? "듣는 중" : (st.on ? "다시 켜는 중" : "꺼짐"))}</div>
      <div class="aa-row aa-small aa-speech">${esc(lastSpeech || "(받아 적은 글 없음)")}</div>
      <div class="aa-row aa-small">whisper(집 PC): ${esc(worker)} <button type="button" data-aa="whisper" class="aa-link">마지막 부저 whisper로 확인</button></div>
      <div class="aa-row aa-small">
        <label><input type="checkbox" data-aa="auto" ${prefs.autoAdvance ? "checked" : ""}> 자동으로 넘기기</label>
        <label><input type="checkbox" data-aa="autow" ${prefs.autoWhisper ? "checked" : ""}> 안내 못 찾으면 whisper 자동</label>
        <button type="button" data-aa="manual" class="aa-link">지금 부저(수동)</button>
      </div>
      <ol class="aa-log">${st.log.map(l => `<li class="aa-${l.kind}"><span>${l.t.toLocaleTimeString()}</span> ${esc(l.msg)}</li>`).join("")}</ol>`;
  }

  function mount() {
    if (panel) return;
    const style = document.createElement("style");
    style.textContent = `
      #audioAssistPanel{position:fixed;left:10px;bottom:10px;z-index:9000;width:min(380px,calc(100vw - 20px));background:#fff;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 28px rgba(15,23,42,.18);font-size:12.5px;color:#0f172a}
      #audioAssistPanel .aa-head{display:flex;align-items:center;justify-content:space-between;padding:7px 10px;background:#0f172a;color:#fff;border-radius:12px 12px 0 0;cursor:pointer;font-weight:800}
      #audioAssistPanel.is-collapsed .aa-head{border-radius:12px}
      #audioAssistPanel.is-collapsed .aa-body{display:none}
      #audioAssistPanel .aa-body{padding:8px 10px;max-height:55vh;overflow:auto}
      #audioAssistPanel .aa-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
      #audioAssistPanel .aa-small{font-size:12px;color:#334155}
      #audioAssistPanel .aa-speech{background:#f8fafc;border-radius:6px;padding:4px 6px;min-height:18px;color:#475569}
      #audioAssistPanel .aa-btn{border:1px solid #0284c7;background:#0284c7;color:#fff;border-radius:8px;padding:5px 12px;font-weight:800;cursor:pointer}
      #audioAssistPanel .aa-btn.is-on{background:#dc2626;border-color:#dc2626}
      #audioAssistPanel .aa-link{border:1px solid #cbd5e1;background:#fff;border-radius:6px;padding:2px 7px;font-size:11.5px;cursor:pointer}
      #audioAssistPanel .aa-level{flex:1;height:8px;background:#e2e8f0;border-radius:4px;overflow:hidden}
      #audioAssistPanel .aa-level span{display:block;height:100%;background:#22c55e}
      #audioAssistPanel .aa-log{margin:6px 0 0;padding-left:16px;font-size:11.5px;line-height:1.5}
      #audioAssistPanel .aa-log span{color:#94a3b8}
      #audioAssistPanel .aa-ok{color:#15803d}#audioAssistPanel .aa-warn{color:#b45309}#audioAssistPanel .aa-error{color:#b91c1c}`;
    document.head.appendChild(style);
    panel = document.createElement("div");
    panel.id = "audioAssistPanel";
    panel.className = "is-collapsed";
    panel.innerHTML = `<div class="aa-head" data-aa="collapse"><span>🎙 마이크 자동 진행</span><span class="aa-state">꺼짐</span></div><div class="aa-body"></div>`;
    document.body.appendChild(panel);
    panel.addEventListener("click", ev => {
      const el = ev.target.closest("[data-aa]");
      if (!el) return;
      const a = el.getAttribute("data-aa");
      if (a === "collapse") { panel.classList.toggle("is-collapsed"); drawPanel(); }
      else if (a === "toggle") { st.on ? stop() : start(); }
      else if (a === "calibrate") calibrate();
      else if (a === "forget") forgetCalibration();
      else if (a === "manual") { const t = Date.now(); st.lastBuzzerAt = t; onBuzzer(t, "수동"); }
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
    });
    // 소리 크기 막대·상태 글을 1초마다 새로 그림
    setInterval(() => {
      const s = panel.querySelector(".aa-state");
      if (s) s.textContent = st.on ? (st.recError ? "듣는 중 (음성 인식 X)" : "듣는 중") : "꺼짐";
      panel.querySelector(".aa-head").style.background = st.on ? "#15803d" : "#0f172a";
      const bar = panel.querySelector(".aa-level span");
      if (bar) bar.style.width = `${Math.min(100, Math.round(st.level * 300))}%`;
    }, 300);
    setInterval(checkWorker, 60000);
  }

  function setVisible(v) {
    if (v) mount();
    if (panel) panel.style.display = v ? "" : "none";
    if (!v && st.on) stop();
  }

  return { setVisible, start, stop, calibrate, get state() { return st; } };
}
export const __test = { muLawEncode, fsCreate, fsGet };   // 시험용 (scratchpad 시험 스크립트)
