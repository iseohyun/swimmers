#!/usr/bin/env node
// ==========================================================================
// 노트북 ↔ 작업 PC 맞추기 (코드는 git, 녹음은 바뀐 파일만 ssh 로)
//
//   node tools/sync-pc.mjs                 노트북 녹음 → PC (PC에 없거나 크기가 다른 것만), PC 코드 git pull
//   node tools/sync-pc.mjs --pull          PC 녹음 → 노트북 (노트북에 없는 것만; 큰 원본 영상은 --big 일 때만)
//   node tools/sync-pc.mjs --dry-run       보낼 목록만 보여 줌
//   옵션: --host mainpc  --remote-dir C:/git/swimmers  --dirs recordings,private,excel,photos
//         --lab-dir ../swimmers-audio-lab  --remote-lab-dir C:/git/swimmers-audio-lab
//
// 분석 도구(swimmers-audio-lab, swimmers 옆 폴더)도 함께 맞춘다: PC 쪽이 git 사본이면 git pull,
// 아직 git 사본이 아니면(저장소를 만들기 전) 노트북 폴더를 그대로 복사한다. PC의 whisper 서버도 여기서 돈다.
//
// - 녹음 · 대진표 원본 같은 개인 자료(git 제외 폴더)는 ssh 로만 옮긴다. 다른 곳에 올리지 않는다.
// - 지우기는 옮기지 않는다 (한쪽에서 지운 녹음이 다른 쪽에 남는다. 라벨링 도구 휴지통도 recordings/trash/ 로 같이 간다).
// - 코드는 이 스크립트가 커밋 · 푸시하지 않는다. 커밋 안 된 변경이 있으면 알려만 준다.
// ==========================================================================
import { spawnSync, spawn } from "node:child_process";
import { readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const HOST = opt("--host", "mainpc");
const RDIR = opt("--remote-dir", "C:/git/swimmers").replace(/\\/g, "/");
const DIRS = opt("--dirs", "recordings,private,excel,photos").split(",").filter(Boolean);
const LAB = opt("--lab-dir", process.env.SWIMMERS_LAB_DIR || join(ROOT, "..", "swimmers-audio-lab"));
const RLAB = opt("--remote-lab-dir", "C:/git/swimmers-audio-lab").replace(/\\/g, "/");
const PULL = args.includes("--pull"), DRY = args.includes("--dry-run"), BIG = args.includes("--big");
const BIG_BYTES = 200 * 1024 * 1024;   // 이보다 큰 파일(중계 원본 영상)은 --pull 때 --big 이 있어야 받는다

const run = (cmd, a, o = {}) => spawnSync(cmd, a, { encoding: "utf8", maxBuffer: 1 << 28, ...o });
const ps = script => {   // PC 에서 PowerShell 실행 (따옴표 문제 없도록 -EncodedCommand)
  const enc = Buffer.from("[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + script, "utf16le").toString("base64");
  const r = run("ssh", [HOST, `powershell -NoProfile -EncodedCommand ${enc}`]);
  if (r.status !== 0) throw new Error(`PC 명령 실패: ${r.stderr || r.error}`);
  return r.stdout;
};

// ---- 1. 코드 ----
function code() {
  const local = run("git", ["-C", ROOT, "status", "--short"]).stdout.trim();
  const ahead = run("git", ["-C", ROOT, "rev-list", "--count", "@{u}..HEAD"]).stdout.trim();
  if (local) console.log(`⚠ 노트북에 커밋 안 된 변경 ${local.split("\n").length}개 — PC에는 가지 않습니다 (커밋 · 푸시 후 다시 실행)`);
  if (ahead && ahead !== "0") console.log(`⚠ 노트북에 푸시 안 된 커밋 ${ahead}개 — PC에는 가지 않습니다`);
  const pull = DRY ? `git fetch -q 2>&1; "HEAD " + (git log -1 --format='%h %s') + ' (뒤처진 커밋 ' + (git rev-list --count HEAD..@{u}) + '개, --dry-run 이라 그대로)'` : `git pull --ff-only -q 2>&1; "HEAD " + (git log -1 --format='%h %s')`;
  const out = ps(`cd '${RDIR}'; $s = git status --short; if ($s) { "DIRTY"; $s } else { ${pull} }`).trim();
  if (out.startsWith("DIRTY")) console.log(`⚠ PC에 커밋 안 된 변경이 있어 코드는 그대로 둡니다:\n${out.slice(6)}`);
  else console.log(`코드: PC ${out.split("\n").pop()}`);
}

// ---- 1-2. 분석 도구 (swimmers-audio-lab) ----
function lab() {
  if (!existsSync(LAB)) { console.log("분석 도구: 노트북에 swimmers-audio-lab 폴더가 없어 건너뜀"); return; }
  const kind = ps(`if (Test-Path '${RLAB}/.git') { 'GIT' } elseif (Test-Path '${RLAB}') { 'DIR' } else { 'NONE' }`).trim();
  if (kind === "GIT") {
    const out = ps(`cd '${RLAB}'; $s = git status --short; if ($s) { "DIRTY"; $s } else { ${DRY ? "git fetch -q 2>&1" : "git pull --ff-only -q 2>&1"}; "HEAD " + (git log -1 --format='%h %s') }`).trim();
    console.log(out.startsWith("DIRTY") ? `⚠ 분석 도구: PC에 커밋 안 된 변경이 있어 그대로 둡니다:\n${out.slice(6)}` : `분석 도구: PC ${out.split("\n").pop()}`);
    return;
  }
  // 저장소를 만들기 전: 노트북 폴더를 그대로 복사 (.git · __pycache__ · node_modules 제외, 지운 파일은 PC에 남음)
  const files = [];
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) {
    if ([".git", "__pycache__", "node_modules"].includes(e.name)) continue;
    const p = join(d, e.name); e.isDirectory() ? walk(p) : files.push(relative(LAB, p).split(sep).join("/")); } };
  walk(LAB);
  if (existsSync(join(LAB, ".git"))) console.log(`  (PC에서 한 번 git 사본으로 바꾸기: 폴더를 지우고 git clone https://github.com/iseohyun/swimmers-audio-lab.git ${RLAB})`);
  console.log(`분석 도구: PC에 git 사본이 없어 노트북 폴더를 복사합니다 (${files.length}개${kind === "NONE" ? ", 새 폴더" : ""})${DRY ? " — --dry-run 이라 건너뜀" : ""}`);
  if (DRY) return;
  ps(`New-Item -ItemType Directory -Force '${RLAB}' | Out-Null`);
  const list = join(tmpdir(), `sync-pc-lab-${process.pid}.txt`);
  writeFileSync(list, files.join("\n") + "\n");
  const r = run("bash", ["-c", `tar -cf - -C "$1" -T "$2" | ssh ${HOST} "tar -xf - -C ${RLAB}"`, "_", LAB, list]);
  if (r.status !== 0) { console.log(`⚠ 분석 도구 복사 실패: ${r.stderr}`); return; }
  const n = Number(ps(`(Get-ChildItem -Recurse -File '${RLAB}' | ? { $_.FullName -notmatch '__pycache__' }).Count`).trim());
  console.log(n >= files.length ? `분석 도구: 복사 완료 (PC ${n}개)` : `⚠ 분석 도구: PC에 ${n}개뿐입니다 (보낸 것 ${files.length}개)`);
}

