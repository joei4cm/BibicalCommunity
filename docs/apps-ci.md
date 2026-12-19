# 手机端、桌面端与持续集成

**CI** 在 PR 和主分支运行类型检查、单元测试、安全与架构检查、浏览器通知及读经流程测试，并用 Expo 导出 Android 和 iOS 的 Hermes 代码。**Package** 为涉及客户端或共享库的 PR、主分支、版本标签及手动运行编译应用。可在 GitHub Actions 对应运行页面下方的 Artifacts 下载，保留 14 天。

| Artifact | 用途 |
| --- | --- |
| android-apk | 非调试 APK。签名、安装和冷启动均在 CI 验证 |
| android-unsigned-bundle | Android 发布 AAB，需另行签名才能提交商店 |
| ios-simulator | 可在 Xcode 模拟器使用的 .app |
| ios-unsigned-archive | iPhone 真机架构的未签名 xcarchive。上架或分发仍需 Apple 团队、证书与描述文件 |
| desktop-windows | Windows 安装版和便携版 EXE |
| desktop-mac | macOS DMG 和 ZIP，使用本地签名，未获 Apple 公证 |
| desktop-linux | Linux AppImage 和 DEB，另验证打包后的程序启动与页面刷新 |
| web-dist | 供原生客户端嵌入的网页资源。独立 PWA 请使用普通 Web 构建 |

PR 不会发布 Release，不读取 FCM 配置，也不提交 EAS 任务。正式版本标签 v* 和手动勾选 create_release 的运行会把签名 APK、模拟器包、桌面包、网页资源与校验文件附到 Release。打包任务与推送 main 后的 Cloudflare 部署工作流相互独立。合并前请检查部署环境的数据库迁移、Durable Objects 和[通话服务配置](mobile-calls.md)。

## 本地构建

使用 Node 24、仓库指定的 pnpm 和 npm。仓库根目录执行以下命令。设置 VITE_API_BASE 可覆盖内置 Worker 地址，GitHub Actions 使用同名仓库变量。打包时去掉 PWA 更新脚本和阻塞启动的外部字体请求。

```bash
pnpm install --frozen-lockfile
pnpm --filter @logoshome/shared --filter @logoshome/bible --filter @logoshome/crypto --filter @logoshome/ui build
VITE_PACKAGED=1 pnpm --filter @logoshome/web build
```

- [Capacitor](../apps/native/README.md) 与桌面端共用网页应用。Android 需要 JDK 21 和 Android SDK 35，iOS 需要 macOS、Xcode 与 CocoaPods。脚本自动生成平台工程并应用权限、通话桥、图标和启动画面。NATIVE_BUILD_NUMBER 指定构建序号，CI 采用运行序号。重新生成工程前请保留自行修改的签名设置。
- [Electron](../apps/desktop/README.md) 提供 Windows、macOS 与 Linux 客户端。按目标平台在对应操作系统构建。
- 独立 Expo 工程位于 apps/mobile。用 `pnpm --filter @logoshome/mobile exec expo export --platform android --platform ios` 验证 JS 包。EAS 构建需要有效的 Expo 项目 ID、EXPO_TOKEN 与对应签名凭据。

如果服务端启用了 CORS_ORIGINS 限制，请核对客户端实际来源。默认 Android 为 https://localhost，iOS 为 capacitor://localhost，Electron 为 logoshome://app。手机推送需要额外的 FCM 或 APNs 配置。首次发布前应使用签名后的安装包验证真机权限、锁屏来电和升级。

## 安装验证与签名

Package 在 Android 35 模拟器安装 APK 并检查 WebView，Windows 执行静默安装，macOS 挂载 DMG，Linux 启动 Electron 并刷新登录页。iOS 模拟器包仅用于 Xcode。iPhone 可在 Safari 打开网页版，使用分享菜单中的“添加到主屏幕”。

Android 正式分发时，在 GitHub Actions Secrets 中配置 ANDROID_KEYSTORE_BASE64、ANDROID_KEY_ALIAS、ANDROID_STORE_PASSWORD。密钥密码不同时另设 ANDROID_KEY_PASSWORD。只在版本标签或主分支的发布任务使用，私钥和密码需在仓库外安全备份。未配置时使用一次性签名，适合全新安装，无法覆盖不同签名的旧版。升级前请先备份本机数据和密钥，避免丢失加密消息。
