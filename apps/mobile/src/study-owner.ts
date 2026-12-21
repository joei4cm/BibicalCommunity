import AsyncStorage from "@react-native-async-storage/async-storage";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { getApiBase, getToken, hydrateToken } from "./api";

// The token itself never leaves SecureStore for the study database.
// Bind a cached account ID to the exact session, including on offline launches.
const ownerKey = "lh.study.owner";
export async function rememberStudyOwner(token: string, userId?: string) {
  if (!userId) return;
  const stamp = await digestStringAsync(CryptoDigestAlgorithm.SHA256, token);
  if (getToken() === token) await AsyncStorage.setItem(ownerKey, JSON.stringify({ stamp, userId }));
}
export async function comparisonKey() {
  await hydrateToken();
  const token = getToken();
  if (!token) return "lh.study.compare.guest";
  const stamp = await digestStringAsync(CryptoDigestAlgorithm.SHA256, token);
  const stored = await AsyncStorage.getItem(ownerKey);
  let record: { stamp?: string; userId?: string } | null = null;
  try {
    if (stored) record = JSON.parse(stored);
  } catch {
    /* Use the isolated session scope. */
  }
  // Legacy installations may not know their account ID until the next sign-in.
  const scope =
    record?.stamp === stamp && typeof record.userId === "string"
      ? record.userId
      : "session." + stamp;
  return "lh.study.compare." + JSON.stringify([getApiBase(), scope]);
}
