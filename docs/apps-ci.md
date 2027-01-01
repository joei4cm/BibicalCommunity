# 手机端、桌面端与持续集成

**CI** 在 PR 和主分支运行类型检查、单元测试、安全与架构检查、浏览器通知及读经流程测试，并用 Expo 导出 Android 和 iOS 的 Hermes 代码。**Package** 为涉及客户端或共享库的 PR、主分支、版本标签及手动运行编译应用。可在 GitHub Actions 对应运行页面下方的 Artifacts 下载，保留 14 天。

| Artifact | 用途 |
| --- | --- |
| android-apk | 非调试 APK。签名、安装和冷启动均在 CI 验证 |
| android-offline-signing | 仅配置 Firebase 后在 main 推送构建中生成。未签名 APK 供离线签发，保留三天 |
| android-unsigned-bundle | Android 发布 AAB，需另行签名才能提交商店 |
| ios-simulator | 可在 Xcode 模拟器使用的 .app |
| ios-unsigned-archive | iPhone 真机架构的未签名 xcarchive。上架或分发仍需 Apple 团队、证书与描述文件 |
| desktop-windows | Windows 安装版和便携版 EXE |
| desktop-mac | macOS DMG 和 ZIP，使用本地签名，未获 Apple 公证 |
| desktop-linux | Linux AppImage 和 DEB，另验证打包后的程序启动与页面刷新 |
| web-dist | 供原生客户端嵌入的网页资源。独立 PWA 请使用普通 Web 构建 |

PR 不会发布 Release，不读取 FCM 配置，也不提交 EAS 任务。正式版本标签 v* 和手动勾选 create_release 的运行会把签名 APK、模拟器包、桌面包、网页资源与校验文件附到 Release。打包任务与推送 main 后的 Cloudflare 部署工作流相互独立。合并前请检查部署环境的数据库迁移、Durable Objects 和[通话服务配置](mobile-calls.md)。

如只发布桌面安装包，在 Package 手动运行中仅勾选 `publish_desktop`，填写与 package.json 一致的新标签，如 `v0.1.26`。该任务只下载桌面产物，核对六个文件并生成校验清单。手机用户使用已部署的网页应用。完整发布仍需配置下文的 Android 签名和 Firebase。不要使用普通构建的临时签名 APK 覆盖正式版。

### 安装入口和离线验证

首页与“我 → 系统”提供下载入口。打开面板时从最近 30 份 GitHub 发布记录中按平台查找稳定版，核对标签、文件名和下载地址。某个平台单独发布不会隐藏其他平台的安装包。GitHub API 限流时，首页会读取上次部署保存的索引。发布后请再部署一次 Pages 以刷新索引。客户端手动检查仅采用实时数据。若有 Apple 已开放的外测邀请，可配置仓库变量 `VITE_TESTFLIGHT_URL` 为 `https://testflight.apple.com/join/` 加八位邀请码。重新部署 Pages 后，iOS 和电脑浏览器会显示入口。未配置或链接格式不符时仅显示网页安装说明。

首次打开网页，待“经文已备好，可离线阅读”出现后再断网。CI 使用真实首页安装，关闭原页面，在新页面离线启动，刷新后验证经文和私有页面登录保护。可在 CI 手动运行时勾选 `check_live_install`，只读验证已部署站点，无需重新部署。

Package 在非 PR 构建摘要列出各平台缺失的配置项，仅检查是否设置。正式发布会在构建前校验配置与版本，完整发布留空标签时采用 `v` 加根目录版本，避免下载入口无法识别带提交号的标签。发布新版本前请同步根目录和各客户端版本号。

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

Package 在 Android 35 模拟器安装 APK 并检查 WebView，Windows 执行静默安装，macOS 挂载 DMG，Linux 分别从 DEB 和 AppImage 提取并启动客户端，验证离线读经与登录页刷新。iOS 模拟器包仅用于 Xcode。iPhone 可在 Safari 打开网页版，使用分享菜单中的“添加到主屏幕”。

Android 正式分发时，在 GitHub Actions Variables 中设置公开的 `ANDROID_CERT_SHA256` 证书指纹，格式为 64 位十六进制，不带冒号。在 GitHub Actions Secrets 中配置 ANDROID_KEYSTORE_BASE64、ANDROID_KEY_ALIAS、ANDROID_STORE_PASSWORD。密钥密码不同时另设 ANDROID_KEY_PASSWORD。只在版本标签或主分支的发布任务使用，私钥和密码需在仓库外安全备份。普通验证构建可回退到一次性签名。发布标签和勾选 create_release 时必须配置固定签名和 FCM_ANDROID_CONFIG，签名后检查 APK 内是否存在 Firebase 资源。旧版如果使用了临时密钥，新签名无法直接覆盖安装。升级前请先备份本机数据和密钥，避免丢失加密消息。


