const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { assetPath, externalLink, startURL } = require("./routes.cjs");
const root = path.resolve("web");

test("app routes fall back to the SPA while JS, icons and scripture remain files", () => {
  for (const route of ["", "app", "app/login", "app/read/john/1", "app/bible/cuvs/ps/119?verse=105"])
    assert.equal(assetPath(root, startURL + route), path.join(root, "index.html"));
  for (const route of ["assets/main.js", "icons/icon-512.png", "corpus/cuvs-v1.pack"])
    assert.equal(assetPath(root, startURL + route + "?v=1"), path.join(root, route));
});
test("protocol is confined to the local web bundle", () => {
  for (const url of [
    "file:///etc/passwd",
    "logoshome://unknown/file",
    startURL + "..%2fsecret",
    startURL + "..%5csecret",
    startURL + "C:/secret",
    startURL + "%00",
    startURL + "%EF",
  ])
    assert.equal(assetPath(root, url), null);
});
test("only external HTTPS links open in the default browser", () => {
  assert.equal(externalLink("https://example.org/a"), "https://example.org/a");
  for (const url of [startURL, "file:///tmp", "shell:abc", "javascript:alert(1)", "https://x@y/z"])
    assert.equal(externalLink(url), null);
});
