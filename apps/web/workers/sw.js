// The same worker handles offline navigation, public corpus caching and calls.
import { cacheNames, clientsClaim } from "workbox-core";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  getCacheKeyForURL,
  precacheAndRoute,
} from "workbox-precaching";
import { registerRoute, NavigationRoute } from "workbox-routing";
import { StaleWhileRevalidate } from "workbox-strategies";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";

self.importScripts("/call-push.js");
const manifest = self.__WB_MANIFEST;
self.skipWaiting();
clientsClaim();
precacheAndRoute(manifest);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html")));
registerRoute(
  ({ url }) =>
    /\/v1\/bible\/(chapter|corpus-revision\/|translations|corpus-catalog)/.test(url.pathname),
  new StaleWhileRevalidate({
    cacheName: "lh-bible-pd",
    plugins: [
      new ExpirationPlugin({ maxEntries: 800, maxAgeSeconds: 60 * 60 * 24 * 30 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  }),
);

// Only immutable build entries can be repaired. Never accept URLs or cache
// names from clients, and never access runtime API caches, tokens or IndexedDB.
const files = manifest
  .filter((entry) => entry.repairHash)
  .map((entry) => {
    const url = new URL(entry.url, self.location.href);
    const group = url.pathname.startsWith("/corpus/")
      ? "bible"
      : url.pathname.startsWith("/study/")
        ? "study"
        : url.pathname.startsWith("/devotion/")
          ? "devotion"
          : "app";
    return { ...entry, url: url.href, key: getCacheKeyForURL(url.href), group };
  });

async function inspect(cache) {
  const present = new Set((await cache.keys()).map((request) => request.url));
  const missing = [];
  const groups = {};
  for (const file of files) {
    const group = (groups[file.group] ??= { bytes: 0, missing: 0 });
    group.bytes += file.bytes;
    if (!present.has(file.key)) {
      group.missing += file.bytes;
      missing.push(file);
    }
  }
  return { groups, missing };
}

async function restore(cache) {
  if (!("integrity" in Request.prototype)) return;
  const { missing } = await inspect(cache);
  let failed = false;
  // Limit outstanding downloads on mobile. Leave successfully repaired entries
  // in place if the connection drops or an old build is no longer available.
  const next = async () => {
    while (!failed && missing.length) {
      const file = missing.shift();
      try {
        const response = await fetch(file.url, {
          cache: "no-store",
          credentials: "omit",
          mode: "same-origin",
          integrity: file.repairHash,
          signal: AbortSignal.timeout?.(20000),
        });
        if (!response.ok) throw new Error("Unavailable file");
        const contents = response.redirected
          ? new Response(response.body, { headers: response.headers })
          : response;
        await cache.put(file.key, contents);
      } catch {
        failed = true;
      }
    }
  };
  await Promise.all([next(), next(), next()]);
}

let repairing;
self.addEventListener("message", (event) => {
  const port = event.ports[0];
  if (!port || event.data?.type !== "reader-library") return;
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(cacheNames.precache);
        if (event.data.repair === true) {
          repairing ??= restore(cache).finally(() => {
            repairing = undefined;
          });
          await repairing;
        }
        port.postMessage((await inspect(cache)).groups);
      } catch {
        port.postMessage(null);
      }
    })(),
  );
});
