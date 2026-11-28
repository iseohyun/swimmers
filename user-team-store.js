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

function getTopNavigator() {
  try {
    if (window.top && window.top.navigator) return window.top.navigator;
  } catch (e) {}
  return typeof navigator !== "undefined" ? navigator : null;
}

/**
 * Contact Picker API 지원 여부 (iframe 내부에서도 최상위 window.top.navigator 기준으로 판별)
 */
export function isContactPickerSupported() {
  const nav = getTopNavigator();
  return Boolean(nav && "contacts" in nav && typeof nav.contacts?.select === "function");
}

/**
 * 필요한 시점에 최상위 컨텍스트에서 연락처 열람 권한을 요청하여 전화번호 선택
 */
export async function pickContactsFromDevice(multiple = true) {
  if (!isContactPickerSupported()) return null;
  try {
    const nav = getTopNavigator();
    const props = ["name", "tel"];
    const contacts = await nav.contacts.select(props, { multiple });
    return Array.isArray(contacts) ? contacts : [];
  } catch (err) {
    console.warn("[Swimmers] Contact Picker error:", err);
    return null;
  }
}

/**
 * 로컬 전화번호부에서 검색어(이름)가 포함된 모든 후보 연락처를 중복 이름 없이 조회
 */
export function findLocalPhoneCandidates(queryName) {
  const q = String(queryName || "").trim().toLowerCase();
  if (!q) return [];
  const book = getLocalPhonebook();
  const seenNames = new Set();
  const results = [];

  for (const [entryName, rawPhone] of Object.entries(book)) {
    const cleanEntry = String(entryName || "").trim();
    const cleanPhone = String(rawPhone || "").trim();
    if (!cleanEntry || !cleanPhone) continue;
    const lower = cleanEntry.toLowerCase();
    if (lower.includes(q) || q.includes(lower)) {
      if (seenNames.has(cleanEntry)) continue;
      seenNames.add(cleanEntry);
      results.push({
        name: cleanEntry,
        phone: cleanPhone,
        exact: lower === q
      });
    }
  }

  results.sort((a, b) => (b.exact ? 1 : 0) - (a.exact ? 1 : 0) || a.name.localeCompare(b.name, "ko"));
  return results;
}

function escapeContactHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function dialPhoneNumber(phone) {
  const tel = sanitizePhoneForTel(phone);
  if (!tel) return false;
  try {
    if (window.top && window.top !== window) {
      window.top.location.href = `tel:${tel}`;
    } else {
      window.location.href = `tel:${tel}`;
    }
  } catch (e) {
    window.location.href = `tel:${tel}`;
  }
  return true;
}

/**
 * 연락처 권한 요청 및 후보 이름 선택 모달 (중복 이름 제거, 실제 클릭 제스처로 Contact Picker 호출)
 */
