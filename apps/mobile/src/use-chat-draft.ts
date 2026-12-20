import { useMemo, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { getRandomValues, randomUUID } from "expo-crypto";
import { bytesToHex, hexToBytes } from "@noble/ciphers/utils.js";
import { createDraftDisk, emptyDraft } from "./chat-drafts";
import { DRAFT_KEY } from "./secure-kv";

const random = (size: number) => getRandomValues(new Uint8Array(size));
const thread = createDraftDisk({
  read: (name) => AsyncStorage.getItem(name),
  write: (name, data) =>
    data === null ? AsyncStorage.removeItem(name) : AsyncStorage.setItem(name, data),
  async key() {
    // No fallback to the unprotected storage used for ciphertext.
    const stored = await SecureStore.getItemAsync(DRAFT_KEY);
    if (stored) return hexToBytes(stored);
    const key = random(32);
    await SecureStore.setItemAsync(DRAFT_KEY, bytesToHex(key));
    return key;
  },
  random,
  uuid: randomUUID,
});

const inactive = { subscribe: () => () => {}, read: () => emptyDraft };
export function useChatDraft(server: string, account: string | null, id: string | null) {
  const cache = useMemo(() => new Map<string, ReturnType<typeof thread>>(), [server, account]);
  let store = id ? cache.get(id) : undefined;
  if (id && account && !store) {
    store = thread(server, account, id);
    cache.set(id, store);
  }
  const current = store ?? inactive;
  const snapshot = useSyncExternalStore(current.subscribe, current.read);
  return { store, snapshot };
}
