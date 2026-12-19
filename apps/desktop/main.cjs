const { app, BrowserWindow, net, protocol, session, shell } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { startURL, assetPath, externalLink, isLocal } = require("./routes.cjs");

const web = path.resolve(__dirname, app.isPackaged ? "web" : "../web/dist");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "logoshome",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function openLink(raw) {
  const url = externalLink(raw);
  if (url) void shell.openExternal(url).catch(() => console.warn("Could not open browser"));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 390,
    minHeight: 600,
    autoHideMenuBar: true,
    backgroundColor: "#1c3d48",
    icon: path.join(web, "icons/icon-512.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    title: "圣言家 LogosHome",
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openLink(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (isLocal(url)) return;
    event.preventDefault();
    openLink(url);
  });
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !(input.alt || (process.platform === "darwin" && input.meta)))
      return;
    const history = win.webContents.navigationHistory;
    if (input.key === "ArrowLeft" && history.canGoBack()) {
      event.preventDefault();
      history.goBack();
    } else if (input.key === "ArrowRight" && history.canGoForward()) {
      event.preventDefault();
      history.goForward();
    }
  });
  void win.loadURL(startURL);
}

function focusWindow() {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.focus();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    // The packaged app must serve root-relative Vite assets and BrowserRouter deep links.
    protocol.handle("logoshome", async (request) => {
      const file = assetPath(web, request.url);
      if (!file || request.method !== "GET") return new Response(null, { status: 403 });
      try {
        return await net.fetch(pathToFileURL(file).href);
      } catch {
        return new Response(null, { status: 404 });
      }
    });

    const permissions = new Set(["media", "notifications", "clipboard-sanitized-write", "fullscreen"]);
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(
        permissions.has(permission) &&
          isLocal(contents.getURL()) &&
          details.isMainFrame &&
          isLocal(details.requestingUrl),
      );
    });
    session.defaultSession.setPermissionCheckHandler(
      (contents, permission, origin) =>
        permissions.has(permission) && !!contents && isLocal(contents.getURL()) && isLocal(origin),
    );
    app.on("second-instance", focusWindow);
    app.on("activate", focusWindow);
    createWindow();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
