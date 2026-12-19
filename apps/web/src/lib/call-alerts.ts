import { api } from "./api";
import { loadNotifyPrefs, requestNotificationPermission } from "./notify";

export function nativePlatform() {
  const platform = (
    window as Window & { Capacitor?: { getPlatform?: () => string } }
  ).Capacitor?.getPlatform?.();
  return platform === "ios" || platform === "android" ? platform : null;
}

const path = "/v1/calls/push";
export async function enableAlerts(calls: boolean) {
  const kind = nativePlatform();
  if (!kind) {
    const permission = await requestNotificationPermission();
    if (permission !== "granted" || !calls) return permission;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return "unsupported";
    const { web } = await api<{ web: string | null }>(path);
    const sw = await navigator.serviceWorker.getRegistration();
    if (!web || !sw?.active) return "unavailable";
    const sub =
      (await sw.pushManager.getSubscription()) ??
      (await sw.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: web,
      }));
    await api(path, { method: "POST", body: JSON.stringify({ kind: "web", ...sub.toJSON() }) });
    return "granted";
  }
  const config = await api<Record<string, boolean>>(path);
  if (!calls || !config[kind]) return "unavailable";
  if (kind === "android") {
    const { callAudio } = await import("./call-output");
    if (!(await (await callAudio()).available()).push) return "unavailable";
  }
  const { PushNotifications: push } = await import("@capacitor/push-notifications");
  if ((await push.requestPermissions()).receive !== "granted") return "denied";
  if (kind === "android")
    await push.createChannel({
      id: "incoming-calls",
      name: "LogosHome · Calls",
      importance: 5,
      visibility: 0,
      vibration: true,
    });
  let finish!: (token: string) => void;
  const token = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const registered = await push.addListener("registration", (t) => finish(t.value));
  const error = await push.addListener("registrationError", () => finish(""));
  const timer = setTimeout(() => finish(""), 10000);
  try {
    await push.register();
    const value = await token;
    if (!value || !loadNotifyPrefs().notifyCalls) return "unavailable";
    await api(path, { method: "POST", body: JSON.stringify({ kind, app: "shell", token: value }) });
    return "granted";
  } finally {
    clearTimeout(timer);
    await registered.remove();
    await error.remove();
  }
}

export async function disableCallAlerts() {
  await api(path, { method: "DELETE" });
  if (!nativePlatform() && "serviceWorker" in navigator) {
    const reg = await navigator.serviceWorker.getRegistration();
    await (await reg?.pushManager?.getSubscription())?.unsubscribe();
  }
}

export function onCallAlert(wake: (id: string) => void) {
  const handle = (data?: Record<string, unknown>) => {
    if (
      loadNotifyPrefs().notifyCalls &&
      data?.kind === "incoming-call" &&
      typeof data.conversationId === "string" &&
      Number(data.expires) > Date.now()
    )
      wake(data.conversationId);
  };
  const message = (event: MessageEvent) => handle(event.data);
  navigator.serviceWorker?.addEventListener("message", message);
  const listeners = nativePlatform()
    ? import("@capacitor/push-notifications")
        .then(({ PushNotifications: p }) =>
          Promise.all([
            p.addListener("pushNotificationActionPerformed", (e) => handle(e.notification.data)),
            p.addListener("pushNotificationReceived", (e) => handle(e.data)),
          ]),
        )
        .catch(() => [])
    : null;
  return () => {
    navigator.serviceWorker?.removeEventListener("message", message);
    void listeners?.then((items) => items.forEach((item) => void item.remove()));
  };
}

export function closeCallAlert(id: string) {
  if (nativePlatform()) {
    void import("@capacitor/push-notifications")
      .then(async ({ PushNotifications: p }) => {
        const { notifications } = await p.getDeliveredNotifications();
        const matching = notifications.filter(
          (n) => n.data?.conversationId === id && n.data.kind === "incoming-call",
        );
        if (matching.length) await p.removeDeliveredNotifications({ notifications: matching });
      })
      .catch(() => {});
  } else {
    void navigator.serviceWorker
      ?.getRegistration()
      .then(async (reg) => {
        for (const n of (await reg?.getNotifications?.({ tag: "lh-call-" + id })) ?? []) n.close();
      })
      .catch(() => {});
  }
}
