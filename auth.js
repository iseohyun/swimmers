// ==================================================================
// Swimmers - 로그인(Google · 카카오 · 네이버)과 권한 판정
//  - 로그인은 인증용 프로젝트(authFirebaseApp), 권한 설정(config/permissions)은 기록 DB 프로젝트에서 읽는다
//  - 로그인 단추 같은 화면은 이 모듈을 쓰는 쪽이 그린다. 여기서는 상태와 판정 함수만 내보낸다
// ==================================================================

import { firebaseApp, authFirebaseApp } from "./firebase-config.js?v=20261129v22";
import { ADMIN_EMAILS, DEADLINE_ISO } from "./constants.js?v=20261208v2";
import { 
  getAuth, 
  GoogleAuthProvider, 
  signInWithPopup, 
  signInWithCustomToken,
  signOut, 
  onAuthStateChanged 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { 
  getFirestore, 
  doc, 
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const auth = getAuth(authFirebaseApp);
const googleProvider = new GoogleAuthProvider();
const db = getFirestore(firebaseApp);

const OAUTH_PROVIDERS = {
  kakao: {
    name: "카카오",
    clientId: "e10f5dba1343212a115708b84584dad0",
    authorizeUrl: "https://kauth.kakao.com/oauth/authorize",
    callbackPath: "/auth/kakao-callback.html",
    loginEndpoint: "https://asia-northeast3-iseohyun.cloudfunctions.net/kakaoLogin"
  },
  naver: {
    name: "네이버",
    clientId: "f1zKks6XzuAlapalQCEi",
    authorizeUrl: "https://nid.naver.com/oauth2.0/authorize",
    callbackPath: "/auth/naver-callback.html",
    loginEndpoint: "https://asia-northeast3-iseohyun.cloudfunctions.net/naverLogin"
  }
};

// Re-export for backward compatibility (modules that import ADMIN_EMAIL from auth.js)
export const ADMIN_EMAIL = ADMIN_EMAILS[0];
export { DEADLINE_ISO };

let currentUser = null;
let toastHandler = null;
let authChangeCallbacks = [];

// Dynamic Permissions State from Firestore (config/permissions)
let permissionState = {
  masterAdmin: "iseohyun@hanmail.net",
  adminEmails: [...ADMIN_EMAILS],
  admins: {
    "iseohyun@hanmail.net": {
      role: "master",
      name: "최고 관리자",
      permissions: { attendance: true, roster: true, operation: true, calendar: true, adminManage: true }
    }
  },
  attendanceEdit: "all",   // 'all' | 'admin'
  rosterEdit: "admin",     // 'admin' | 'all'
  operationView: "all",    // 'all' | 'admin' (운영기록 열람 권한)
  operationEdit: "admin"   // 'admin' | 'all' (운영기록 편집 권한)
};

// Start listening to config/permissions in Firestore
try {
  const permDocRef = doc(db, "config", "permissions");
  onSnapshot(permDocRef, (snap) => {
    if (snap.exists()) {
      const data = snap.data();
      const master = data.masterAdmin || "iseohyun@hanmail.net";
      const emails = Array.isArray(data.adminEmails) 
        ? data.adminEmails.map(e => String(e).toLowerCase().trim()) 
        : [...ADMIN_EMAILS];
      if (!emails.includes(master.toLowerCase().trim())) {
        emails.unshift(master.toLowerCase().trim());
      }

      // Restore or build granular admins map
      const adminsMap = data.admins && typeof data.admins === 'object' ? { ...data.admins } : {};
      // Ensure master admin has full permissions
      adminsMap[master.toLowerCase().trim()] = {
        role: "master",
        name: (adminsMap[master.toLowerCase().trim()] && adminsMap[master.toLowerCase().trim()].name) || "최고 관리자",
        permissions: { attendance: true, roster: true, operation: true, calendar: true, adminManage: true }
      };

      // Ensure any email in adminEmails exists in admins map
      emails.forEach(em => {
        if (!adminsMap[em]) {
          adminsMap[em] = {
            role: "manager",
            name: em.split('@')[0],
            permissions: { attendance: true, roster: true, operation: true, calendar: true, adminManage: false }
          };
        }
      });

      permissionState = {
        masterAdmin: master,
        adminEmails: emails,
        admins: adminsMap,
        attendanceEdit: data.attendanceEdit || "all",
        rosterEdit: data.rosterEdit || "admin",
        operationView: data.operationView || "all",
        operationEdit: data.operationEdit || "admin"
      };
    }
    applyAuthState();
  }, (err) => {
    console.warn("Firestore config/permissions listener warning:", err);
  });
} catch (e) {
  console.warn("Could not attach permissions listener:", e);
}

export function getPermissionState() {
  return { ...permissionState };
}

export function isDeadlineExpired() {
  return new Date() > new Date(DEADLINE_ISO);
}

export function getCurrentUser() {
  return currentUser;
}

export function isLoggedIn() {
  return currentUser !== null;
}

export function isAdmin() {
  if (!currentUser || !currentUser.email) return false;
  const userEmail = currentUser.email.toLowerCase().trim();
  return permissionState.adminEmails.includes(userEmail) || ADMIN_EMAILS.includes(userEmail);
}

export function isMasterAdmin() {
  if (!currentUser || !currentUser.email) return false;
  return currentUser.email.toLowerCase().trim() === permissionState.masterAdmin.toLowerCase().trim();
}

export function hasPermission(permKey) {
  if (!currentUser || !currentUser.email) return false;
  const userEmail = currentUser.email.toLowerCase().trim();
  if (isMasterAdmin()) return true; // Master Admin has all permissions
  if (!isAdmin()) return false;

  const adminDetail = permissionState.admins && permissionState.admins[userEmail];
  if (adminDetail && adminDetail.permissions) {
    return adminDetail.permissions[permKey] === true;
  }
  // Fallback for legacy admin without explicit flags: true
  return true;
}

export function canEditAttendance() {
  if (permissionState.attendanceEdit === 'all') return true;
  return hasPermission('attendance');
}

export function isAttendanceEditAllowed() {
  return canEditAttendance(); // Backward compatible alias
}

export function canEditRecords() {
  if (hasPermission('roster')) {
    return true; // Roster manager can always edit records even after deadline
  }
  if (isDeadlineExpired()) {
    return false; // After deadline: non-managers cannot edit records
  }
  return permissionState.rosterEdit === 'all'; // Depends on dynamic policy
}

export function canViewOperationNotes() {
  if (permissionState.operationView === 'all') return true;
  return isAdmin() || hasPermission('operation');
}

export function canEditOperationNotes() {
  if (permissionState.operationEdit === 'all') return true;
  return hasPermission('operation');
}

export function canEditCalendar() {
  return hasPermission('calendar');
}

export function canManageAdmins() {
  if (isMasterAdmin()) return true;
  return hasPermission('adminManage');
}

export function formatUserDisplayName(user) {
  if (!user) return '';
  let name = user.displayName || '';
  if (!name && user.email) {
    if (user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
      name = '이서현';
    } else {
      name = user.email.split('@')[0];
    }
  }
  // Strip parentheses and square brackets (괄호 별명 생략)
  name = name.replace(/\s*\([^)]*\)\s*/g, '').trim();
  name = name.replace(/\s*\[[^\]]*\]\s*/g, '').trim();
  return name.slice(0, 3) || '사용자';
}

