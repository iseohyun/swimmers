// ==========================================================================
// Swimmers - Local Browser-Only Team & Phonebook Store
// 서버(Firebase)로 절대 전송하지 않으며, 오직 본인 브라우저 localStorage에만 저장
// ==========================================================================

const TEAM_CONFIG_PREFIX = "swimmers_local_team_cfg_v1_";
const PHONEBOOK_KEY = "swimmers_local_phonebook_v1";

/**
 * 대회별 사용자 지정 팀/선수 입력값 조회
 * @returns {{ rawInput: string, entries: string[] }}
 */
export function getUserTeamConfig(compId, defaultTeams = []) {
  try {
    const raw = localStorage.getItem(TEAM_CONFIG_PREFIX + compId);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      const rawInput = String(parsed.rawInput ?? "").trim();
      const entries = rawInput
        ? rawInput.split(/[,\n]+/).map(s => s.trim()).filter(Boolean)
        : [];
      return { rawInput, entries };
    }
  } catch (e) {}
  const fallback = Array.isArray(defaultTeams) ? defaultTeams : [];
  return { rawInput: fallback.join(", "), entries: [...fallback] };
}

/**
 * 대회별 사용자 지정 팀/선수 저장 (브라우저 전용)
 */
export function saveUserTeamConfig(compId, rawInput) {
  const clean = String(rawInput ?? "").trim();
  const entries = clean
    ? clean.split(/[,\n]+/).map(s => s.trim()).filter(Boolean)
    : [];
  try {
    localStorage.setItem(TEAM_CONFIG_PREFIX + compId, JSON.stringify({
      rawInput: clean,
      updatedAt: Date.now()
    }));
  } catch (e) {}
  return { rawInput: clean, entries };
}

/**
 * 브라우저 로컬 전화번호부 전체 조회 ({ "이름": "010-1234-5678", ... })
 */
export function getLocalPhonebook() {
  try {
    const raw = localStorage.getItem(PHONEBOOK_KEY);
    if (raw) {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") return obj;
    }
  } catch (e) {}
  return {};
}

export function getLocalPhone(name) {
  const key = String(name || "").trim();
  if (!key) return "";
  const book = getLocalPhonebook();
  return String(book[key] || "").trim();
}

export function saveLocalPhone(name, phone) {
  const key = String(name || "").trim();
  if (!key) return;
  const book = getLocalPhonebook();
  const cleanPhone = String(phone || "").trim();
  if (cleanPhone) {
    book[key] = cleanPhone;
  } else {
    delete book[key];
  }
  try {
    localStorage.setItem(PHONEBOOK_KEY, JSON.stringify(book));
  } catch (e) {}
}

/**
 * 전화번호 정규화 (tel: 링크용)
 */
