// ==========================================================================
// Swimmers - Service Worker (Standalone PWA + Background Web Push)
// 캐시 충돌을 방지하기 위해 네트워크 우선(Network-Only Pass-Through)으로 동작하며,
// 앱이 닫혀 있거나 화면이 꺼진 상태에서도 OS 호출 푸시 알림을 수신·표시합니다.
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

// 백그라운드 웹 푸시(FCM data-only payload) 수신
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (err) {
    payload = { data: { body: event.data ? event.data.text() : "" } };
  }
  const data = payload.data || payload.notification || {};
  const title = data.title || "Swimmers 호출 알람";
  const body = data.body || "소집 호출이 도착했습니다.";
  const targetUrl = data.url || "/";
  const tag = data.tag || "swimmers-call";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      // 앱이 이미 화면에 열려(visible) 있으면 포그라운드 10초 묶음 배너가 알림을 처리하므로 중복 OS 알림 생략
      const hasVisibleClient = clients.some((c) => c.visibilityState === "visible");
      if (hasVisibleClient) return;

      return self.registration.showNotification(title, {
        body,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag,
        renotify: true,
        vibrate: [200, 100, 200],
        data: { url: targetUrl }
      });
    })
  );
});

// 알림 클릭 시 열려 있는 Swimmers 창을 앞으로 가져오거나 새 창으로 열기
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let url = new URL("/", self.location.origin).href;
  try {
    const candidate = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
    if (candidate.origin === self.location.origin) url = candidate.href;
  } catch (err) {}

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((c) => new URL(c.url).origin === self.location.origin && "focus" in c);
      if (existing) return existing.focus();
      return self.clients.openWindow(url);
    })
  );
});
