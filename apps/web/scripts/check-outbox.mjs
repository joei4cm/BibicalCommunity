import assert from "node:assert/strict";
import { id, url } from "./local-chat-pair.mjs";

// Simulate only the OS transfer service. Keep the sending browser offline
// while the isolated Worker validates the envelope and the other user reads it.
export async function checkOutbox(a, b) {
  const setup = await a.evaluate(async () => {
    const { api } = await import("/src/lib/api.ts");
    const grant = await api("/v1/chat/outbox/grant", { method: "POST" });
    const thread = (await api("/v1/chat/conversations")).conversations[0];
    const src = document.querySelector(".voice-player audio").src;
    const clip = await (await fetch(src)).blob();
    const { sealUpload, voiceTarget, VoiceDrafts } = await import("/src/lib/background-outbox.ts");
    window.testUpload = { thread, grant, clip, sealUpload, voiceTarget, VoiceDrafts };
    return thread.id;
  });
  assert.ok(setup);
  await a.context().setOffline(true);
  const jobs = await a.evaluate(async () => {
    const { thread, grant, clip, sealUpload, voiceTarget, VoiceDrafts } = window.testUpload;
    const sent = [];
    const records = new Map();
    const disk = {
      uuid: () => crypto.randomUUID(),
      list: async () => [],
      write: async (e) => records.set(e.id, structuredClone(e)),
      remove: async (id) => records.delete(id),
    };
    const drafts = new VoiceDrafts(undefined, disk);
    await drafts.restore();
    const stage = sealUpload(thread, grant, location.origin, async (job) => {
      const saved = records.get(job.id)?.delivery.pending;
      if (!saved || saved.ciphertext !== JSON.parse(job.body).ciphertext)
        throw new Error("missing checkpoint");
      sent.push(job);
    });
    const target = voiceTarget(thread);
    await drafts.enqueueText("后台投递的问候", target, stage);
    drafts.reserve(thread.membership.id)({
      file: new File([clip], "note.webm", { type: clip.type }),
      voice: { durationMs: 1500, waveform: [1, 4, 9, 6, 2] },
    });
    await drafts.enqueue(thread.membership.id, target, stage);
    return sent;
  });
  assert.equal(jobs.length, 2);
  const upload = (job, body = job.body) =>
    fetch(url + "/v1/chat/outbox", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Outbox-Session": job.session,
        "X-Outbox-Proof": job.proof,
      },
      body,
    });
  assert.equal((await upload(jobs[0], jobs[0].body + " ")).status, 401);
  for (const job of jobs) {
    assert.doesNotMatch(job.body, /后台投递的问候|plaintext|contentKey|waveform|note\.webm/);
    const first = await upload(job);
    assert.equal(first.status, 201);
    const replay = await upload(job);
    assert.equal(replay.status, 200);
    assert.equal((await first.json()).id, (await replay.json()).id);
  }
  await b.getByText("后台投递的问候", { exact: true }).first().waitFor();
  await id(b, "voice-player").nth(4).waitFor();
  await id(b, "voice-play").nth(4).tap();
  await b.waitForFunction(
    () => document.querySelectorAll(".voice-player audio")[4]?.currentTime > 0.05,
  );
  assert.equal(await a.evaluate(() => navigator.onLine), false);
  await a.context().setOffline(false);
  console.log(
    "offline sender, sealed background text and audio, tamper rejection, deduplication and playback passed",
  );
}
