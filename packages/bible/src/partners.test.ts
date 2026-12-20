import { BOOK_LIST } from "./books.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPartnerAuthUrl, buildPartnerDeepLink } from "./partners.js";

test("SSO off → endao deep link only (no oauth host / client_id)", () => {
  const url = buildPartnerAuthUrl("endao", {
    ref: "John.1",
    ssoEnabled: false,
    oauthClientId: "should-be-ignored",
  });
  assert.equal(url, buildPartnerDeepLink("endao", "John.1"));
  assert.equal(url, "https://ebook.endao.co/");
  assert.doesNotMatch(url, /auth\.partner\.test|client_id=/);
});

test("SSO off → weread deep link only", () => {
  const url = buildPartnerAuthUrl("weread", {
    ref: "John.1",
    ssoEnabled: false,
  });
  assert.equal(url, buildPartnerDeepLink("weread", "John.1"));
  assert.equal(url, "https://wd.bible/bible/jhn.1.cunps");
  assert.doesNotMatch(url, /open\.weixin\.qq\.com|client_id=/);
});

test("unconfigured SSO uses the public site without exposing state or guessing a provider", () => {
  const opts = {
    ssoEnabled: true,
    state: "private",
    ref: "John.1",
    redirectUri: "https://api.example.com/callback",
  };
  assert.equal(
    buildPartnerAuthUrl("endao", { ...opts, oauthClientId: "client" }),
    "https://ebook.endao.co/",
  );
  assert.equal(
    buildPartnerAuthUrl("weread", { ...opts, authorizeBase: "https://auth.example.com" }),
    "https://wd.bible/bible/jhn.1.cunps",
  );
});

test("SSO on + client_id → real client_id, no CONFIGURE", () => {
  const url = buildPartnerAuthUrl("endao", {
    ref: "John.1",
    state: "st1",
    ssoEnabled: true,
    oauthClientId: "endao-prod-client",
    authorizeBase: "https://auth.partner.test/authorize",
    redirectUri: "https://api.example.com/v1/partners/endao/callback",
  });
  assert.match(url, /^https:\/\/auth\.partner\.test\/authorize\?/);
  assert.match(url, /client_id=endao-prod-client/);
  assert.doesNotMatch(url, /CONFIGURE/);
  assert.match(
    url,
    /redirect_uri=https%3A%2F%2Fapi\.example\.com%2Fv1%2Fpartners%2Fendao%2Fcallback/,
  );
});

test("SSO on + weread client_id + authorizeBase override", () => {
  const url = buildPartnerAuthUrl("weread", {
    ref: "John.1",
    ssoEnabled: true,
    oauthClientId: "wx-app-id",
    authorizeBase: "https://oauth.partner.test/authorize",
    redirectUri: "https://api.example.com/v1/partners/weread/callback",
  });
  assert.match(url, /^https:\/\/oauth\.partner\.test\/authorize\?/);
  assert.match(url, /client_id=wx-app-id/);
  assert.doesNotMatch(url, /CONFIGURE/);
});

test("study links use only the book, chapter and first verse and preserve no private data", () => {
  const urls = BOOK_LIST.map((b) => buildPartnerDeepLink("weread", b.id + ".1.1"));
  assert.equal(new Set(urls).size, 66);
  assert.equal(
    buildPartnerDeepLink("weread", "John.1.3-5"),
    "https://wd.bible/verse/jhn.1.3.cunps",
  );
  assert.equal(
    buildPartnerDeepLink("weread", "1John.4.19"),
    "https://wd.bible/verse/1jn.4.19.cunps",
  );
  assert.equal(
    buildPartnerDeepLink("weread", "Ps.119.105"),
    "https://wd.bible/verse/psa.119.105.cunps",
  );
  for (const ref of ["", "John.0", "John.22.1", "John.1.1?token=x", "https://example.com"]) {
    assert.equal(buildPartnerDeepLink("weread", ref), "https://wd.bible/");
  }
  assert.equal(buildPartnerDeepLink("endao", "John.1.1"), "https://ebook.endao.co/");
});
