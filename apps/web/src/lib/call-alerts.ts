import { stopDeviceCalls, deviceCallsStopped } from "./auth-session";
import { callReadiness, deliveryCheck, wrongProject, type PushSetup } from "./call-readiness";
import { callAlertHandler } from "@logoshome/shared";
import { api, getToken, getApiBase } from "./api";
import { loadNotifyPrefs, requestNotificationPermission } from "./notify";

export function nativePlatform() {
  const platform = (
    window as Window & { Capacitor?: { getPlatform?: () => string } }
  ).Capacitor?.getPlatform?.();
  return platform === "ios" || platform === "android" ? platform : null;
}

export async function capabilities() {
  const { callAudio } = await import("./call-output");
  const { plugin } = await callAudio();
  return plugin.available();
}
export async function openCallSettings(target: "app" | "fullScreen" | "channel" | "battery") {
  const { plugin } = await (await import("./call-output")).callAudio();
  await plugin.callSettings?.({ target });
}
async function prepareCalls(prompt: boolean) {
  const { plugin } = await (await import("./call-output")).callAudio();
  try {
    return (await plugin.prepareCalls?.({ base: getApiBase(), prompt })) ?? {};
  } catch {
    return {};
  }
}
function registration(
  kind: "ios" | "android",
  token: string,
  info: Awaited<ReturnType<typeof capabilities>>,
  system: Awaited<ReturnType<typeof prepareCalls>>,
) {
  return JSON.stringify({
    kind,
    app: "shell",
    token,
    ...system,
    ...(kind === "ios"
      ? { environment: info.environment }
      : { nativeCalls: info.nativeCalls === true }),
  });
}

const path = "/v1/calls/push";
// Reading the setup must never register, request permission or change privacy.
export async function checkCallSetup() {
  return (await inspectCallSetup()).status;
}

export async function inspectCallSetup() {
  const kind = nativePlatform();
  const session = getToken();
  if (!kind || !session) return { status: null, delivery: null };
  const device = await capabilities();
  if (!device.push) return { status: "callBuildMissing" as const, delivery: null };
  const { PushNotifications: push } = await import("@capacitor/push-notifications");
  const [server, permission] = await Promise.all([
    api<PushSetup>(path, { cache: "no-store" }),
    push.checkPermissions(),
  ]);
  if (getToken() !== session) return { status: null, delivery: null };
  return {
    status: callReadiness(kind, device, server, permission.receive),
    delivery: deliveryCheck(device, server),
  };
}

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
    await api(path, {
      method: "POST",
      body: JSON.stringify({ kind: "web", ...sub.toJSON() }),
    });
    return "granted";
  }
  const session = getToken();
  if (!calls || !session) return "unavailable";
  const info = await capabilities();
  if (!info.push) return "callBuildMissing";
  const config = await api<PushSetup>(path);
  if (!config[kind]) return "callServerMissing";
  if (wrongProject(kind, info, config)) return "callWrongProject";
  if (config.notifyCalls === false) return "callSaveFirst";
  if (info.blocked) return "denied";
  const { PushNotifications: push } = await import("@capacitor/push-notifications");
  if ((await push.requestPermissions()).receive !== "granted") return "denied";
  // Create the native ringtone channel first. Keep the plugin for older shells.
  await deviceCallsStopped();
  if (getToken() !== session || !loadNotifyPrefs().notifyCalls) return "unavailable";
  const system = await prepareCalls(true);
  if (getToken() !== session || !loadNotifyPrefs().notifyCalls) return "unavailable";
  if (kind === "android" && info.nativeCalls)
    await push.createChannel({
      id: "incoming-calls",
      name: "加利利 · Calls",
      importance: 4,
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
    if (!value || !session || getToken() !== session || !loadNotifyPrefs().notifyCalls)
      return "unavailable";
    // Re-read after APNs registration. PushKit may have supplied or retired
    // its token while the regular notification permission dialog was open.
    const latest = kind === "ios" ? await prepareCalls(false) : system;
    if (getToken() !== session || !loadNotifyPrefs().notifyCalls) return "unavailable";
    await api(path, {
      method:
        config.renewalNeeded === kind || (config.systemCalls === "ios" && latest.voipPending)
          ? "PATCH"
          : "POST",
      body: registration(kind, value, info, latest),
    });
    if (getToken() !== session || !loadNotifyPrefs().notifyCalls) return "unavailable";
    // A PushKit token can arrive between the system prompt and the first POST.
    if (kind === "ios" && !latest.voipToken && (await prepareCalls(false)).voipToken)
      await push.register();
    const status = await checkCallSetup();
    return status === "callSystemRegistered" ? "granted" : (status ?? "unavailable");
  } finally {
    clearTimeout(timer);
    await registered.remove();
    await error.remove();
  }
}

