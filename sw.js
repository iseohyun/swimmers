// ==========================================================================
// Swimmers - Minimal Service Worker for Standalone PWA Installability
// 캐시 충돌을 방지하기 위해 네트워크 우선(Network-Only Pass-Through)으로 동작
// ==========================================================================

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(fetch(event.request));
});
