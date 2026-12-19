import { useSyncExternalStore } from "react";

function subscribe(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

// A hint for background work only. User actions still handle network failures.
export function useOnline() {
  return useSyncExternalStore(subscribe, () => navigator.onLine !== false);
}
