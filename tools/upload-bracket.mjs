// ==========================================================================
// 대진표 JSON(private/brackets/<대회>_<부>.json) → Firestore competition_brackets/<대회>_<부>
//
// 이 PC 의 Firebase CLI 로그인(프로젝트 소유자)으로 올린다. 소유자 권한 요청이라 보안 규칙과 상관없이 써지고,
// 앱 쪽은 규칙(read: 누구나, write: 막음)에 따라 읽기만 한다.
//
// 사용: node tools/upload-bracket.mjs private/brackets/gyeongnam-2026_student.json [다른 파일 …] [--dry-run]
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
const files = args.filter(a => !a.startsWith("--"));
if (files.length === 0) {
  console.error("사용: node tools/upload-bracket.mjs <대진표.json> [...] [--dry-run]");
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
  if (!["student", "adult"].includes(payload.division)) throw new Error(`${file}: division 이상`);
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