仅发布 APK 时，从 main 手动运行 Package，勾选 `publish_android` 并填入与客户端版本一致的新标签 `release_tag`。签名与 Android 15 安装验证通过后会上传 APK 和 SHA256SUMS。未配置 Firebase 且未强制推送时，发布说明会标注后台来电不可用。请保留发布说明中由签名任务生成的 HTML 注释，应用内更新会将其中的证书指纹和构建号与系统实际安装信息比对。

PR 的 Android 15 测试额外安装一个仅供验证的测试程序。它会写入阅读位置、加密的聊天和灵修草稿，以及不可导出的 IndexedDB 密钥。断网覆盖安装后，测试会验证阅读记录、解密两份草稿并核对通知权限。测试使用同一代码的两个构建号和一次性证书，不代表能跨签名升级。

### 离线签名发布 Android

正式证书的公开 SHA-256 指纹保存在 `apps/native/android-release.sha256`。仓库不保存签名密钥或密码。以后发布请使用相同密钥、递增的版本号和构建号。签名任务会拒绝不同证书。

1. 配置客户端 Secret `FCM_ANDROID_CONFIG` 后，在 main 的 **Package** 推送构建完成且检查全部通过后下载 `android-offline-signing`，解压出未签名 APK。从同一次运行的 Android 任务摘要单独记录提交、构建号和未签名 APK 的 SHA-256。常规 `android-apk` 已签名，不可用作输入。
2. 在断网的 Linux 或 macOS 签名机上准备可信的同一提交、Node.js、JDK 21、OpenSSL、unzip 和 Android Build Tools 35.0.0。设置 `ANDROID_HOME`，在 `apps/native` 运行以下命令。密钥留在仓库外，按终端提示输入密码，签名后妥善保管密钥与加密备份。

```bash
bash scripts/offline-signing.sh sign "$UNSIGNED_APK" "$SHA256" "$BUILD_NUMBER" "$KEYSTORE_PATH" "$KEY_ALIAS"
```

3. 脚本核对摘要、包名、版本、构建号、16 KiB 对齐、离线资料和 Firebase 资源。证书不符会在签名前中止。核对签名后的 SHA-256，仅把 `release/LogosHome-X.Y.Z-android.apk` 放到独立临时分支 `android-delivery/vX.Y.Z` 的根目录。**分支公开可见**，不要放入凭据、源码或测试包，禁止合并。
4. 从 main 运行 **Publish offline-signed Android**，填写新标签和签名后的 SHA-256。默认勾选 `verify_only`，只检查证书、内容、构建号递增和 Android 15 从 v0.1.29 覆盖升级与启动。准备发布时用相同参数取消勾选，任务会重新验证再发布。要同时发布桌面包，填入同一 main 提交成功的 Package 推送运行 ID（`desktop_run`）。确认公开下载后移除临时分支，重新运行 Deploy Cloudflare 刷新首页索引。
5. PR 在所有 Android 产物上传后才用虚构的 Firebase 配置另行打包。测试在隔离目录使用一次性证书，验证签名、拒绝错误摘要、错误构建号和错误证书。此步骤不联系 Firebase。

## 提交 iPhone 真机版本

在 Apple Developer 和 App Store Connect 中为 `app.logoshome.shell` 启用 Push Notifications 并创建对应的应用和 App Store 分发描述文件。在 GitHub Actions Secrets 配置以下内容。

| 名称 | 内容 |
| --- | --- |
| IOS_CERTIFICATE_BASE64、IOS_CERTIFICATE_PASSWORD | 含私钥的 Apple Distribution 证书 .p12 的 Base64 和导出密码 |
| IOS_PROFILE_BASE64 | 对应应用的 App Store .mobileprovision 的 Base64，推送环境须为 production |
| ASC_KEY_ID、ASC_ISSUER_ID、ASC_PRIVATE_KEY | 有上传权限的 App Store Connect 团队 API 密钥 ID、签发者 ID 和完整 .p8 文本。与 APNs 服务端密钥分开 |

可先在 Package 手动运行中选择 main，仅勾选 `verify_ios_signing`。这一步需要证书、密码和描述文件，先核对描述文件包含有效的签名身份，若已配置 APNs 团队还会检查团队一致性。实际导出并检查签名、包名、生产 APNs 权限和后台模式。不会读取上传密钥、提交 TestFlight 或保留签名 IPA。此检查不代表推送已送达真机。

先配置 [Worker 的 APNs 与 TURN](mobile-calls.md)。在 Actions → Package → Run workflow 选择 main，勾选 upload_testflight。无需勾选 create_release。该操作将构建并签名 Capacitor 客户端，检查最终应用的包名、签名权限与后台模式，再将 IPA 提交到 App Store Connect。签名材料和 IPA 不进入 GitHub Release。等待 Apple 处理完成，在 TestFlight 分配测试组并通过邀请安装。普通推送、PR 和打标签不会自动上传到 Apple。