export async function disableCallAlerts(keepMessages = false) {
  if (nativePlatform()) {
    const results = await Promise.allSettled([
      stopDeviceCalls(keepMessages),
      api(path, { method: "DELETE", keepalive: true }),
    ]);
    if (results.some((result) => result.status === "rejected")) throw new Error("pushUnavailable");
    return;
  }
  await api(path, { method: "DELETE" });
  if ("serviceWorker" in navigator) {
    const reg = await navigator.serviceWorker.getRegistration();
    await (await reg?.pushManager?.getSubscription())?.unsubscribe();
  }
}

export function onCallAlert(wake: (id: string) => void) {
  let active = true;
  const receive = callAlertHandler(wake);
  const handle = (data?: Record<string, unknown>) => {
    if (active && getToken() && loadNotifyPrefs().notifyCalls) receive(data);
  };
  const message = (event: MessageEvent) => handle(event.data);
  navigator.serviceWorker?.addEventListener("message", message);
  const kind = nativePlatform();
  const direct =
    kind === "android"
      ? import("./call-output")
          .then(({ callAudio }) => callAudio())
          .then(({ plugin }) => plugin.addListener("directRing", handle))
          .catch(() => undefined)
      : null;
  const listeners = kind
    ? import("@capacitor/push-notifications")
        .then(async ({ PushNotifications: p }) => {
          if (kind === "android" && !(await capabilities()).push) return [];
          // Renew only an existing opt-in. A cold start can race the first
          // network connection, and token rotation can happen while offline.
          let updating = Promise.resolve();
          let refreshing = false;
          let renewed = false;
          let retries = 0;
          let timer: ReturnType<typeof setTimeout> | undefined;
          const retry = () => {
            if (!active || timer || retries >= 3 || !navigator.onLine) return;
            timer = setTimeout(refresh, [2000, 5000, 15000][retries++]);
          };
          function refresh() {
            clearTimeout(timer);
            timer = undefined;
            const session = getToken();
            if (!kind || !session || !active || refreshing || !loadNotifyPrefs().notifyCalls)
              return;
            refreshing = true;
            void (async () => {
              const config = await api<PushSetup>(path, { cache: "no-store" });
              const device = await capabilities();
              if (
                (config.registered || config.renewalNeeded === kind) &&
                config.notifyCalls !== false &&
                config[kind] &&
                device.push &&
                !device.blocked &&
                !device.callsDisabled &&
                !wrongProject(kind, device, config) &&
                (await p.checkPermissions()).receive === "granted" &&
                active &&
                getToken() === session &&
                loadNotifyPrefs().notifyCalls
              )
                await p.register();
            })()
              .catch(retry)
              .finally(() => {
                refreshing = false;
              });
          }
          const subscriptions = await Promise.all([
            p.addListener("registrationError", retry),
            p.addListener("pushNotificationActionPerformed", (e) => {
              if (e.actionId === "tap") handle(e.notification.data);
            }),
            p.addListener("pushNotificationReceived", (e) => handle(e.data)),
            p.addListener("registration", ({ value }) => {
              if (!active || !getToken() || !loadNotifyPrefs().notifyCalls) return;
              const session = getToken();
              updating = updating
                .then(async () => {
                  if (!active || getToken() !== session || !loadNotifyPrefs().notifyCalls) return;
                  const info = await capabilities();
                  if (
                    !active ||
                    !info.push ||
                    info.blocked ||
                    info.callsDisabled ||
                    getToken() !== session ||
                    !loadNotifyPrefs().notifyCalls
                  )
                    return;
                  const system = await prepareCalls(false);
                  if (!active || getToken() !== session || !loadNotifyPrefs().notifyCalls) return;
                  const result = await api<{ expired?: boolean; updated?: boolean }>(path, {
                    method: "PATCH",
                    body: registration(kind, value, info, system),
                  });
                  if (!active || getToken() !== session || !loadNotifyPrefs().notifyCalls) return;
                  if (result?.expired && kind === "android" && !renewed) {
                    const { plugin } = await (await import("./call-output")).callAudio();
                    if (!active || getToken() !== session || !loadNotifyPrefs().notifyCalls) return;
                    await plugin.renewCallToken?.({ expired: value });
                    renewed = true;
                    if (active && getToken() === session && loadNotifyPrefs().notifyCalls)
                      await p.register();
                    return;
                  }
                  if (result?.updated) renewed = false;
                  retries = 0;
                  clearTimeout(timer);
                  timer = undefined;
                  if (active && getToken() === session)
                    window.dispatchEvent(new Event("lh:call-registration"));
                })
                .catch(retry);
            }),
          ]);
          if (kind === "ios") {
            const { plugin } = await (await import("./call-output")).callAudio();
            const events = plugin as unknown as {
              addListener(
                name: "voipChanged",
                cb: () => void,
              ): Promise<{ remove(): Promise<void> }>;
            };
            const rotated = await events
              .addListener("voipChanged", () => {
                const session = getToken();
                if (!active || !session || !loadNotifyPrefs().notifyCalls) return;
                void capabilities()
                  .then((device) => {
                    if (
                      active &&
                      !device.callsDisabled &&
                      getToken() === session &&
                      loadNotifyPrefs().notifyCalls
                    )
                      return p.register();
                  })
                  .catch(retry);
              })
              .catch(() => null);
            if (rotated) subscriptions.push(rotated);
          }
          // Mobile OSes suspend timers while locked and may never fire an
          // online event. Give each foreground session a fresh retry budget.
          const resume = () => {
            if (!document.hidden && navigator.onLine) {
              retries = 0;
              refresh();
            }
          };
          document.addEventListener("visibilitychange", resume);
          window.addEventListener("online", resume);
          subscriptions.push({
            remove: async () => {
              window.removeEventListener("online", resume);
              document.removeEventListener("visibilitychange", resume);
              clearTimeout(timer);
            },
          });
          refresh();
          return subscriptions;
        })
        .catch(() => [])
    : null;
  return () => {
    active = false;
    navigator.serviceWorker?.removeEventListener("message", message);
    void direct?.then((sub) => sub?.remove()).catch(() => {});
    void listeners?.then((items) => items.forEach((item) => void item.remove()));
  };
}

