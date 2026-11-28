// ==========================================================================
// Swimmers - Firebase App Singletons
// - firebaseApp: gmdc-swim-records (Firestore 대회 데이터 DB 유지)
// - authFirebaseApp: iseohyun (구글·카카오·네이버 통합 로그인 Auth)
// ==========================================================================

import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBA0ykFrEfU9YS33Zp_HNf3OnBX39WCEkA",
  authDomain: "gmdc-swim-records.firebaseapp.com",
  projectId: "gmdc-swim-records",
  storageBucket: "gmdc-swim-records.firebasestorage.app",
  messagingSenderId: "4329922661",
  appId: "1:4329922661:web:e0799bb08d37fd1e12668c",
  measurementId: "G-5H98EB7ZSP"
};

export const ISEOHYUN_AUTH_CONFIG = {
  apiKey: "AIzaSyBu8rZQ_E_LKiGXu9jeIWn5FCPU7cWu734",
  authDomain: "iseohyun.firebaseapp.com",
  projectId: "iseohyun",
  messagingSenderId: "480884385518",
  appId: "1:480884385518:web:e624e46512c8c3834675ff"
};

// iseohyun 프로젝트 웹 푸시 공개 키(VAPID) 및 Swimmers 백그라운드 푸시 엔드포인트
export const ISEOHYUN_VAPID_KEY = "BNlporOtHfs_Yv9hk3zEPcstxqjIBLFXJU9XnIMLUukvzZU-6VutRb_zGD55soGm5EtBKNiQQMVdZ560kpEneSM";
export const SWIMMERS_PUSH_ENDPOINT = "https://asia-northeast3-iseohyun.cloudfunctions.net/swimmersPush";

export const firebaseApp = getApps().some(a => a.name === "[DEFAULT]")
  ? getApp()
  : initializeApp(FIREBASE_CONFIG);

export const authFirebaseApp = getApps().some(a => a.name === "iseohyun-auth")
  ? getApp("iseohyun-auth")
  : initializeApp(ISEOHYUN_AUTH_CONFIG, "iseohyun-auth");