function openContactCandidateModal(cleanName, initialCandidates) {
  return new Promise((resolve) => {
    const existing = document.getElementById("swimmersContactPickerModal");
    if (existing) existing.remove();

    const canPickDevice = isContactPickerSupported();
    let candidates = Array.isArray(initialCandidates) ? [...initialCandidates] : [];

    const overlay = document.createElement("div");
    overlay.id = "swimmersContactPickerModal";
    overlay.style.cssText = "position:fixed;inset:0;z-index:100020;background:rgba(15,23,42,0.58);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px;";

    const finish = (result) => {
      overlay.remove();
      resolve(result);
    };

    const renderBody = (statusMsg = "") => {
      const hasCandidates = candidates.length > 0;
      const listHtml = hasCandidates
        ? candidates.map((c, idx) => `
            <button type="button" data-pick-candidate="${idx}" style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 13px;border-radius:11px;border:1.5px solid #cbd5e1;background:#f8fafc;cursor:pointer;text-align:left;">
              <div style="min-width:0;">
                <div style="font-size:14px;font-weight:800;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeContactHtml(c.name)}</div>
                <div style="font-size:12.5px;font-weight:700;color:#0369a1;margin-top:2px;">${escapeContactHtml(c.phone)}</div>
              </div>
              <span style="flex-shrink:0;padding:5px 10px;border-radius:8px;background:#16a34a;color:#ffffff;font-size:12px;font-weight:800;">전화</span>
            </button>
          `).join("")
        : `<div style="padding:14px 12px;border-radius:11px;background:#fff7ed;border:1px solid #fed7aa;font-size:12.5px;color:#9a3412;font-weight:700;line-height:1.55;">
             '${escapeContactHtml(cleanName)}' 님의 저장된 전화번호가 없습니다.<br/>
             ${canPickDevice
               ? "기기 연락처 열람 권한을 허용하고 후보 연락처를 불러온 뒤 바로 전화할 수 있습니다."
               : "이 브라우저에서는 기기 연락처 직접 열람이 지원되지 않습니다. 전화번호를 한 번만 입력해 두면 본인 브라우저에 저장되어 바로 연결됩니다."}
           </div>`;

      overlay.innerHTML = `
        <div style="width:100%;max-width:420px;max-height:84dvh;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;box-shadow:0 20px 44px rgba(15,23,42,0.32);display:flex;flex-direction:column;overflow:hidden;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;background:#0f172a;color:#ffffff;">
            <div>
              <div style="font-size:15px;font-weight:900;">'${escapeContactHtml(cleanName)}' 전화 연결</div>
              <div style="font-size:11.5px;color:#cbd5e1;font-weight:600;margin-top:2px;">${hasCandidates ? `검색된 후보 ${candidates.length}건 중 선택하세요` : "연락처 권한 허용 또는 직접 입력"}</div>
            </div>
            <button type="button" id="btnCloseContactModal" style="width:30px;height:30px;border-radius:8px;border:none;background:rgba(255,255,255,0.14);color:#ffffff;font-size:15px;font-weight:800;cursor:pointer;">✕</button>
          </div>
          <div style="padding:14px 16px;display:flex;flex-direction:column;gap:8px;overflow-y:auto;">
            ${statusMsg ? `<div style="font-size:12px;font-weight:700;color:#0369a1;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:7px 10px;">${escapeContactHtml(statusMsg)}</div>` : ""}
            ${listHtml}
          </div>
          <div style="padding:12px 16px;border-top:1px solid #e2e8f0;background:#f8fafc;display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
            ${canPickDevice ? `<button type="button" id="btnRequestDeviceContacts" style="flex:1;min-width:150px;height:38px;padding:0 12px;border-radius:10px;border:none;background:#0284c7;color:#ffffff;font-size:12.5px;font-weight:800;cursor:pointer;">연락처 권한 허용 · 불러오기</button>` : ""}
            <button type="button" id="btnManualPhoneInput" style="height:38px;padding:0 12px;border-radius:10px;border:1px solid #cbd5e1;background:#ffffff;color:#334155;font-size:12.5px;font-weight:800;cursor:pointer;">직접 입력</button>
          </div>
        </div>
      `;
    };

    renderBody();
    document.body.appendChild(overlay);

    overlay.addEventListener("click", async (e) => {
      if (e.target === overlay || e.target.closest("#btnCloseContactModal")) {
        finish({ status: "cancelled" });
        return;
      }

      const candBtn = e.target.closest("[data-pick-candidate]");
      if (candBtn) {
        const idx = Number(candBtn.getAttribute("data-pick-candidate"));
        const picked = candidates[idx];
        if (picked && picked.phone) {
          saveLocalPhone(picked.name, picked.phone);
          dialPhoneNumber(picked.phone);
          finish({ status: "called", phone: picked.phone, name: picked.name });
        }
        return;
      }

      if (e.target.closest("#btnRequestDeviceContacts")) {
        const pickedList = await pickContactsFromDevice(true);
        if (pickedList === null) {
          renderBody("기기 연락처 열람 권한을 얻지 못했습니다. [직접 입력]으로 번호를 저장해 주세요.");
          return;
        }
        if (pickedList.length === 0) {
          renderBody("선택된 연락처가 없습니다. 다시 선택하거나 [직접 입력]을 이용해 주세요.");
          return;
        }

        // 선택된 연락처를 중복 이름 없이 정규화하고 로컬 전화번호부에 저장
        const dedupMap = new Map();
        const qLower = cleanName.toLowerCase();
        for (const item of pickedList) {
          const rawNames = Array.isArray(item.name) ? item.name : [item.name];
          const rawTels = Array.isArray(item.tel) ? item.tel : [item.tel];
          const cName = String(rawNames.find(Boolean) || cleanName).trim();
          const cPhone = String(rawTels.find(Boolean) || "").trim();
          if (!cPhone) continue;
          saveLocalPhone(cName, cPhone);
          if (!dedupMap.has(cName)) {
            dedupMap.set(cName, {
              name: cName,
              phone: cPhone,
              exact: cName.toLowerCase() === qLower,
              matched: cName.toLowerCase().includes(qLower) || qLower.includes(cName.toLowerCase())
            });
          }
        }

        // 기존 로컬 후보와 병합하되 동일 이름 중복 제거
        for (const prev of findLocalPhoneCandidates(cleanName)) {
          if (!dedupMap.has(prev.name)) {
            dedupMap.set(prev.name, { ...prev, matched: true });
          }
        }

        const allUnique = Array.from(dedupMap.values());
        const matchedOnly = allUnique.filter(c => c.matched);
        candidates = (matchedOnly.length > 0 ? matchedOnly : allUnique)
          .sort((a, b) => (b.exact ? 1 : 0) - (a.exact ? 1 : 0) || a.name.localeCompare(b.name, "ko"));

        if (candidates.length === 1) {
          const single = candidates[0];
          saveLocalPhone(cleanName, single.phone);
          dialPhoneNumber(single.phone);
          finish({ status: "picked_and_called", phone: single.phone, name: single.name });
          return;
        }

        renderBody(`연락처에서 후보 ${candidates.length}건을 불러왔습니다. 전화할 이름을 선택해 주세요.`);
        return;
      }

      if (e.target.closest("#btnManualPhoneInput")) {
        const entered = window.prompt(
          `'${cleanName}' 님의 전화번호를 입력해 주세요.\n(본인 브라우저에만 저장되며 입력 후 바로 전화 연결됩니다.)`,
          ""
        );
        if (entered && entered.trim()) {
          saveLocalPhone(cleanName, entered.trim());
          dialPhoneNumber(entered.trim());
          finish({ status: "saved_and_called", phone: entered.trim(), name: cleanName });
        }
      }
    });
  });
}

