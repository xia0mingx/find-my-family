/* global self */
// Service worker for place alerts. Registered by hooks/usePushSubscription.ts.
//
// This file is served as-is from /sw.js — it is not bundled, so keep it plain
// ES5-compatible JS with no imports.

self.addEventListener("install", function () {
  // Take over immediately rather than waiting for existing tabs to close;
  // there is no cached asset strategy here that an old worker could conflict
  // with.
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", function (event) {
  var payload = { title: "Find My Family", body: "", url: "/" };
  try {
    if (event.data) payload = Object.assign(payload, event.data.json());
  } catch {
    // A malformed payload should still surface something rather than nothing.
    payload.body = "New activity in your circle.";
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      // Collapses repeat alerts for the same member+place instead of stacking.
      tag: payload.tag || undefined,
      data: { url: payload.url },
      badge: undefined,
      icon: undefined,
    }),
  );
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var target = (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(function (windowClients) {
        // Focus an existing tab on this circle if one is open.
        for (var i = 0; i < windowClients.length; i += 1) {
          var client = windowClients[i];
          if (client.url.indexOf(target) !== -1 && "focus" in client) {
            return client.focus();
          }
        }
        return self.clients.openWindow(target);
      }),
  );
});
