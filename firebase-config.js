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

export const firebaseApp = getApps().some(a => a.name === "[DEFAULT]")
  ? getApp()
  : initializeApp(FIREBASE_CONFIG);

export const authFirebaseApp = getApps().some(a => a.name === "iseohyun-auth")
  ? getApp("iseohyun-auth")
  : initializeApp(ISEOHYUN_AUTH_CONFIG, "iseohyun-auth");
