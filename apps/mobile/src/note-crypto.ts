// Compatible with the existing AES-256-GCM note JWK and envelope. Hermes
// does not require a WebCrypto polyfill. Never fall back to Math.random.
import { gcm } from "@noble/ciphers/aes.js";
import { utf8ToBytes, bytesToUtf8 } from "@noble/ciphers/utils.js";
import { getRandomBytes } from "expo-crypto";
import { bytesToB64, b64ToBytes } from "./crypto-polyfill";
import { kvGet, kvSet } from "./secure-kv";

export const NOTE_KEY_STORAGE = "lh.noteKey.jwk";
const pending = new Map<string, Promise<Uint8Array>>();
async function readKey(name: string) {
  const { value } = await kvGet(name);
  if (value) {
    const { k, kty } = JSON.parse(value);
    if (kty !== "oct" || typeof k !== "string" || !/^[\w-]{43}$/.test(k))
      throw Error("invalid_note_key");
    return b64ToBytes(k.replace(/-/g, "+").replace(/_/g, "/"));
  }
  const key = getRandomBytes(32);
  const k = bytesToB64(key).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const storage = await kvSet(
    name,
    JSON.stringify({ k, kty: "oct", alg: "A256GCM", ext: true, key_ops: ["encrypt", "decrypt"] }),
  );
  if (storage === "memory") throw Error("note_key_not_persisted");
  return key;
}
function loadKey(name: string) {
  const active = pending.get(name);
  if (active) return active;
  const task = readKey(name).finally(() => pending.delete(name));
  pending.set(name, task);
  return task;
}
function seal(key: Uint8Array, value: unknown, aad?: string) {
  const iv = getRandomBytes(12);
  const sealed = gcm(key, iv, aad ? utf8ToBytes(aad) : undefined).encrypt(
    utf8ToBytes(JSON.stringify(value)),
  );
  return { ciphertext: bytesToB64(sealed), iv: bytesToB64(iv) };
}
function open<T>(key: Uint8Array, ciphertext: string, iv: string, aad?: string): T {
  const plain = gcm(key, b64ToBytes(iv), aad ? utf8ToBytes(aad) : undefined).decrypt(
    b64ToBytes(ciphertext),
  );
  return JSON.parse(bytesToUtf8(plain)) as T;
}
export async function encryptJson(value: unknown, aad?: string) {
  return seal(await loadKey(NOTE_KEY_STORAGE), value, aad);
}
export async function decryptJson<T>(ciphertext: string, iv: string, aad?: string): Promise<T> {
  return open<T>(await loadKey(NOTE_KEY_STORAGE), ciphertext, iv, aad);
}
export function journalCipher<T = import("@logoshome/bible").StudyEntry>(
  name: () => Promise<string>,
): import("@logoshome/bible").DeviceCipher<T> {
  let key: Promise<Uint8Array> | undefined;
  const load = () =>
    (key ??= name()
      .then(loadKey)
      .catch((error) => {
        key = undefined;
        throw error;
      }));
  return {
    async seal(data, aad) {
      return seal(await load(), data, aad);
    },
    async open(ciphertext, iv, aad) {
      return open<T>(await load(), ciphertext, iv, aad);
    },
  };
}
