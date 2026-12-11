// teiachat service worker: only for notifications (no offline cache).
//
// The server sends a push (encrypted end to end to this browser) when you're not in front of the
// chat. Every push shows a notification — iOS revokes the permission of sites that push silently.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data?.json() ?? {}; } catch { d = { body: e.data?.text() }; }
  e.waitUntil((async () => {
    await self.registration.showNotification(d.title || "teiachat", {
      body: d.body || "Nova mensagem",
      tag: d.tag || "teia",
      renotify: true,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: d.url || "/", channelId: d.channelId || null },
    });
    const n = (await self.registration.getNotifications()).length;
    try { await self.navigator.setAppBadge?.(n); } catch {}
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { url = "/", channelId = null } = e.notification.data || {};
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) {
      win.postMessage({ t: "open", channelId });
      return win.focus();
    }
    return self.clients.openWindow(url);
  })());
});
