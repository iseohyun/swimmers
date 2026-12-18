// ==========================================================================
// 대진표 JSON(private/brackets/<대회>_<부>.json) → Firestore competition_brackets/<대회>_<부>
//   부: student | adult | all (한 줄 순서 대회의 대회 전체 문서)
//
// 이 PC 의 Firebase CLI 로그인(프로젝트 소유자)으로 올린다. 소유자 권한 요청이라 보안 규칙과 상관없이 써지고,
// 앱 쪽은 규칙(read: 누구나, write: 막음)에 따라 읽기만 한다.
//
// 사용: node tools/upload-bracket.mjs private/brackets/gyeongnam-2026_student.json [다른 파일 …] [--dry-run] [--force]
//   같은 판(rev)이 이미 DB 에 있으면 거부, 확정(final) 문서는 --force 없이는 덮어쓰지 않음
// 올린 뒤 competitions.js 의 bracketDb.revs 가 올린 판(rev)과 같은지 확인한다 (다르면 기기들이 받지 않음).
// ==========================================================================
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const PROJECT_ID = "gmdc-swim-records";
const COLLECTION = "competition_brackets";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
// --force: 이미 확정(final)된 대진표를 덮어쓸 때만 쓴다
const force = args.includes("--force");
const files = args.filter(a => !a.startsWith("--"));
if (files.length === 0) {
  console.error("사용: node tools/upload-bracket.mjs <대진표.json> [...] [--dry-run] [--force]");
  process.exit(1);
}

async function getOwnerAccessToken() {
  const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
  const require = createRequire(path.join(globalRoot, "firebase-tools", "package.json"));
  const auth = require("./lib/auth.js");
  const account = auth.getGlobalDefaultAccount();
  if (!account || !account.tokens || !account.tokens.refresh_token) {
    throw new Error("Firebase CLI 로그인이 없습니다. 먼저 'firebase login' 하세요.");
  }
  const tok = await auth.getAccessToken(account.tokens.refresh_token, []);
  return { token: tok.access_token, email: account.user && account.user.email };
}

function validate(payload, file) {
  for (const k of ["comp_id", "division", "rev", "status", "races"]) {
    if (payload[k] === undefined) throw new Error(`${file}: '${k}' 없음`);
  }
  if (!["student", "adult", "all"].includes(payload.division)) throw new Error(`${file}: division 이상`);
  if (!["preview", "final"].includes(payload.status)) throw new Error(`${file}: status 는 preview 또는 final`);
  if (!Array.isArray(payload.races) || payload.races.length === 0) throw new Error(`${file}: 경기 없음`);
}

const { token, email } = dryRun ? { token: null, email: "(dry-run)" } : await getOwnerAccessToken();
console.log(`계정: ${email}`);

for (const file of files) {
  const text = readFileSync(file, "utf8");
  const payload = JSON.parse(text);
  validate(payload, file);
  const docId = `${payload.comp_id}_${payload.division}`;
  const compact = JSON.stringify(payload);
  const body = {
    fields: {
      comp_id: { stringValue: payload.comp_id },
      division: { stringValue: payload.division },
      rev: { stringValue: payload.rev },
      status: { stringValue: payload.status },
      race_count: { integerValue: String(payload.races.length) },
      updated_at: { timestampValue: new Date().toISOString() },
      payload: { stringValue: compact }
    }
  };
  const kb = (Buffer.byteLength(compact) / 1024).toFixed(1);
  if (Buffer.byteLength(compact) > 900 * 1024) throw new Error(`${docId}: ${kb}KB — 문서 한도(1MB)에 가까움`);
  if (dryRun) {
    console.log(`[dry-run] ${COLLECTION}/${docId}  rev=${payload.rev} status=${payload.status} 경기 ${payload.races.length} · ${kb}KB`);
    continue;
  }
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${COLLECTION}/${encodeURIComponent(docId)}`;
  // 이미 올라간 문서 확인: 앱은 판(rev)이 같으면 기기 저장본만 쓰므로 같은 판으로 내용을 바꾸면 받은 기기에 반영되지 않는다.
  // 확정(final) 대진표는 바뀌지 않는다는 약속이라 --force 없이는 덮어쓰지 않는다.
  const cur = await fetch(`${url}?mask.fieldPaths=rev&mask.fieldPaths=status`, { headers: { Authorization: `Bearer ${token}` } });
  if (cur.ok) {
    const f = (await cur.json()).fields || {};
    const curRev = f.rev && f.rev.stringValue;
    const curStatus = f.status && f.status.stringValue;
    if (curRev === payload.rev) {
      throw new Error(`${docId}: DB 에 이미 같은 판(${curRev})이 있습니다. 내용을 바꿨으면 --rev 를 새 판으로 올리고 competitions.js 의 bracketDb.revs 도 바꾸세요.`);
    }
    if (curStatus === "final" && !force) {
      throw new Error(`${docId}: DB 대진표가 확정(final, ${curRev})입니다. 정말 바꾸려면 --force 를 붙이세요.`);
    }
  } else if (cur.status !== 404) {
    throw new Error(`${docId}: 기존 문서 확인 실패 HTTP ${cur.status} ${await cur.text()}`);
  }
  const res = await fetch(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    throw new Error(`${docId}: HTTP ${res.status} ${await res.text()}`);
  }
  console.log(`올림 ${COLLECTION}/${docId}  rev=${payload.rev} status=${payload.status} 경기 ${payload.races.length} · ${kb}KB`);
}
