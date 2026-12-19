import { useEffect } from "react";
import { listenForCalls } from "../src/call-alerts";
import { Stack, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { LocaleProvider } from "../src/locale";

export default function RootLayout() {
  const router = useRouter();
  useEffect(() => {
    return listenForCalls((room) =>
      router.navigate({ pathname: "/messages", params: { room, wake: String(Date.now()) } }),
    );
  }, [router]);

  return (
    <LocaleProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }} />
    </LocaleProvider>
  );
}