export async function loginWithGoogle() {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const user = result.user;
    const shortName = formatUserDisplayName(user);
    const admin = user.email && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    
    if (admin) {
      if (toastHandler) toastHandler(`👑 관리자 '${shortName}' 님 환영합니다.`);
    } else {
      if (toastHandler) toastHandler(`🏊 '${shortName}' 님 환영합니다.`);
    }
    return user;
  } catch (error) {
    if (error.code === 'auth/popup-closed-by-user' || error.code === 'auth/cancelled-popup-request') {
      return null;
    }
    console.error('Google 로그인 상세 에러:', {
      code: error.code,
      message: error.message,
      email: error.customData?.email || error.email,
      credential: error.credential,
      errorObj: error
    });

    if (toastHandler) {
      toastHandler(`⚠️ Google 로그인 실패 [${error.code || 'ERROR'}]: ${error.message || ''}`);
    }
    return null;
  }
}

function waitForOAuthCode(popup, state, providerName) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, val) => {
      if (done) return;
      done = true;
      window.removeEventListener("message", onMessage);
      clearInterval(timer);
      fn(val);
    };
    const onMessage = (e) => {
      const data = e.data;
      if (e.origin !== window.location.origin || !data || data.type !== "oauth-callback") return;
      if (data.state !== state) return finish(reject, new Error("로그인 요청이 일치하지 않습니다. 다시 시도해 주세요."));
      if (data.error) return finish(reject, new Error(`${providerName} 로그인이 취소되었거나 거절되었습니다.`));
      if (!data.code) return finish(reject, new Error(`${providerName} 인가 코드를 받지 못했습니다.`));
      finish(resolve, data.code);
    };
    const timer = setInterval(() => {
      if (popup.closed) {
        setTimeout(() => finish(reject, new Error(`${providerName} 로그인 창을 닫았습니다.`)), 500);
      }
    }, 500);
    window.addEventListener("message", onMessage);
  });
}