export function sanitizePhoneForTel(phone) {
  return String(phone || "").replace(/[^0-9+*#]/g, "");
}

/**
 * Contact Picker API 지원 여부 (Android Chrome 등 모바일 브라우저에서 필요한 시점에 열람 권한 요청)
 */
export function isContactPickerSupported() {
  return typeof navigator !== "undefined" &&
    "contacts" in navigator &&
    typeof navigator.contacts?.select === "function";
}

/**
 * 필요한 시점에 연락처 열람 권한을 요청하여 전화번호 선택
 */
export async function pickContactsFromDevice(multiple = false) {
  if (!isContactPickerSupported()) return null;
  try {
    const props = ["name", "tel"];
    const contacts = await navigator.contacts.select(props, { multiple });
    return Array.isArray(contacts) ? contacts : [];
  } catch (err) {
    return null;
  }
}

/**
 * 선수 클릭 시 전화 연결 흐름:
 * 1) 브라우저 로컬 전화번호부에 저장되어 있으면 즉시 tel: 연결
 * 2) 없으면 Contact Picker API 지원 시 그 시점에 연락처 열람 권한을 얻어 번호 조회·저장 후 연결
 * 3) 미지원 브라우저/취소 시 간편 입력창으로 번호를 입력받아 브라우저에 저장 후 연결
 */
export async function callSwimmerByName(name) {
  const cleanName = String(name || "").trim();
  if (!cleanName) return { status: "empty" };

  let phone = getLocalPhone(cleanName);
  if (phone) {
    const tel = sanitizePhoneForTel(phone);
    if (tel) {
      window.location.href = `tel:${tel}`;
      return { status: "called", phone };
    }
  }

  // 저장된 번호가 없을 때: Contact Picker 지원 시 그 시점에 연락처 권한 요청
  if (isContactPickerSupported()) {
    const picked = await pickContactsFromDevice(false);
    if (picked && picked.length > 0) {
      const telList = picked[0].tel || [];
      const firstTel = Array.isArray(telList) ? telList[0] : telList;
      if (firstTel) {
        saveLocalPhone(cleanName, firstTel);
        const tel = sanitizePhoneForTel(firstTel);
        if (tel) {
          window.location.href = `tel:${tel}`;
          return { status: "picked_and_called", phone: firstTel };
        }
      }
    }
  }

  // 미지원 환경이거나 연락처 선택을 건너뛴 경우: 본인 브라우저에 직접 저장 후 연결
  const entered = window.prompt(
    `'${cleanName}' 님의 저장된 전화번호가 없습니다.\n전화번호를 입력하면 본인 브라우저에만 저장되고 바로 연결합니다.`,
    ""
  );
  if (entered && entered.trim()) {
    saveLocalPhone(cleanName, entered.trim());
    const tel = sanitizePhoneForTel(entered.trim());
    if (tel) {
      window.location.href = `tel:${tel}`;
      return { status: "saved_and_called", phone: entered.trim() };
    }
  }
  return { status: "cancelled" };
}

/**
 * 대진표(학생부+성인부)에서 사용자가 입력한 팀명 또는 선수명과 매칭되는 팀/선수 목록 추출
 */
export function resolveMatchedTeamSwimmers(allRaces, entries) {
  const entrySet = new Set((entries || []).map(e => e.trim()).filter(Boolean));
  if (entrySet.size === 0) {
    return { matchedTeams: [], swimmers: [] };
  }

  const allTeamNames = new Set();
  for (const r of (allRaces || [])) {
    for (const l of (r.lanes || [])) {
      if (l.team) allTeamNames.add(String(l.team).trim());
    }
  }

  const matchedTeams = Array.from(entrySet).filter(e => allTeamNames.has(e));
  const matchedTeamSet = new Set(matchedTeams);
  const directSwimmerNames = new Set(Array.from(entrySet).filter(e => !matchedTeamSet.has(e)));

  const swimmerMap = new Map();
  for (const r of (allRaces || [])) {
    if (r.is_relay) continue;
    for (const l of (r.lanes || [])) {
      const swName = String(l.name || "").trim();
      const swTeam = String(l.team || "").trim();
      if (!swName) continue;
      if (matchedTeamSet.has(swTeam) || directSwimmerNames.has(swName)) {
        if (!swimmerMap.has(swName)) {
          swimmerMap.set(swName, {
            name: swName,
            team: swTeam || "개인",
            division: r.division || "",
            raceCount: 0
          });
        }
        swimmerMap.get(swName).raceCount++;
      }
    }
  }

  const swimmers = Array.from(swimmerMap.values()).sort((a, b) => a.name.localeCompare(b.name, "ko"));
  return { matchedTeams, swimmers };
}


// ─── 내 이름 설정 & 로그인 이메일 매칭 ────────────────────────────────────────
const MY_NAME_PREFIX = "swimmers_my_name_v1_";
const SEEN_ALERTS_KEY = "swimmers_seen_alert_ids_v1";

export function getMySwimmerName(compId) {
  try {
    return String(localStorage.getItem(MY_NAME_PREFIX + compId) || "").trim();
  } catch (e) {
    return "";
  }
}

export function saveMySwimmerName(compId, name) {
  const clean = String(name || "").trim();
  try {
    if (clean) localStorage.setItem(MY_NAME_PREFIX + compId, clean);
    else localStorage.removeItem(MY_NAME_PREFIX + compId);
  } catch (e) {}
  return clean;
}

/**
 * 대진표 전체에서 출전 팀 목록(이름 + 출전 건수) 추출
 */
export function getAllTeamsFromRaces(allRaces) {
  const map = new Map();
  for (const r of (allRaces || [])) {
    for (const l of (r.lanes || [])) {
      const t = String(l.team || "").trim();
      if (!t || t === "개인" || t === "개인출전") continue;
      map.set(t, (map.get(t) || 0) + 1);
    }
  }
  return Array.from(map.entries())
    .map(([team, count]) => ({ team, count }))
    .sort((a, b) => b.count - a.count || a.team.localeCompare(b.team, "ko"));
}

// ─── 실시간 호출 알람 (Firestore competition_live_status 컬렉션 활용) ────────
let fsDepsPromise = null;
async function getFsDeps() {
  if (!fsDepsPromise) {
    fsDepsPromise = Promise.all([
      import("./firebase-config.js?v=20261129v8"),
      import("https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js")
    ]).then(([cfg, fs]) => ({
      db: fs.getFirestore(cfg.firebaseApp),
      doc: fs.doc,
      getDoc: fs.getDoc,
      setDoc: fs.setDoc,
      onSnapshot: fs.onSnapshot,
      arrayUnion: fs.arrayUnion
    }));
  }
  return fsDepsPromise;
}

export async function saveUserEmailNameMapping(user, swimmerName, compId) {
  if (!user || !user.email || !swimmerName) return;
  try {
    const { db, doc, setDoc } = await getFsDeps();
    const emailKey = user.email.toLowerCase().trim().replace(/[./@]/g, "_");
    await setDoc(doc(db, "competition_live_status", "swimmers_user_profiles"), {
      [emailKey]: {
        email: user.email.toLowerCase().trim(),
        displayName: user.displayName || "",
        swimmerName: String(swimmerName).trim(),
        compId: compId || "",
        updatedAt: Date.now()
      }
    }, { merge: true });
  } catch (e) {
    console.warn("[Swimmers] email-name mapping sync skipped:", e);
  }
}

export async function fetchUserMappedSwimmerName(user) {
  if (!user || !user.email) return "";
  try {
    const { db, doc, getDoc } = await getFsDeps();
    const snap = await getDoc(doc(db, "competition_live_status", "swimmers_user_profiles"));
    if (snap.exists()) {
      const emailKey = user.email.toLowerCase().trim().replace(/[./@]/g, "_");
      const entry = snap.data()?.[emailKey];
      if (entry && entry.swimmerName) return String(entry.swimmerName).trim();
    }
  } catch (e) {}
  return "";
}

export async function sendCallAlert(compId, { targetName, targetEmail = "", message = "", matchNo = "", eventLabel = "", lane = "", diff = null, senderName = "운영자", isTest = false }) {
  const { db, doc, setDoc, arrayUnion } = await getFsDeps();
  const alertId = `al_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const numericDiff = (diff !== null && diff !== undefined && diff !== "" && !Number.isNaN(Number(diff)))
    ? Number(diff)
    : null;
  const payload = {
    id: alertId,
    compId,
    targetName: String(targetName || "").trim(),
    targetEmail: String(targetEmail || "").toLowerCase().trim(),
    message: String(message || "").trim(),
    matchNo: String(matchNo || ""),
    eventLabel: String(eventLabel || ""),
    lane: String(lane || ""),
    diff: numericDiff,
    senderName: String(senderName || "운영자").trim() || "운영자",
    isTest: Boolean(isTest),
    createdAt: Date.now()
  };
  await setDoc(doc(db, "competition_live_status", `swimmers_call_alerts_${compId}`), {
    latest: payload,
    recent: arrayUnion(payload),
    updatedAt: Date.now()
  }, { merge: true });
  return payload;
}

export function subscribeCallAlerts(compId, onAlert) {
  let unsub = null;
  let cancelled = false;
  const pageBootTime = Date.now() - 5000;

  getFsDeps().then(({ db, doc, onSnapshot }) => {
    if (cancelled) return;
    unsub = onSnapshot(doc(db, "competition_live_status", `swimmers_call_alerts_${compId}`), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() || {};
      const candidates = [];
      if (Array.isArray(data.recent) && data.recent.length > 0) {
        candidates.push(...data.recent);
      } else if (data.latest) {
        candidates.push(data.latest);
      }

      let seen = [];
      try { seen = JSON.parse(sessionStorage.getItem(SEEN_ALERTS_KEY) || "[]"); } catch (e) {}
      const seenSet = new Set(seen);
      const freshAlerts = [];

      for (const item of candidates) {
        if (!item || !item.id || !item.createdAt) continue;
        if (item.createdAt < pageBootTime) continue;
        if (Date.now() - item.createdAt > 120000) continue;
        if (seenSet.has(item.id)) continue;
        seenSet.add(item.id);
        seen.push(item.id);
        freshAlerts.push(item);
      }

      if (freshAlerts.length === 0) return;
      if (seen.length > 80) seen = seen.slice(-80);
      try { sessionStorage.setItem(SEEN_ALERTS_KEY, JSON.stringify(seen)); } catch (e) {}

      freshAlerts
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
        .forEach(al => onAlert(al));
    }, (err) => {
      console.warn("[CallAlert] listener warning:", err);
    });
  }).catch(() => {});

  return () => {
    cancelled = true;
    if (typeof unsub === "function") unsub();
  };
}

export function playAlertBeep() {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([180, 80, 180]);
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + i * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.16);
      osc.stop(ctx.currentTime + i * 0.16 + 0.24);
    });
  } catch (e) {}
}
