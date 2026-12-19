# 移动端来电提醒与通话验收

## 发布配置

在目标 D1 应用 `apps/api/migrations/0016_call_push.sql`。配置现有 TURN 中继，确认登录后请求 `POST /v1/calls/turn-credentials` 返回 `hasRelay=true`。在 Worker 的密钥管理中设置对应平台的变量，私钥和服务账号只放在服务端。

| 平台 | Worker 配置 | 客户端配置 |
| --- | --- | --- |
| PWA | `CALL_VAPID_PUBLIC` 和 `CALL_VAPID_PRIVATE` 为同一套 Web Push VAPID 的 base64url 公钥和私钥，`CALL_VAPID_CONTACT` 为 mailto 地址 | HTTPS 生产构建，需要已激活的 Service Worker。iOS 16.4 及以上先添加到主屏幕 |
| Android | `CALL_FCM_SERVICE_ACCOUNT` 为启用 Firebase Cloud Messaging HTTP v1 权限的服务账号 JSON | 同一 Firebase 项目下分别注册 `app.logoshome.shell` 和 `app.logoshome.mobile`。Capacitor 打包使用 GitHub Actions 的 `FCM_ANDROID_CONFIG` 密钥，内容为 shell 的 google-services.json。手动打包放到 android/app。Expo 用 `GOOGLE_SERVICES_JSON` 指向 mobile 的文件 |
| iOS | `CALL_APNS_TEAM`、`CALL_APNS_KEY_ID`、`CALL_APNS_KEY`（完整 .p8 内容）。新版 Capacitor 按注册时上报的环境选择 APNs。旧版和 Expo 仍由 `CALL_APNS_SANDBOX=true` 选择沙盒，默认生产环境 | Apple App ID 和签名描述文件启用 Push Notifications。在 `apps/native` 执行 `CALL_APNS_ENV=development npm run sync:ios`，用 Xcode 打开 `ios/App/App.xcworkspace` 并选择真机和签名团队。TestFlight 和正式签名改为 `production` 后再同步和归档。Expo 需要带 expo-notifications 和 WebRTC 的原生包 |

Web 和 Capacitor 在「我的」打开来电通知，保存隐私设置并点击启用系统通知。Expo 在消息页点击开启锁屏来电提醒。每台设备独立注册，退出后重新登录需要重新启用。登录后 `GET /v1/calls/push` 可查看当前环境配置了哪些通道，不代表设备已成功收到通知。

仅对未归档的私聊发送提醒。推送携带会话 ID、到期时间、通用标题和提示，不含姓名、消息、SDP 或身份凭据。通知点击只打开应用，收到仍有效的房间邀请后才显示接听按钮。普通系统通知受系统权限、专注模式、后台限制和网络影响。iOS、Expo 和旧版 Android 已投递的系统提示可能留在通知中心。本实现没有使用 PushKit、CallKit 或 Android 全屏来电页面。

## 打包和排查

