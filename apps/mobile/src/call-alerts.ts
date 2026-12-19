import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api, getToken, hydrateToken } from "./api";
import { callAlertHandler, callAlertRoom } from "@logoshome/shared";

const path = "/v1/calls/push";
export async function toggleCallPush(enabled: boolean) {
  if (!enabled) {
    await api(path, { method: "DELETE" });
    return;
  }
  const kind = Platform.OS;
  if ((kind !== "ios" && kind !== "android") || !(await api<Record<string, boolean>>(path))[kind])
    throw new Error("unavailable");
  if (kind === "android")
    await Notifications.setNotificationChannelAsync("incoming-calls", {
      name: "LogosHome · Calls",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 300, 140, 300],
      sound: "default",
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });
  if (!(await Notifications.requestPermissionsAsync()).granted) throw new Error("denied");
  const { data: token } = await Notifications.getDevicePushTokenAsync();
  await api(path, { method: "POST", body: JSON.stringify({ kind, app: "mobile", token }) });
}

export function listenForCalls(open: (id: string) => void) {
  let active = true;
  const receive = callAlertHandler(open);
  const ready = hydrateToken();
  const handle = async (data: Record<string, unknown>) => {
    await ready;
    if (active && getToken()) receive(data);
  };
  const tapped = (res: Notifications.NotificationResponse | null) => {
    if (!res || res.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const data = res.notification.request.content.data;
    if (data?.kind !== "incoming-call") return;
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    void handle(data);
  };
  const refresh = async ({ data }: Notifications.DevicePushToken) => {
    await ready;
    if (active && getToken() && typeof data === "string")
      await api(path, {
        method: "PATCH",
        body: JSON.stringify({ kind: Platform.OS, app: "mobile", token: data }),
      });
  };
  const listeners = [
    Notifications.addNotificationResponseReceivedListener(tapped),
    Notifications.addNotificationReceivedListener((n) => void handle(n.request.content.data)),
    Notifications.addPushTokenListener((token) => void refresh(token).catch(() => {})),
  ];
  tapped(Notifications.getLastNotificationResponse());
  void ready
    .then(async () => {
      if (!active || !getToken()) return;
      const config = await api<Record<string, boolean>>(path);
      if (
        config.registered &&
        config[Platform.OS] &&
        (await Notifications.getPermissionsAsync()).granted
      )
        await refresh(await Notifications.getDevicePushTokenAsync());
    })
    .catch(() => {});
  return () => {
    active = false;
    listeners.forEach((listener) => listener.remove());
  };
}

Notifications.setNotificationHandler({
  handleNotification: async ({ request }) => {
    const show = !!callAlertRoom(request.content.data);
    return {
      shouldShowBanner: show,
      shouldShowList: show,
      shouldPlaySound: show,
      shouldSetBadge: false,
    };
  },
});