export async function loginWithOAuthProvider(providerKey) {
  const conf = OAUTH_PROVIDERS[providerKey];
  if (!conf) throw new Error("지원하지 않는 로그인 방식입니다.");

  const redirectUri = window.location.origin + conf.callbackPath;
  const state = Array.from(window.crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
  const url = `${conf.authorizeUrl}?${new URLSearchParams({
    response_type: "code",
    client_id: conf.clientId,
    redirect_uri: redirectUri,
    state
  })}`;

  const popup = window.open(url, `${providerKey}-login`, "width=480,height=720");
  if (!popup) {
    alert(`팝업이 차단되어 ${conf.name} 로그인 창을 열지 못했습니다. 팝업을 허용해 주세요.`);
    return null;
  }

  try {
    const code = await waitForOAuthCode(popup, state, conf.name);
    const res = await fetch(conf.loginEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, state, redirectUri })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.token) {
      throw new Error(body.error || `${conf.name} 로그인 서버 응답 오류 (${res.status})`);
    }
    const cred = await signInWithCustomToken(auth, body.token);
    return cred.user;
  } catch (err) {
    console.warn(`${conf.name} 로그인 오류:`, err);
    if (err && err.message && !err.message.includes("창을 닫았습니다")) {
      alert(`${conf.name} 로그인 실패: ${err.message}`);
    }
    return null;
  }
}

export function loginWithKakao() {
  return loginWithOAuthProvider("kakao");
}

export function loginWithNaver() {
  return loginWithOAuthProvider("naver");
}

export async function logoutUser() {
  try {
    await signOut(auth);
    if (toastHandler) toastHandler('로그아웃되었습니다.');
  } catch (error) {
    console.error('로그아웃 에러:', error);
    if (toastHandler) toastHandler('⚠️ 로그아웃 중 오류가 발생했습니다.');
  }
}

export function applyAuthState() {
  const admin = isAdmin();
  const editable = canEditRecords();
  const logged = isLoggedIn();

  if (admin) {
    document.body.classList.add('is-admin');
  } else {
    document.body.classList.remove('is-admin');
  }

  if (!editable) {
    document.body.classList.add('is-readonly');
  } else {
    document.body.classList.remove('is-readonly');
  }

  // Dispatch auth state event
  window.dispatchEvent(new CustomEvent('gmdc:auth-change', { 
    detail: { 
      isLoggedIn: logged, 
      isAdmin: admin, 
      canEdit: editable,
      user: currentUser 
    } 
  }));

  // Trigger registered callbacks
  authChangeCallbacks.forEach(cb => {
    try {
      cb({ isLoggedIn: logged, isAdmin: admin, canEdit: editable, user: currentUser });
    } catch (e) {
      console.error('Auth callback error:', e);
    }
  });
}

export function initAuth(options = {}) {
  if (options.showToast) toastHandler = options.showToast;
  if (options.onAuthChange) authChangeCallbacks.push(options.onAuthChange);

  // Listen to Firebase Auth state changes
  onAuthStateChanged(auth, (user) => {
    currentUser = user;
    applyAuthState();
  });
}
