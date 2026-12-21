// ==========================================================================
// server.js 에 붙는 부저 녹음 모음 주소 (이 컴퓨터에서 연 화면만 — 녹음은 개인 자료)
//   POST /__lab/clip   {label, encoding:"mulaw", audio:base64}  ← buzzer-teacher.js 가 대회 중 보냄
//   GET  /__lab/clips                                         ← label.html 목록
//   GET  /__lab/file?id=<id>&ext=wav|json                     ← label.html 이 듣고 그림
//   POST /__lab/truth  {id, truth}                            ← label.html 정답지 저장
//   POST /__lab/trash   {id}                                  ← label.html 녹음 지우기 (recordings/trash/ 로 옮김)
//   POST /__lab/restore {id}                                  ← label.html 지운 녹음 되돌리기
// ==========================================================================
const fs = require('fs');
const path = require('path');
const store = require('./clip-store.cjs');

const MAX_BODY = 6 * 1024 * 1024;

function readBody(req, cb) {
  const chunks = [];
  let size = 0, dead = false;
  req.on('data', c => {
    if (dead) return;
    size += c.length;
    if (size > MAX_BODY) { dead = true; cb(new Error('too large')); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => { if (dead) return; try { cb(null, JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { cb(e); } });
}
const json = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

/** 처리했으면 true */
function handleLab(req, res, pathname, recordingsDir) {
  if (!pathname.startsWith('/__lab/')) return false;
  if (!isLocal(req)) { json(res, 403, { error: '이 컴퓨터에서만 쓸 수 있습니다' }); return true; }
  const url = new URL(req.url, 'http://localhost');
  if (pathname === '/__lab/clip' && req.method === 'POST') {
    readBody(req, (err, b) => {
      if (err || !b || !b.label || !b.audio) { json(res, 400, { error: 'bad body' }); return; }
      try {
        const id = store.saveClip(recordingsDir, b.label, b.audio, b.encoding || 'mulaw');
        console.log(`[lab] 녹음 저장 ${id}`);
        json(res, 200, { file: `recordings/${id}.wav` });
      } catch (e) { json(res, 500, { error: e.message }); }
    });
    return true;
  }
  if (pathname === '/__lab/clips' && req.method === 'GET') { json(res, 200, store.listClips(recordingsDir)); return true; }
  if (pathname === '/__lab/file' && req.method === 'GET') {
    const p = store.resolveClip(recordingsDir, url.searchParams.get('id'));
    const ext = url.searchParams.get('ext') === 'json' ? 'json' : 'wav';
    if (!p || !fs.existsSync(`${p}.${ext}`)) { json(res, 404, { error: 'not found' }); return true; }
    res.writeHead(200, { 'Content-Type': ext === 'wav' ? 'audio/wav' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    fs.createReadStream(`${p}.${ext}`).pipe(res);
    return true;
  }
  if (pathname === '/__lab/truth' && req.method === 'POST') {
    readBody(req, (err, b) => {
      if (err || !b || !b.id || !b.truth) { json(res, 400, { error: 'bad body' }); return; }
      json(res, store.saveTruth(recordingsDir, b.id, b.truth) ? 200 : 404, { ok: true });
    });
    return true;
  }
  if ((pathname === '/__lab/trash' || pathname === '/__lab/restore') && req.method === 'POST') {
    readBody(req, (err, b) => {
      if (err || !b || !b.id) { json(res, 400, { error: 'bad body' }); return; }
      const ok = pathname === '/__lab/trash' ? store.trashClip(recordingsDir, b.id) : store.restoreClip(recordingsDir, b.id);
      if (ok) console.log(`[lab] ${pathname === '/__lab/trash' ? '휴지통으로' : '되돌림'} ${b.id}`);
      json(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'not found' });
    });
    return true;
  }
  json(res, 404, { error: 'unknown' });
  return true;
}

module.exports = { handleLab };
