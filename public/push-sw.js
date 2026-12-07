/* BURG. Background Web Push & Notification Service Worker Handler */

self.addEventListener('message', (event) => {
  if (event?.data && event.data.type === 'SKIP_WAITING' && typeof self.skipWaiting === 'function') {
    self.skipWaiting();
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    try {
      payload = { body: event.data ? event.data.text() : '' };
    } catch {
      payload = {};
    }
  }

  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : 'BURG.';
  const body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim()
      : 'A new episode alert is available.';
  const icon =
    typeof payload.icon === 'string' && payload.icon.trim()
      ? payload.icon.trim()
      : '/pwa-192x192.png';
  const badge =
    typeof payload.badge === 'string' && payload.badge.trim()
      ? payload.badge.trim()
      : '/pwa-192x192.png';
  const tag =
    typeof payload.tag === 'string' && payload.tag.trim()
      ? payload.tag.trim()
      : `burg-push-${Date.now()}`;
  const url =
    typeof payload.url === 'string' && payload.url.startsWith('/')
      ? payload.url
      : '/';
  const mediaId = typeof payload.mediaId === 'string' ? payload.mediaId : undefined;
  const episodeNumber =
    typeof payload.episodeNumber === 'number' ? payload.episodeNumber : undefined;

  const options = {
    body,
    icon,
    badge,
    tag,
    renotify: true,
    vibrate: [120, 60, 120],
    timestamp: Date.now(),
    data: { url, mediaId, episodeNumber },
  };

  if (typeof payload.image === 'string' && /^https?:\/\//i.test(payload.image)) {
    options.image = payload.image;
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawData = event.notification?.data || {};
  const targetUrl =
    typeof rawData.url === 'string' && rawData.url.startsWith('/')
      ? rawData.url
      : '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if ('focus' in client) {
            try {
              client.postMessage({
                type: 'BURG_OPEN_NOTIFICATION',
                data: rawData,
              });
            } catch {
              // Ignore postMessage failure
            }
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