/**
 * 선수 클릭 시 전화 연결 흐름:
 * 1) 브라우저 로컬 전화번호부에 정확히 일치하는 번호가 있으면 즉시 tel: 연결
 * 2) 없거나 부분 일치 후보들이 있으면 후보 선택·연락처 권한 허용 모달을 열어
 *    기기 연락처 권한 획득 후 중복 없는 후보 목록에서 선택하여 즉시 전화 연결
 */
export async function callSwimmerByName(name) {
  const cleanName = String(name || "").trim();
  if (!cleanName) return { status: "empty" };

  const exactPhone = getLocalPhone(cleanName);
  if (exactPhone && dialPhoneNumber(exactPhone)) {
    return { status: "called", phone: exactPhone, name: cleanName };
  }

  const localCandidates = findLocalPhoneCandidates(cleanName);
  return openContactCandidateModal(cleanName, localCandidates);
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
  if (clean && compId) {
    updateSwimmerPresence(compId, clean).catch(() => {});
  }
  return clean;
}

/**
 * 현재 접속 중인 선수 온라인 하트비트 기록 (competition_live_status/swimmers_online_{compId})
 */
export async function updateSwimmerPresence(compId, swimmerName) {
  const clean = String(swimmerName || "").trim();
  if (!compId || !clean) return;
  try {
    const { db, doc, setDoc } = await getFsDeps();
    const key = clean.replace(/[./#$[\]\s]/g, "_");
    await setDoc(doc(db, "competition_live_status", `swimmers_online_${compId}`), {
      [key]: {
        name: clean,
        lastSeen: Date.now()
      }
    }, { merge: true });
  } catch (e) {}
}

/**
 * 대상 이름의 사용자가 최근 2분 30초 이내 온라인인지 확인
 */
export async function isSwimmerOnline(compId, targetName) {
  const clean = String(targetName || "").trim();
  if (!compId || !clean) return false;
  try {
    const { db, doc, getDoc } = await getFsDeps();
    const snap = await getDoc(doc(db, "competition_live_status", `swimmers_online_${compId}`));
    if (!snap.exists()) return false;
    const data = snap.data() || {};
    const now = Date.now();
    for (const entry of Object.values(data)) {
      if (entry && String(entry.name || "").trim() === clean && now - Number(entry.lastSeen || 0) <= 150000) {
        return true;
      }
    }
  } catch (e) {}
  return false;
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
      import("./firebase-config.js?v=20261129v11"),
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

const PUSH_TOKEN_STATUS_KEY = "swimmers_push_token_status_v1";

export function getSwimmersPushTokenStatus(compId) {
  try {
    const raw = localStorage.getItem(PUSH_TOKEN_STATUS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && (!compId || !parsed.compId || parsed.compId === compId)) {
      return parsed;
    }
  } catch (e) {}
  return null;
}

/**
 * 백그라운드 웹 푸시(FCM) 토큰 발급 및 iseohyun Cloud Function 등록
 * 앱이 닫혀 있거나 화면이 꺼진 상태에서도 OS 푸시 알림을 받기 위해 필요
 */
export async function registerSwimmersPushToken(compId, swimmerName) {
  const cleanName = String(swimmerName || "").trim();
  if (!cleanName) return { ok: false, reason: "no_name" };
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return { ok: false, reason: "no_permission" };
  }
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return { ok: false, reason: "no_sw" };
  }

  try {
    const [cfg, msgMod] = await Promise.all([
      import("./firebase-config.js?v=20261129v11"),
      import("https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging.js")
    ]);
    const supported = await msgMod.isSupported().catch(() => false);
    if (!supported) return { ok: false, reason: "unsupported" };

    const reg = await navigator.serviceWorker.register("./sw.js?v=20261129v11").catch(() => navigator.serviceWorker.ready);
    await navigator.serviceWorker.ready;
    const messaging = msgMod.getMessaging(cfg.authFirebaseApp);
    const token = await msgMod.getToken(messaging, {
      vapidKey: cfg.ISEOHYUN_VAPID_KEY,
      serviceWorkerRegistration: reg
    });
    if (!token) return { ok: false, reason: "no_token" };

    const res = await fetch(cfg.SWIMMERS_PUSH_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "register",
        compId: compId || "",
        swimmerName: cleanName,
        token
      })
    });
    if (!res.ok) return { ok: false, reason: "server_error" };

    const statusObj = { ok: true, compId: compId || "", swimmerName: cleanName, updatedAt: Date.now() };
    try { localStorage.setItem(PUSH_TOKEN_STATUS_KEY, JSON.stringify(statusObj)); } catch (e) {}
    return statusObj;
  } catch (err) {
    console.warn("[Swimmers] push token registration skipped:", err);
    return { ok: false, reason: err?.message || "error" };
  }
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

  // 앱이 닫혀 있거나 백그라운드 상태인 기기에도 도달하도록 FCM 웹 푸시 발송 + 온라인 여부 확인
  const [onlineResult, pushSentCount] = await Promise.all([
    isSwimmerOnline(compId, payload.targetName).catch(() => false),
    (async () => {
      try {
        const cfg = await import("./firebase-config.js?v=20261129v11");
        const diffText = numericDiff === 0 ? "현재 진행중" : (numericDiff !== null ? `${numericDiff}경기 전` : "");
        const detail = [
          payload.matchNo ? `${payload.matchNo}번` : "",
          payload.eventLabel || "",
          payload.lane ? `(${payload.lane}레인)` : ""
        ].filter(Boolean).join(" ").trim() || payload.message;
        const pushBody = `${payload.senderName}에게서 알람이 왔습니다.\n${detail}${diffText ? ` · ${diffText}` : ""}`;
        const res = await fetch(cfg.SWIMMERS_PUSH_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "send",
            compId,
            targetName: payload.targetName,
            title: `${isTest ? "[테스트 알람]" : "[Swimmers 호출]"} ${payload.targetName}`,
            body: pushBody,
            url: "https://swimmers.iseohyun.com/",
            tag: `swimmers-call-${compId}`
          })
        });
        if (!res.ok) return 0;
        const json = await res.json().catch(() => ({}));
        return Number(json.sent || 0);
      } catch (e) {
        return 0;
      }
    })()
  ]);

  return {
    ...payload,
    isOnline: Boolean(onlineResult),
    pushSent: pushSentCount,
    delivered: Boolean(onlineResult) || pushSentCount > 0
  };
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

/**
 * Android Chrome/PWA 및 데스크톱 브라우저 모두 호환되는 시스템 알림 표시
 * (Android Chrome에서는 new Notification()이 Illegal constructor 오류를 발생시키므로
 *  반드시 ServiceWorkerRegistration.showNotification()을 우선 호출해야 함)
 */
export async function showSystemNotification(title, options = {}) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return false;
  }
  const opts = {
    icon: "icon-192.png",
    badge: "icon-192.png",
    vibrate: [200, 100, 200],
    renotify: true,
    ...options
  };
  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, opts);
        return true;
      }
    }
  } catch (e) {}
  try {
    new Notification(title, opts);
    return true;
  } catch (e) {
    return false;
  }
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
