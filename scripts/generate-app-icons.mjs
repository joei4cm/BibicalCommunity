#!/usr/bin/env node
// Run after npm ci in apps/native, which provides sharp for all platforms.
import { mkdirSync, writeFileSync } from "node:fs";
import { icon, svg } from "../apps/native/scripts/artwork.mjs";

const web = new URL("../apps/web/public/", import.meta.url);
const mobile = new URL("../apps/mobile/assets/", import.meta.url);
mkdirSync(new URL("icons/", web), { recursive: true });
mkdirSync(mobile, { recursive: true });

writeFileSync(new URL("icon.svg", web), svg({ radius: 22, scale: 0.8 }));
for (const size of [192, 512]) {
  writeFileSync(new URL(`icons/icon-${size}.png`, web), await icon(size, { radius: 22 }));
}
writeFileSync(new URL("icons/icon-maskable-512.png", web), await icon(512, { scale: 0.68 }));
writeFileSync(new URL("icons/apple-touch-icon.png", web), await icon(180));
writeFileSync(new URL("icons/badge.png", web), await icon(96, { transparent: true, mono: true }));
writeFileSync(new URL("icon.png", mobile), await icon(1024));
writeFileSync(new URL("adaptive.png", mobile), await icon(432, { scale: 0.5, transparent: true }));
