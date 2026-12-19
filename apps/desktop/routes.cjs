const path = require("node:path");

const startURL = "logoshome://app/";

function isLocal(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === "logoshome:" && url.host === "app" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function assetPath(root, raw) {
  if (!isLocal(raw)) return null;
  let route;
  try {
    route = decodeURIComponent(new URL(raw).pathname);
  } catch {
    return null;
  }
  if (/[\\:\0]/.test(route) || route.split("/").includes("..")) return null;
  if (route === "/" || route === "/app" || route.startsWith("/app/")) route = "/index.html";
  const file = path.resolve(root, "." + route);
  return file.startsWith(root + path.sep) ? file : null;
}

function externalLink(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    // Invalid links must not reach the OS protocol handler.
  }
  return null;
}

module.exports = { startURL, isLocal, assetPath, externalLink };
