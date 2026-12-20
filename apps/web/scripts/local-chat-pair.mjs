import assert from "node:assert/strict";
export const url = "http://localhost:" + (Number(process.env.LOCAL_WEB_PORT) || 5173);
export const id = (p, key) => p.getByTestId(key);
export async function pair(browser, errors, { width = 1120, options = {}, init } = {}) {
  async function user(name, width) {
    const context = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width, height: 820 },
      ...options,
    });
    const p = await context.newPage();
    await init?.(p);
    p.on("dialog", (d) => (d.type() === "confirm" ? d.accept() : d.dismiss()));
    p.setDefaultTimeout(15000);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route("https://**", (r) => r.abort());
    const health = await p.request.get(url + "/health");
    assert.equal((await health.json()).env, "development");
    const reg = await p.request.post(url + "/v1/auth/register", {
      data: {
        handle: "ux" + crypto.randomUUID().slice(0, 8),
        password: crypto.randomUUID(),
        nickname: name,
        locale: "zh-CN",
      },
    });
    assert.equal(
      reg.ok(),
      true,
      "Local registration failed. Check rate limits or use an isolated test D1.",
    );
    const data = await reg.json();
    const patch = await p.request.patch(url + "/v1/me", {
      headers: { Authorization: "Bearer " + data.token },
      data: { privacy: { allowMessageRequests: "everyone" } },
    });
    assert.equal(patch.ok(), true);
    await p.addInitScript((data) => {
      for (const key of ["token", "uid", "deviceId", "userId"])
        localStorage.setItem("lh." + key, data[key]);
    }, data);
    return { p, uid: data.uid };
  }
  const { p: a } = await user("清晨", 390),
    { p: b, uid } = await user("小溪", width);
  await a.goto(url + "/app/chat?tab=contacts");
  await id(a, "contacts-add-open").click();
  await id(a, "contacts-add-input").fill(uid);
  await id(a, "contacts-add-submit").click();
  await id(a, "contacts-outgoing").waitFor();
  await b.goto(url + "/app/chat?tab=contacts");
  await b.locator(".contacts-req-actions button").first().click();
  await b.locator(".contacts-row-cta button").first().click();
  await id(b, "chat-composer").waitFor();

  await a.goto(url + "/app/chat");
  await a.locator(".convo-row").first().click();
  for (const p of [b, a]) {
    const ok = p.waitForResponse((r) => r.url().endsWith("/v1/keys/bundle") && r.ok());
    await id(p, "chat-upload-keys-confirm").click();
    await ok;
  }
  return { a, b, user };
}
