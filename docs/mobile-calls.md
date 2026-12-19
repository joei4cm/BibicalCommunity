# 移动端来电提醒与通话验收

## 发布配置

在目标 D1 应用 `apps/api/migrations/0016_call_push.sql`。配置现有 TURN 中继，确认登录后请求 `POST /v1/calls/turn-credentials` 返回 `hasRelay=true`。在 Worker 的密钥管理中设置对应平台的变量，私钥和服务账号只放在服务端。

| 平台 | Worker 配置 | 客户端配置 |
| --- | --- | --- |
| PWA | `CALL_VAPID_PUBLIC` 和 `CALL_VAPID_PRIVATE` 为同一套 Web Push VAPID 的 base64url 公钥和私钥，`CALL_VAPID_CONTACT` 为 mailto 地址 | HTTPS 生产构建，需要已激活的 Service Worker。iOS 16.4 及以上先添加到主屏幕 |
| Android | `CALL_FCM_SERVICE_ACCOUNT` 为启用 Firebase Cloud Messaging HTTP v1 权限的服务账号 JSON | 同一 Firebase 项目下分别注册 `app.logoshome.shell` 和 `app.logoshome.mobile`。Capacitor 打包使用 GitHub Actions 的 `FCM_ANDROID_CONFIG` 密钥，内容为 shell 的 google-services.json。手动打包放到 android/app。Expo 用 `GOOGLE_SERVICES_JSON` 指向 mobile 的文件 |
| iOS | `CALL_APNS_TEAM`、`CALL_APNS_KEY_ID`、`CALL_APNS_KEY`（完整 .p8 内容）。开发证书设 `CALL_APNS_SANDBOX=true`，生产环境去掉该变量 | Apple App ID 和签名描述文件启用 Push Notifications。Capacitor 真机打包执行 `CALL_APNS_ENV=development npm run build:ios`，TestFlight 和正式签名改为 `production`。Expo 需要带 expo-notifications 和 WebRTC 的原生包 |

Web 和 Capacitor 在「我的」打开来电通知，保存隐私设置并点击启用系统通知。Expo 在消息页点击开启锁屏来电提醒。每台设备独立注册，退出后重新登录需要重新启用。登录后 `GET /v1/calls/push` 可查看当前环境配置了哪些通道，不代表设备已成功收到通知。

仅对未归档的私聊发送提醒。推送携带会话 ID、到期时间、通用标题和提示，不含姓名、消息、SDP 或身份凭据。通知点击只打开应用，收到仍有效的房间邀请后才显示接听按钮。普通系统通知受系统权限、专注模式、后台限制和网络影响。对方挂断后，已投递的系统提示可能留在通知中心。本实现没有使用 PushKit、CallKit 或 Android 全屏来电页面。

## 验收

- 先按 [媒体测试说明](../apps/web/scripts/README-media.md) 完成自动化检查。
- 用两台已登录的真机互拨。分别在前台、后台、锁屏状态下测试语音和视频。确认锁屏没有显示姓名和消息，点击后可以接听、拒接，主叫取消后不会自动接通。关闭通知或退出登录再测一次。
- 通话中切换 Wi-Fi 和蜂窝网络，短暂断网再恢复。检查双向语音、视频、计时、麦克风静音状态和挂断。通话超过五分钟后再切换网络，检查 TURN 凭据刷新。
- 分别测试听筒、扬声器、有线耳机及蓝牙耳机，拔出或断开耳机。检查切换时没有重复播放，结束通话后媒体播放器音量和路由正常。浏览器只有在支持音频输出选择时才显示切换按钮。
- 检查 Android 通知渠道、iOS 签名环境和服务器推送设置一致。使用测试账号和独立测试环境，不在测试日志保存设备令牌。
