// ==========================================================================
// Swimmers - 로컬 개발 서버 (정적 파일 제공)
//  - 기본은 이 컴퓨터에서만 접속 가능(127.0.0.1). 같은 와이파이의 휴대폰으로 볼 때만
//    HOST=0.0.0.0 으로 실행한다 (예: PowerShell 에서  $env:HOST='0.0.0.0'; node server.js)
//  - 저장소에 올리지 않는 개인정보 폴더(private·excel·photos·recordings)와 점(.)으로 시작하는
//    경로(.git 등)는 제공하지 않는다
// ==========================================================================
const http = require('http');
const fs = require('fs');
const path = require('path');

// 개발자 도구(별도 저장소 swimmers-audio-lab)가 깔려 있으면 녹음 모으기·라벨링(/__lab/*, /tools/audio-lab/*)을 켠다.
//   찾는 곳: 환경 변수 SWIMMERS_LAB_DIR → 이 폴더 옆 ../swimmers-audio-lab. 없으면 이 기능만 빠지고 앱은 그대로 돈다.
const LAB_DIR = [process.env.SWIMMERS_LAB_DIR, path.join(__dirname, '..', 'swimmers-audio-lab')]
  .filter(Boolean).find(d => fs.existsSync(path.join(d, 'audio-lab', 'lab-routes.cjs')));
const handleLab = LAB_DIR ? require(path.join(LAB_DIR, 'audio-lab', 'lab-routes.cjs')).handleLab : () => false;
const LAB_URL_PREFIX = '/tools/audio-lab/';

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.resolve(__dirname);

// 제공하지 않는 최상위 폴더 (.gitignore 의 개인정보·원본 폴더와 같다)
const BLOCKED_TOP_DIRS = new Set(['private', 'excel', 'photos', 'recordings', 'node_modules']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.csv': 'text/csv; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf'
};

const DEBUG_LOG_PATH = '/__debug/audio';
const DEBUG_LOG_DIR = path.join(PUBLIC_DIR, 'recordings', 'audio-debug');
const DEBUG_LOG_MAX_BYTES = 2 * 1024 * 1024;   // 한 번에 받는 크기 한도

function receiveDebugLog(req, res) {
  if (req.method !== 'POST') {
    sendText(res, 405, '405 Method Not Allowed');
    return;
  }
  const chunks = [];
  let size = 0;
  let aborted = false;
  req.on('data', chunk => {
    if (aborted) return;
    size += chunk.length;
    if (size > DEBUG_LOG_MAX_BYTES) {
      aborted = true;
      sendText(res, 413, '413 Payload Too Large');
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (aborted) return;
    let items;
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      items = Array.isArray(parsed) ? parsed : [parsed];
    } catch (e) {
      sendText(res, 400, '400 Bad JSON');
      return;
    }
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const lines = items.map(it => JSON.stringify(it)).join('\n') + '\n';
    fs.mkdir(DEBUG_LOG_DIR, { recursive: true }, mkErr => {
      if (mkErr) { sendText(res, 500, '500 mkdir failed'); return; }
      fs.appendFile(path.join(DEBUG_LOG_DIR, `${day}.jsonl`), lines, err => {
        if (err) { sendText(res, 500, '500 write failed'); return; }
        res.writeHead(204);
        res.end();
      });
    });
  });
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch (e) {
    sendText(res, 400, '400 Bad Request');
    console.log(`[400] ${req.method} ${req.url}`);
    return;
  }
  // 널 문자가 든 경로는 파일 함수가 예외를 던져 서버가 죽으므로 먼저 거른다
  if (pathname.includes('\0')) {
    sendText(res, 400, '400 Bad Request');
    console.log(`[400] ${req.method} (null byte)`);
    return;
  }

  // 마이크 자동 진행 디버그 로그 받기 (live-audio-assist.js 의 디버그 보기).
  // recordings/audio-debug/YYYY-MM-DD.jsonl 에 한 줄씩 붙인다 (recordings 는 저장소에 안 올리고 제공도 안 한다).
  if (pathname === DEBUG_LOG_PATH) {
    receiveDebugLog(req, res);
    return;
  }
  // 부저 녹음 모으기·라벨링 (buzzer-teacher.js, tools/audio-lab/label.html) — 이 컴퓨터에서 연 화면만
  if (handleLab(req, res, pathname, path.join(PUBLIC_DIR, 'recordings'))) return;

  if (pathname === '/') {
    pathname = '/index.html';
  }

  // 라벨링 화면 (/tools/audio-lab/label.html 등) 은 도구 저장소에서 읽는다
  let baseDir = PUBLIC_DIR;
  if (LAB_DIR && pathname.startsWith(LAB_URL_PREFIX)) {
    baseDir = path.join(LAB_DIR, 'audio-lab');
    pathname = '/' + pathname.slice(LAB_URL_PREFIX.length);
  }

  const filePath = path.resolve(baseDir, '.' + path.posix.normalize('/' + pathname));
  const rel = path.relative(baseDir, filePath);
  const segments = rel.split(path.sep);

  // 폴더 밖, 점(.)으로 시작하는 경로, 개인정보 폴더는 제공하지 않는다
  const outside = rel.startsWith('..') || path.isAbsolute(rel);
  const hidden = segments.some(seg => seg.startsWith('.'));
  const blocked = BLOCKED_TOP_DIRS.has(segments[0]);
  if (outside || hidden || blocked) {
    sendText(res, 403, '403 Forbidden');
    console.log(`[403] ${req.method} ${pathname}`);
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      sendText(res, 404, '404 Not Found');
      console.log(`[404] ${req.method} ${pathname}`);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
    console.log(`[200] ${req.method} ${pathname} (${stats.size} bytes)`);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`\n==============================================`);
  console.log(`🏊 Swimmers 로컬 개발 서버 실행 중!`);
  console.log(`👉 로컬 주소: http://localhost:${PORT}`);
  console.log(`👉 접속 범위: ${HOST === '127.0.0.1' ? '이 컴퓨터만 (휴대폰에서 보려면 HOST=0.0.0.0)' : `${HOST} (같은 네트워크에서 접속 가능)`}`);
  console.log(`👉 디렉터리: ${PUBLIC_DIR}`);
  console.log(`👉 개발자 도구: ${LAB_DIR ? `${LAB_DIR} (녹음 모으기·라벨링 켜짐)` : '없음 (녹음 모으기·라벨링 꺼짐)'}`);
  console.log(`==============================================\n`);
});