- GitHub Actions 在可信构建中读取 `FCM_ANDROID_CONFIG` 密钥，内容为客户端配置原文。构建脚本校验包名、发送方编号、应用 ID 和 API key。服务账号 JSON 留在 Worker，不能打进客户端。生产前核对两份配置的项目 ID 一致，确认 Android 设备有可用的 Google Play 服务。
- iOS 设备归档读取仓库变量 `CALL_APNS_ENV`。指定 `development` 或 `production`，与最终签名保持一致。不传该变量会在同步时关闭推送。模拟器包和未签名的归档无法验证真机推送。导出已签名的应用后，在 Mac 上运行 `bash apps/native/scripts/verify-ios-push.sh /path/to/App.app`，核对包名、签名授权和配置环境。归档重新签名后再次检查。
- 两个平台准备好后可将仓库变量 `REQUIRE_CALL_PUSH` 设为 `true`，让缺少推送配置的非 PR 打包失败。默认允许无配置构建并显示警告。登录后若配置接口返回不可用，检查 Worker 密钥格式。推送请求失败时 Worker 日志只记录平台和状态，不输出设备令牌或密钥。
- 新版 Capacitor 在 Android 8 及以上注册原生来电能力。FCM 高优先级数据消息由系统服务接收，应用在前台且屏幕解锁时转入应用内来电，其余情况走私密通知。主叫挂断、被叫拒绝或其他设备应答后，服务端尝试撤回来电。即使撤回丢失，系统也会按剩余邀请时间清理。不要强行停止应用后期待它继续接收推送。Android 设置里检查来电渠道是否允许声音和锁屏显示。
- iOS 使用普通 APNs alert。推送截止时间限制排队投递，无法远程撤下已经显示的通知。应用启动或回到前台时清理过期来电。若系统只允许在通知中心显示，请在「设置 → 通知 → LogosHome」开启锁定屏幕和声音，并检查专注模式。
- `apps/native` 中的 `npm test` 检查配置生成。在运行 `npm run sync:android` 后执行 `cd android && ./gradlew testDebugUnitTest`，通过 Robolectric 检查 Android 9、14、15 的来电通知、拒绝权限和音频路由。框架模拟无法验证实际无线推送、耳机声道或设备厂商的省电策略。

## 验收

- 先按 [媒体测试说明](../apps/web/scripts/README-media.md) 完成自动化检查。
- 用两台已登录的真机互拨。分别在前台、后台、锁屏状态下测试语音和视频。确认锁屏没有显示姓名和消息，点击后可以接听、拒接，主叫取消后不会自动接通。关闭通知或退出登录再测一次。
- Android 另测锁屏时快速挂断、另一设备接听、同一会话连续重拨和断网至邀请过期。检查迟到的撤回不会清掉第二次提醒。iOS 用开发签名和 TestFlight 各测一次，覆盖进程已由系统回收后点击通知冷启动。每轮记录系统版本、网络、锁屏状态、发送至显示耗时和实际出声设备，不记录推送令牌。
- 通话中切换 Wi-Fi 和蜂窝网络，短暂断网再恢复。检查双向语音、视频、计时、麦克风静音状态和挂断。通话超过五分钟后再切换网络，检查 TURN 凭据刷新。
- 分别测试听筒、扬声器、有线耳机及蓝牙耳机，拔出或断开耳机。检查切换时没有重复播放，结束通话后媒体播放器音量和路由正常。浏览器只有在支持音频输出选择时才显示切换按钮。
- 检查 Android 通知渠道、iOS 签名环境和服务器推送设置一致。使用测试账号和独立测试环境，不在测试日志保存设备令牌。

## ICE 和音频路由排障

- 自建 coturn 只配置了 `turn:` 或 UDP 地址时，凭据接口会补充同主机、同端口的 TCP 地址。已有明确的 TCP 或 TLS 入口时保留原配置。生产环境需要实际开放对应的中继监听端口和媒体端口。只允许 HTTPS 出站的网络建议另行部署带有效证书的 `turns:域名:443?transport=tcp`，并确认代理允许连接该地址。
- 在受管浏览器中保留 WebRTC 网络策略。若采集完成却没有候选地址，先检查 TURN 端口、代理 CONNECT 权限与证书。单条 701 错误不能说明整次呼叫失败，应同时查看选中的候选对和双向媒体计数。双方已交换应答但连接仍未建立时，主叫在约 6 秒后发起有次数限制的 ICE 重试。
- `GET /v1/calls/push` 的 `registered` 表示当前登录会话已有订阅。首次授权通过 POST 注册，系统令牌轮换通过 PATCH 更新当前平台和应用的既有订阅。关闭提醒后，即使旧回调再次到达也不会新建订阅。Android 的通知标签按会话区分，接听和挂断只清理对应提醒。
- 真机验收时，录下系统音频输出选择、应用按钮状态及实际出声设备。至少覆盖先插耳机再接听、通话中拔插、拒绝切换、切后台再返回、挂断后播放音乐。iOS 取消扬声器覆盖时系统可能选择外接耳机。
