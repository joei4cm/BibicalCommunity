// Loaded by Workbox even when the PWA window is suspended or closed.
self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data.json();
  } catch {
    return;
  }
  if (data?.kind !== "incoming-call" || !(Number(data.expires) > Date.now())) return;
  const { conversationId, expires } = data;
  event.waitUntil(
    self.registration.showNotification("LogosHome", {
      body: "来电 · Incoming call",
      tag: "lh-call-" + conversationId,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      vibrate: [260, 140, 260, 140, 260],
      data: { conversationId, expires },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  if (!event.notification.tag.startsWith("lh-call-")) return;
  event.notification.close();
  const { conversationId, expires } = event.notification.data || {};
  const room = Number(expires) > Date.now() ? conversationId : null;
  event.waitUntil(
    (async () => {
      const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const page = pages.find((p) => new URL(p.url).pathname.startsWith("/app/"));
      if (page) {
        await page.focus();
        if (room) page.postMessage({ kind: "incoming-call", conversationId: room, expires });
        return;
      }
      await self.clients.openWindow(
        "/app/chat" + (room ? "?conversation=" + encodeURIComponent(room) : ""),
      );
    })(),
  );
});
