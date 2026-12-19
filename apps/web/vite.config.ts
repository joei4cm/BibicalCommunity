import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const openE2eeRoot = path.dirname(
  require.resolve("@open-e2ee/signal-protocol-sdk/package.json"),
);

function resolveAppVersion(): string {
  const pkg = JSON.parse(readFileSync(path.resolve(__dirname, "package.json"), "utf8")) as {
    version?: string;
  };
  const base = pkg.version ?? "0.1.1";
  if (process.env.VITE_APP_VERSION) return process.env.VITE_APP_VERSION;
  try {
    const hash = execSync("git rev-parse --short=6 HEAD", {
      cwd: path.resolve(__dirname, "../.."),
      encoding: "utf8",
    }).trim();
    return hash ? `${base}+${hash}` : base;
  } catch {
    return `${base}+dev`;
  }
}

const appVersion = resolveAppVersion();
const packaged = process.env.VITE_PACKAGED === "1";

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  resolve: {
    conditions: ["browser", "module", "import"],
    alias: {
      "@logoshome/shared": path.resolve(__dirname, "../../packages/shared/src/index.ts"),
      "@logoshome/bible": path.resolve(__dirname, "../../packages/bible/src/index.ts"),
      "@logoshome/crypto": path.resolve(__dirname, "../../packages/crypto/src/index.ts"),
      "@logoshome/ui": path.resolve(__dirname, "../../packages/ui/src/index.ts"),
      // Node-native Signal bindings must never enter the browser graph.
      "@signalapp/libsignal-client": path.resolve(__dirname, "src/shims/empty-libsignal.ts"),
      // Deep OpenE2EE internals (not in package exports) for browser mutual-ECDH.
      "@open-e2ee/signal-protocol-sdk/dist/internal/crypto/ec/index.js": path.join(
        openE2eeRoot,
        "dist/internal/crypto/ec/index.js",
      ),
    },
  },
  optimizeDeps: {
    exclude: ["@signalapp/libsignal-client"],
    include: ["@noble/curves"],
  },
  build: {
    rollupOptions: {
      output: {
        // Keep the framework cacheable across changes to pages and translations.
        manualChunks: { react: ["react", "react-dom/client", "react-router-dom"] },
      },
    },
  },
  plugins: [
    react(),
    packaged && {
      name: "packaged-system-fonts",
      transformIndexHtml(html) {
        // A native launch should not block on third-party font stylesheets.
        return html.replace(/<link\s[^>]*href="https:\/\/[^"]+"[^>]*>/g, "");
      },
    },
    VitePWA({
      disable: packaged,
      registerType: "autoUpdate",
      includeAssets: ["icon.svg", "icons/*.png"],
      manifest: {
        id: "/",
        name: "圣言家 LogosHome",
        short_name: "圣言家",
        description: "读经 · 灵修 · 家 — 端到端加密的圣经与教会社区应用",
        theme_color: "#1c3d48",
        background_color: "#e4e8ee",
        display: "standalone",
        display_override: ["standalone", "minimal-ui"],
        orientation: "portrait-primary",
        lang: "zh-CN",
        dir: "ltr",
        start_url: "/app/",
        scope: "/",
        categories: ["books", "lifestyle", "social"],
        icons: [
          {
            src: "/icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any",
          },
          {
            src: "/icons/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icons/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icons/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        importScripts: ["/call-push.js"],
        navigateFallback: "/index.html",
        globPatterns: ["**/*.{js,css,html,svg,png,webp,ico,woff2}", "corpus/*.pack", "corpus/NOTICE.txt", "study/mhcc-zh/**/*.json"],
        runtimeCaching: [
          {
            // Dictionaries are large. Cache on first use, independently of the app install.
            urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
              sameOrigin && /^\/study\/[^/]+\.json$/.test(url.pathname),
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "lh-study-local",
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 8 },
            },
          },
          {
            // Public bible JSON (Workers or same-origin proxy) — keep on device.
            urlPattern: ({ url }: { url: URL }) =>
              /\/v1\/bible\/(chapter|corpus-revision\/|translations|corpus-catalog)/.test(
                url.pathname,
              ),
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "lh-bible-pd",
              expiration: {
                maxEntries: 800,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/v1": {
        target: "http://127.0.0.1:8787",
        ws: true,
        changeOrigin: true,
      },
      "/health": "http://127.0.0.1:8787",
    },
  },
});
