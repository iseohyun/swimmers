// ==========================================================================
// 부저 녹음 모음 저장소 (server.js 의 /__lab/* 가 쓴다 — 녹음은 이 노트북에만 둔다)
//
// 한 녹음 = <이름>.wav (16kHz mono 16bit) + <이름>.json (정답 라벨)
//   recordings/live-clips/<대회>/<YYYY-MM-DD>/<HHMMSS>_<kind>_<경기번호>.wav|json   ← 대회 중 모은 것
//   recordings/lab-clips/<대회>/...                                                ← 지난 녹음에서 잘라 낸 것 (cut_lab_clips.mjs)
//   recordings/trash/<위와 같은 경로>                                              ← 라벨링 도구에서 지운 것 (휴지통, 목록·도구에서 빠짐)
// json: buzzer-teacher.js 가 만든 라벨(kind, buzzer_at, buzzer_in_clip, race{match_no,title,heat} …)
//       + 라벨링 도구(label.html)가 붙이는 truth { buzzers:[{start,end}], speech:[{start,end,text}],
//         announce:{match_no, heat, event, text} | null, race_ok, note, by, at }
// ==========================================================================
const fs = require('fs');
const path = require('path');

const ROOTS = ['live-clips', 'lab-clips'];

function muLawToPcm(bytes) {
  const pcm = Buffer.alloc(bytes.length * 2);
  for (let i = 0; i < bytes.length; i++) {
    const u = ~bytes[i] & 0xff;
    const sign = u & 0x80, exp = (u >> 4) & 0x07, mant = u & 0x0f;
    let x = ((mant << 3) + 0x84) << exp;
    x -= 0x84;
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, sign ? -x : x)), i * 2);
  }
  return pcm;
}
function wavHeader(pcmLen, sampleRate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcmLen, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcmLen, 40);
  return h;
}
const safe = s => String(s || '').replace(/[^0-9A-Za-z가-힣_-]+/g, '-').slice(0, 40) || 'x';

/** 녹음 하나 저장 → recordings 기준 상대 경로(확장자 없음) */
function saveClip(recordingsDir, label, audioB64, encoding = 'mulaw') {
  const raw = Buffer.from(audioB64 || '', 'base64');
  const pcm = encoding === 'pcm16' ? raw : muLawToPcm(raw);
  const sr = Number(label.sample_rate) || 16000;
  const at = new Date(label.buzzer_at || Date.now());
  const kst = new Date(at.getTime() + 9 * 3600 * 1000).toISOString();   // 대회는 한국 시각으로 묶는다
  const day = kst.slice(0, 10), hms = kst.slice(11, 19).replace(/:/g, '');
  const dir = path.join(recordingsDir, 'live-clips', safe(label.comp_id), day);
  fs.mkdirSync(dir, { recursive: true });
  let base = `${hms}_${safe(label.kind)}_${safe(label.race && label.race.match_no)}`;
  for (let k = 2; fs.existsSync(path.join(dir, base + '.json')); k++) base = base.replace(/(~\d+)?$/, `~${k}`);
  fs.writeFileSync(path.join(dir, base + '.wav'), Buffer.concat([wavHeader(pcm.length, sr), pcm]));
  fs.writeFileSync(path.join(dir, base + '.json'), JSON.stringify({ ...label, saved_at: new Date().toISOString() }, null, 1));
  return path.relative(recordingsDir, path.join(dir, base)).split(path.sep).join('/');
}

/** 모은 녹음 목록 (라벨 요약) */
function listClips(recordingsDir) {
  const out = [];
  const walk = d => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.json') && fs.existsSync(p.replace(/\.json$/, '.wav'))) {
        let j = {};
        try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (err) { continue; }
        out.push({
          id: path.relative(recordingsDir, p).split(path.sep).join('/').replace(/\.json$/, ''),
          kind: j.kind, comp_id: j.comp_id, buzzer_at: j.buzzer_at, buzzer_in_clip: j.buzzer_in_clip,
          race: j.race || null, labeled: Boolean(j.truth), truth_buzzers: j.truth ? (j.truth.buzzers || []).length : null
        });
      }
    }
  };
  for (const r of ROOTS) walk(path.join(recordingsDir, r));
  // 가장 최근 녹음이 맨 위 (부저 시각 → 없으면 파일 이름 순서 거꾸로)
  const tOf = c => { const t = Date.parse(c.buzzer_at || ''); return Number.isFinite(t) ? t : 0; };
  out.sort((a, b) => (tOf(b) - tOf(a)) || String(b.id).localeCompare(String(a.id)));
  return out;
}

/** id(recordings 기준, 확장자 없음)가 모음 폴더 안인지 확인하고 실제 경로를 준다 */
function resolveClip(recordingsDir, id) {
  const p = path.resolve(recordingsDir, String(id || ''));
  const rel = path.relative(recordingsDir, p);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !ROOTS.includes(rel.split(path.sep)[0])) return null;
  return p;
}

function saveTruth(recordingsDir, id, truth) {
  const p = resolveClip(recordingsDir, id);
  if (!p || !fs.existsSync(p + '.json')) return false;
  const j = JSON.parse(fs.readFileSync(p + '.json', 'utf8'));
  j.truth = { ...truth, at: new Date().toISOString() };
  fs.writeFileSync(p + '.json', JSON.stringify(j, null, 1));
  return true;
}

// ---- 지우기 = 휴지통으로 옮기기 (recordings/trash/<id>.wav|json). 되돌릴 수 있고, 아주 지우려면 그 폴더를 직접 지운다 ----
const TRASH = 'trash';
const trashPath = (recordingsDir, id) => path.join(recordingsDir, TRASH, ...String(id).split('/'));
function moveClip(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  for (const ext of ['wav', 'json']) {
    if (!fs.existsSync(`${from}.${ext}`)) continue;
    if (fs.existsSync(`${to}.${ext}`)) fs.rmSync(`${to}.${ext}`);
    fs.renameSync(`${from}.${ext}`, `${to}.${ext}`);
  }
}
/** 녹음을 휴지통으로. 성공하면 true */
function trashClip(recordingsDir, id) {
  const p = resolveClip(recordingsDir, id);
  if (!p || !fs.existsSync(p + '.wav')) return false;
  moveClip(p, trashPath(recordingsDir, id));
  return true;
}
/** 휴지통에서 제자리로. 제자리에 이미 있거나 휴지통에 없으면 false */
function restoreClip(recordingsDir, id) {
  const p = resolveClip(recordingsDir, id);
  const t = p && trashPath(recordingsDir, id);
  if (!p || !fs.existsSync(t + '.wav') || fs.existsSync(p + '.wav')) return false;
  moveClip(t, p);
  return true;
}

module.exports = { saveClip, listClips, resolveClip, saveTruth, trashClip, restoreClip, muLawToPcm, wavHeader };