// ---- 2. 개인 자료 폴더 (git 제외) ----
function listLocal() {
  const out = new Map();
  const walk = d => { let es = []; try { es = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else out.set(relative(ROOT, p).split(sep).join("/"), statSync(p).size); } };
  for (const d of DIRS) walk(join(ROOT, d));
  return out;
}
function listRemote() {
  const dirs = DIRS.map(d => `'${d}'`).join(",");
  const txt = ps(`$r = (Resolve-Path '${RDIR}').Path; foreach ($d in @(${dirs})) { $p = Join-Path $r $d; if (Test-Path $p) { Get-ChildItem -Recurse -File $p | % { $_.FullName.Substring($r.Length + 1).Replace('\\','/') + [char]9 + $_.Length } } }`);
  return new Map(txt.split(/\r?\n/).filter(Boolean).map(l => { const [p, n] = l.split("\t"); return [p, Number(n)]; }));
}
const mb = n => (n / 1048576).toFixed(1) + "MB";

function send(files) {   // 노트북 → PC: tar 한 줄기로 보낸다 (Windows tar = bsdtar 양쪽)
  const list = join(tmpdir(), `sync-pc-${process.pid}.txt`);
  writeFileSync(list, files.join("\n") + "\n");
  return new Promise((res, rej) => {
    const tar = spawn("tar", ["-cf", "-", "-C", ROOT, "-T", list], { stdio: ["ignore", "pipe", "inherit"] });
    const ssh = spawn("ssh", [HOST, `tar -xf - -C ${RDIR}`], { stdio: [tar.stdout, "inherit", "inherit"] });
    ssh.on("close", c => (c === 0 ? res() : rej(new Error(`보내기 실패 (${c})`))));
  });
}
function receive(files) {   // PC → 노트북
  const listRemoteFile = `${RDIR}/.sync-pc-list.txt`, list = join(tmpdir(), `sync-pc-${process.pid}.txt`);
  writeFileSync(list, files.join("\n") + "\n");
  if (run("scp", ["-q", list, `${HOST}:${listRemoteFile}`]).status !== 0) throw new Error("목록을 PC로 보내지 못했습니다");
  return new Promise((res, rej) => {
    const ssh = spawn("ssh", [HOST, `tar -cf - -C ${RDIR} -T ${listRemoteFile}`], { stdio: ["ignore", "pipe", "inherit"] });
    const tar = spawn("tar", ["-xf", "-", "-C", ROOT], { stdio: [ssh.stdout, "inherit", "inherit"] });
    tar.on("close", c => { try { ps(`Remove-Item '${listRemoteFile}'`); } catch {} c === 0 ? res() : rej(new Error(`받기 실패 (${c})`)); });
  });
}

