import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";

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
  let last = "";
  const receive = (res: Notifications.NotificationResponse | null) => {
    if (!res) return;
    const { identifier, content } = res.notification.request;
    const data = content.data;
    if (last === identifier || data.kind !== "incoming-call" || typeof data.conversationId !== "string")
      return;
    last = identifier;
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    if (Number(data.expires) > Date.now()) open(data.conversationId);
  };
  const listener = Notifications.addNotificationResponseReceivedListener(receive);
  receive(Notifications.getLastNotificationResponse());
  return () => listener.remove();
}

Notifications.setNotificationHandler({
  handleNotification: async ({ request }) => {
    const show =
      request.content.data.kind === "incoming-call" &&
      Number(request.content.data.expires) > Date.now();
    return {
      shouldShowBanner: show,
      shouldShowList: show,
      shouldPlaySound: show,
      shouldSetBadge: false,
    };
  },
});
