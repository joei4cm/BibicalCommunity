import { useEffect, useRef, useState } from "react";
import { useOnline } from "../hooks/useOnline";

export const categories = ["bible", "study", "devotion", "app"] as const;
type Inventory = Record<(typeof categories)[number], { bytes: number; missing: number }>;
type State = "preparing" | "ready" | "incomplete" | "missing" | "repairing" | "failed";

function inventory(worker: ServiceWorker, repair: boolean) {
  return new Promise<Inventory>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (result?: Inventory) => {
      clearTimeout(timeout);
      port1.close();
      if (result && categories.every((key) => result[key]?.bytes > 0)) resolve(result);
      else reject(new Error("Offline inventory unavailable"));
    };
    const timeout = window.setTimeout(finish, repair ? 90000 : 8000);
    port1.onmessage = (e) => finish(e.data);
    port1.onmessageerror = () => finish();
    try {
      worker.postMessage({ type: "reader-library", repair }, [port2]);
    } catch {
      finish();
    }
  });
}

export function useOfflineReader(enabled: boolean) {
  const online = useOnline();
  const [state, setState] = useState<State | null>(null);
  const [groups, setGroups] = useState<Inventory>();
  const check = useRef<(repair?: boolean) => void>(() => {});

  useEffect(() => {
    if (
      !enabled ||
      import.meta.env.VITE_PACKAGED === "1" ||
      !import.meta.env.PROD ||
      !("serviceWorker" in navigator)
    )
      return;
    const sw = navigator.serviceWorker;
    let revision = 0;
    let timer: number;
    let worker: ServiceWorker | null = null;
    let busy = false;
    const refresh = () => void check.current();
    check.current = async (repair = false) => {
      if (busy && worker === sw.controller) return;
      const request = ++revision;
      worker?.removeEventListener("statechange", refresh);
      worker = sw.controller;
      worker?.addEventListener("statechange", refresh);
      clearTimeout(timer);
      busy = false;
      if (worker?.state !== "activated") {
        setGroups(undefined);
        setState(navigator.onLine ? "preparing" : "incomplete");
        timer = window.setTimeout(() => setState("incomplete"), 90000);
        return;
      }
      busy = repair;
      if (repair) setState("repairing");
      try {
        const snapshot = await inventory(worker, repair);
        if (request !== revision) return;
        setGroups(snapshot);
        const missing = categories.some((key) => snapshot[key].missing > 0);
        setState(missing ? (repair ? "failed" : "missing") : "ready");
      } catch {
        if (request === revision) {
          if (!repair) setGroups(undefined);
          setState(repair ? "failed" : "incomplete");
        }
      } finally {
        if (request === revision) busy = false;
      }
    };
    refresh();
    sw.addEventListener("controllerchange", refresh);
    const events = ["online", "offline", "focus", "pageshow"];
    for (const event of events) window.addEventListener(event, refresh);
    return () => {
      ++revision;
      check.current = () => {};
      clearTimeout(timer);
      worker?.removeEventListener("statechange", refresh);
      sw.removeEventListener("controllerchange", refresh);
      for (const event of events) window.removeEventListener(event, refresh);
    };
  }, [enabled]);

  return {
    state,
    groups,
    online,
    refresh: () => check.current(),
    repair: () => check.current(true),
  };
}
