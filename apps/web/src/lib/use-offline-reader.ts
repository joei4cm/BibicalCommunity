import { useEffect, useState } from "react";

export function useOfflineReader(enabled: boolean) {
  const [state, setState] = useState<"preparing" | "ready" | "incomplete" | null>(null);
  useEffect(() => {
    if (!enabled || !import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    const sw = navigator.serviceWorker;
    let active = true;
    let revision = 0;
    let timer: number;
    let worker: ServiceWorker | null = null;
    const check = async () => {
      const request = ++revision;
      worker?.removeEventListener("statechange", check);
      worker = sw.controller;
      worker?.addEventListener("statechange", check);
      clearTimeout(timer);
      if (worker?.state !== "activated") {
        setState(navigator.onLine ? "preparing" : "incomplete");
        timer = window.setTimeout(() => setState("incomplete"), 90000);
        return;
      }
      // Read the cache directly. Fetching a missing pack would give a false
      // positive on a connected phone and force another download.
      try {
        const files = ["/index.html", "/corpus/cuvs-v1.pack"];
        const entries = await Promise.all(
          files.map((path) => caches.match(path, { ignoreSearch: true })),
        );
        if (active && request === revision)
          setState(entries.every((entry) => entry?.ok) ? "ready" : "incomplete");
      } catch {
        if (active && request === revision) setState("incomplete");
      }
    };
    void check();
    sw.addEventListener("controllerchange", check);
    const events = ["online", "offline", "focus", "pageshow"];
    for (const event of events) window.addEventListener(event, check);
    return () => {
      active = false;
      clearTimeout(timer);
      worker?.removeEventListener("statechange", check);
      sw.removeEventListener("controllerchange", check);
      for (const event of events) window.removeEventListener(event, check);
    };
  }, [enabled]);
  return state;
}
