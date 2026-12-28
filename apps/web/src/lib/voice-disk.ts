import type { VoiceDisk, VoiceRecord } from "@logoshome/shared";
import type { RecordedVoice } from "../components/VoiceRecorder";
import { draftEncryptionKey, replaceVoice, voiceRecords } from "./secure-kv";

const encode = (s: string) => new TextEncoder().encode(s);
export function voiceDisk(server: string, account: string): VoiceDisk<RecordedVoice> {
  const scope = JSON.stringify([server, account]);
  const prefix = "voice.v1:" + scope + ":";
  const known = new Map<string, string>();
  const key = () => draftEncryptionKey("voice:" + scope);
  return {
    uuid: () => crypto.randomUUID(),
    async list(onError) {
      const results: VoiceRecord<RecordedVoice>[] = [];
      for (const [name, { revision, data }] of await voiceRecords(prefix)) {
        try {
          const raw = await crypto.subtle.decrypt(
            {
              name: "AES-GCM",
              iv: Uint8Array.from(atob(revision), (c) => c.charCodeAt(0)),
              additionalData: encode(name),
            },
            await key(),
            data,
          );
          const length = new DataView(raw).getUint32(0);
          const { fileName, mime, voice, ...item } = JSON.parse(
            new TextDecoder().decode(new Uint8Array(raw, 4, length)),
          );
          if (prefix + item.id !== name) throw new Error("voice_id");
          known.set(item.id, revision);
          results.push({
            ...item,
            clip: item.text
              ? undefined
              : { file: new File([raw.slice(4 + length)], fileName, { type: mime }), voice },
          });
        } catch (error) {
          if (!onError) throw error;
          onError();
        }
      }
      return results;
    },
    async write({ clip, ...item }) {
      const file = clip?.file;
      const name = prefix + item.id;
      const header = encode(
        JSON.stringify({ ...item, fileName: file?.name, mime: file?.type, voice: clip?.voice }),
      );
      const raw = new Uint8Array(4 + header.length + (file?.size ?? 0));
      new DataView(raw.buffer).setUint32(0, header.length);
      raw.set(header, 4);
      if (file) raw.set(new Uint8Array(await file.arrayBuffer()), 4 + header.length);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: encode(name) },
        await key(),
        raw,
      );
      const revision = btoa(String.fromCharCode(...iv));
      await replaceVoice(name, known.get(item.id), { revision, data });
      known.set(item.id, revision);
    },
    async remove(id) {
      await replaceVoice(prefix + id, known.get(id));
      known.delete(id);
    },
  };
}
