# LogosHome desktop

Build the [shared packaged web distribution](../../docs/apps-ci.md) first. In apps/desktop run the commands for the target operating system.

```bash
npm ci
npm test
npm start
npm run smoke
npm run dist:linux -- --publish never
npm run dist:mac -- --publish never
npm run dist:win -- --publish never
```

The Linux build supports a packaged smoke check with `npm run smoke -- release/linux-unpacked/LogosHome`. Set HEADLESS_ELECTRON=1 on a Linux host without a display. The smoke check uses a disposable profile and checks the secure context, embedded scripture file, navigation and reload.

The app serves packaged files from logoshome://app/ with a sandboxed renderer, an isolated preload and a single window. Only HTTPS links can open the system browser. Packaged builds use their own storage origin. Existing browser sessions and locally held note keys do not automatically transfer.