export function closeCallAlert(id: string, expires = 0) {
  if (nativePlatform() === "android" && expires) {
    // Match the original invitation, never cancel a newer ring for this room.
    void import("./call-output")
      .then(({ callAudio }) => callAudio())
      .then(({ plugin }) => plugin.dismissRing?.({ room: id, expires: String(expires) }))
      .catch(() => {});
  }
  if (nativePlatform()) {
    void import("@capacitor/push-notifications")
      .then(async ({ PushNotifications: p }) => {
        if (nativePlatform() === "android" && !(await capabilities()).push) return;
        const { notifications } = await p.getDeliveredNotifications();
        const matching = notifications.filter(
          (n) =>
            (!expires || !n.data?.expires || Number(n.data.expires) === expires) &&
            ((n.data?.conversationId === id && n.data.kind === "incoming-call") ||
              (nativePlatform() === "android" && n.tag === "lh-call-" + id)),
        );
        if (matching.length) await p.removeDeliveredNotifications({ notifications: matching });
      })
      .catch(() => {});
  } else {
    void navigator.serviceWorker
      ?.getRegistration()
      .then(async (reg) => {
        for (const n of (await reg?.getNotifications?.({
          tag: "lh-call-" + id,
        })) ?? [])
          n.close();
      })
      .catch(() => {});
  }
}