async function data() {
  const local = listLocal(), remote = listRemote();
  const [from, to] = PULL ? [remote, local] : [local, remote];
  let todo = [...from].filter(([p, n]) => to.get(p) !== n && !(PULL && to.has(p)));
  const skipped = PULL && !BIG ? todo.filter(([, n]) => n > BIG_BYTES) : [];
  if (skipped.length) todo = todo.filter(([, n]) => n <= BIG_BYTES);
  const nonAscii = todo.filter(([p]) => /[^\x20-\x7e]/.test(p));
  if (nonAscii.length) {   // 한글 이름은 tar 가 깨뜨린다 — 따로 scp
    todo = todo.filter(([p]) => !/[^\x20-\x7e]/.test(p));
  }
  const total = [...todo, ...nonAscii].reduce((s, [, n]) => s + n, 0);
  console.log(`${PULL ? "PC → 노트북" : "노트북 → PC"}: ${todo.length + nonAscii.length}개 ${mb(total)} (${DIRS.join(", ")})`);
  if (skipped.length) console.log(`  큰 파일 ${skipped.length}개(${mb(skipped.reduce((s, [, n]) => s + n, 0))})는 건너뜀 — 받으려면 --big`);
  if (DRY) { [...todo, ...nonAscii].slice(0, 30).forEach(([p, n]) => console.log(`  ${p} ${mb(n)}`)); if (todo.length + nonAscii.length > 30) console.log("  …"); return; }
  if (todo.length) await (PULL ? receive : send)(todo.map(([p]) => p));
  for (const [p] of nonAscii) {
    const r = PULL ? run("scp", ["-q", `${HOST}:${RDIR}/${p}`, join(ROOT, p)]) : run("scp", ["-q", join(ROOT, p), `${HOST}:${RDIR}/${p}`]);
    if (r.status !== 0) console.log(`  ⚠ ${p} 못 옮김 (폴더가 없으면 먼저 만들어 주세요)`);
  }
  // 확인: 옮긴 뒤 크기 비교
  const after = PULL ? listLocal() : listRemote();
  const bad = [...todo, ...nonAscii].filter(([p, n]) => after.get(p) !== n);
  console.log(bad.length ? `⚠ ${bad.length}개가 맞지 않습니다: ${bad.slice(0, 5).map(([p]) => p).join(", ")}` : "녹음 · 개인 자료: 맞춤 완료");
}

if (!existsSync(join(ROOT, ".git"))) { console.error("swimmers 저장소 안에서 실행하세요"); process.exit(1); }
if (!PULL) { lab(); code(); }   // 도구를 먼저: swimmers 를 당기면 PC의 옛 tools/live-asr-worker 가 사라진다
await data();
