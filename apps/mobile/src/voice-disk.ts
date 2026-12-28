import * as SQLite from "expo-sqlite";
import * as SecureStore from "expo-secure-store";
import { getRandomValues, randomUUID } from "expo-crypto";
import { gcm } from "@noble/ciphers/aes.js";
import { bytesToHex, hexToBytes, utf8ToBytes, bytesToUtf8 } from "@noble/ciphers/utils.js";
import type { VoiceDisk, VoiceRecord } from "@logoshome/shared";
import type { Clip } from "./VoiceMessage";
import { VOICE_KEY } from "./secure-kv";

let connection: Promise<SQLite.SQLiteDatabase> | undefined;
function database() {
  return (connection ??= (async () => {
    const db = await SQLite.openDatabaseAsync("lh-voice.db");
    await db.execAsync(
      "CREATE TABLE IF NOT EXISTS takes (id TEXT PRIMARY KEY, scope TEXT NOT NULL, nonce TEXT NOT NULL, data BLOB NOT NULL)",
    );
    return db;
  })().catch((e) => {
    connection = undefined;
    throw e;
  }));
}
async function secret() {
  const existing = await SecureStore.getItemAsync(VOICE_KEY);
  if (existing) return hexToBytes(existing);
  const key = getRandomValues(new Uint8Array(32));
  await SecureStore.setItemAsync(VOICE_KEY, bytesToHex(key));
  return key;
}

// Stored separately from text drafts so SQLite can atomically replace large
// recordings. The cleartext filename, duration and envelope are authenticated.
export function mobileVoiceDisk(server: string, account: string): VoiceDisk<Clip> {
  const scope = JSON.stringify([server, account]);
  const known = new Map<string, string>();
  const aad = (id: string) => utf8ToBytes(scope + ":" + id);
  return {
    uuid: randomUUID,
    async list(onError) {
      const db = await database();
      const rows = await db.getAllAsync<{ id: string; nonce: string; data: Uint8Array }>(
        "SELECT id,nonce,data FROM takes WHERE scope=?",
        scope,
      );
      if (!rows.length) return [];
      const key = await secret();
      const result: VoiceRecord<Clip>[] = [];
      for (const { id, nonce, data } of rows) {
        try {
          const item = JSON.parse(
            bytesToUtf8(gcm(key, hexToBytes(nonce), aad(id)).decrypt(data)),
          ) as VoiceRecord<Clip>;
          if (item.id !== id || (!item.text && !item.clip?.data)) throw new Error("invalid_take");
          known.set(id, nonce);
          result.push(item);
        } catch (error) {
          if (!onError) throw error;
          onError();
        }
      }
      return result;
    },
    async write(entry) {
      if (!entry.text && !entry.clip?.data) throw new Error("missing_voice_bytes");
      const db = await database();
      const nonce = getRandomValues(new Uint8Array(12));
      const encrypted = gcm(await secret(), nonce, aad(entry.id)).encrypt(
        utf8ToBytes(JSON.stringify(entry)),
      );
      const previous = known.get(entry.id);
      const result = previous
        ? await db.runAsync(
            "UPDATE takes SET nonce=?,data=? WHERE id=? AND scope=? AND nonce=?",
            bytesToHex(nonce),
            encrypted,
            entry.id,
            scope,
            previous,
          )
        : await db.runAsync(
            "INSERT INTO takes(id,scope,nonce,data) VALUES(?,?,?,?)",
            entry.id,
            scope,
            bytesToHex(nonce),
            encrypted,
          );
      if (!result.changes) throw new Error("stale_voice");
      known.set(entry.id, bytesToHex(nonce));
    },
    async remove(id) {
      await (
        await database()
      ).runAsync(
        "DELETE FROM takes WHERE id=? AND scope=? AND nonce=?",
        id,
        scope,
        known.get(id) ?? "",
      );
      known.delete(id);
    },
  };
}
