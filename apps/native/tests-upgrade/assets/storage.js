// Exercise the real WebView origin, draft envelope format and non-exportable
// IndexedDB key across process death and replacement. Synthetic user only.
(async () => {
  const seed = window.seedUpgrade;
  const place = JSON.stringify({ tid: "cuvs", bookSlug: "john", chapter: 3 });
  const keyId = "draft-key:upgrade";
  const bytes = (text) => new TextEncoder().encode(text);
  const encode = (value) => btoa(String.fromCharCode(...new Uint8Array(value)));
  const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("lh-secure", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  if (seed) {
    localStorage.setItem("lh.reader.place.upgrade", place);
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(key, keyId);
      tx.oncomplete = resolve;
      tx.onabort = reject;
    });
  }
  if (localStorage.getItem("lh.reader.place.upgrade") !== place) throw Error("reader");
  const key = await new Promise((resolve, reject) => {
    const req = db.transaction("kv").objectStore("kv").get(keyId);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  if (!key || key.extractable) throw Error("draft key");
  for (const kind of ["chat", "journal"]) {
    const name = "lh.drafts.v1.upgrade." + kind + ".draft#1";
    const text = JSON.stringify({ text: kind + "-retained", revision: "1" });
    const algorithm = { name: "AES-GCM", additionalData: bytes(name) };
    if (seed) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt({ ...algorithm, iv }, key, bytes(text));
      localStorage.setItem(name, JSON.stringify({ ciphertext: encode(encrypted), iv: encode(iv) }));
    }
    const stored = JSON.parse(localStorage.getItem(name));
    if (!stored) throw Error("missing " + kind + " draft");
    const clear = await crypto.subtle.decrypt(
      { ...algorithm, iv: decode(stored.iv) },
      key,
      decode(stored.ciphertext),
    );
    if (new TextDecoder().decode(clear) !== text) throw Error(kind);
  }
  window.upgradeResult = "pass";
})().catch((error) => {
  console.error("Upgrade test", error);
  window.upgradeResult = "fail: " + error;
});
