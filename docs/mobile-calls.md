# 移动端来电提醒与通话验收

## 发布配置

可以直接在 Worker 配置密钥。也可以将下表中的 FCM 服务账号和 APNs 三个同名密钥配置为 GitHub Actions Secrets，由 Deploy Cloudflare 发布任务同步。缺省时保留原 Worker 配置，更新 APNs 时必须同时提供三项。生产密钥不要写入源码。

在目标 D1 应用 `apps/api/migrations/0016_call_push.sql`。配置现有 TURN 中继，确认登录后请求 `POST /v1/calls/turn-credentials` 返回 `hasRelay=true`。在 Worker 的密钥管理中设置对应平台的变量，私钥和服务账号只放在服务端。

| 平台 | Worker 配置 | 客户端配置 |
| --- | --- | --- |
| PWA | `CALL_VAPID_PUBLIC` 和 `CALL_VAPID_PRIVATE` 为同一套 Web Push VAPID 的 base64url 公钥和私钥，`CALL_VAPID_CONTACT` 为 mailto 地址 | HTTPS 生产构建，需要已激活的 Service Worker。iOS 16.4 及以上先添加到主屏幕 |
| Android | `CALL_FCM_SERVICE_ACCOUNT` 为启用 Firebase Cloud Messaging HTTP v1 权限的服务账号 JSON | 同一 Firebase 项目下分别注册 `app.logoshome.shell` 和 `app.logoshome.mobile`。Capacitor 打包使用 GitHub Actions 的 `FCM_ANDROID_CONFIG` 密钥，内容为 shell 的 google-services.json。手动打包放到 android/app。Expo 用 `GOOGLE_SERVICES_JSON` 指向 mobile 的文件 |
| iOS | `CALL_APNS_TEAM`、`CALL_APNS_KEY_ID`、`CALL_APNS_KEY`（完整 .p8 内容）。新版 Capacitor 按注册时上报的环境选择 APNs。旧版和 Expo 仍由 `CALL_APNS_SANDBOX=true` 选择沙盒，默认生产环境 | Apple App ID 和签名描述文件启用 Push Notifications。在 `apps/native` 执行 `CALL_APNS_ENV=development npm run sync:ios`，用 Xcode 打开 `ios/App/App.xcworkspace` 并选择真机和签名团队。TestFlight 和正式签名改为 `production` 后再同步和归档。Expo 需要带 expo-notifications 和 WebRTC 的原生包 |

Web 和 Capacitor 在「我的」打开来电通知，保存隐私设置并点击启用系统通知。Expo 在消息页点击开启锁屏来电提醒。每台设备独立注册，退出后重新登录需要重新启用。登录后 `GET /v1/calls/push` 可查看当前环境配置了哪些通道，不代表设备已成功收到通知。

仅向开启通知且未归档的一对一私聊发送来电推送。载荷包含会话 ID、到期时间、通话类型和通用提示，不包含姓名、聊天内容、SDP 或登录凭据。Expo、PWA 和旧安装包仍使用普通系统通知。以下原生路径适用于 `apps/native` 的 Capacitor 安装包。

## 本机注册检查

在 Capacitor 安装包的「我的 → 系统」中查看来电注册状态。返回应用、令牌刷新或保存设置后会重新检查。检查本身不申请权限，也不会替用户开启通知。

- 安装包未启用推送时，需要重新打包。服务器未配置时，检查对应的 Worker 密钥。两种情况都无法通过反复授权修复。
- 在解锁时开启通知并授予麦克风权限。拒绝麦克风后仍可注册普通提醒。在应用设置中恢复权限后，再点一次开启系统通知。
- 普通提醒与系统接听分开显示。iOS 收到 PushKit 令牌并完成更新后才显示已注册系统来电。Android 全屏权限和应用权限使用不同的设置入口。
- `GET /v1/calls/push` 返回 `notifyCalls` 账号偏好和 `systemCalls` 当前会话的系统接听注册平台（`ios`、`android` 或 `null`）。接口不返回设备令牌或接听凭据。注册状态不能验证 APNs、FCM 的真实投递或音频链路。

## 系统接听

- iOS 在获得麦克风权限后申请 PushKit 令牌，独立于普通 APNs 令牌。Worker 使用 `app.logoshome.shell.voip`、`apns-push-type=voip` 和立即投递策略。每次 VoIP 推送立即报告 CallKit。取消走信令连接，不发送静默 VoIP 推送。令牌尚未就绪或 APNs 明确拒绝 VoIP 令牌时使用普通通知。无网络响应时避免重复投递。
- Android 8 及以上支持独立锁屏来电页，Android 12 及以上使用系统 CallStyle。Android 14 及以上开启通知后若提示全屏权限受限，可在「我的」进入系统特殊应用权限页，允许全屏通知。系统仍可选择横幅。拒绝全屏权限时保留通知接听和拒绝操作。上架前需确认 Google Play 的全屏通知和麦克风前台服务声明符合实际用途。
- 来电页只显示通用信息，不解除设备锁定。系统接听语音和视频邀请时均使用原生 WebRTC 音频，绝不自动启动相机。完整双向视频需要在应用内接听。原生通话中暂不支持切换至应用内视频。iOS 使用 CallKit 静音和系统输出控制，Android 使用通话中的静音、扬声器及挂断按钮。首次使用前在解锁状态下授权麦克风。
- 原生接听使用 HTTPS API 和独立设备密钥，iOS 存在设备钥匙串，Android 存在应用私有且排除备份的目录。Worker 根据订阅中的密钥摘要、会话有效期、隐私设置和成员关系校验设备。房间通过会话 ID 与精确截止时间核对邀请，确认接听后才创建麦克风轨道。登录令牌不会写入原生通话存储。服务端先于客户端部署，升级后重新开启系统通知，确认有可用的 TURN 中继。
- CI 运行 `apps/api/scripts/check-native-answer.mjs`，通过本地 Worker、D1 和真实 WebSocket 检查独占接听、过期、重放、拒接及撤销订阅。该测试使用模拟 SDP 和无效的测试推送配置，不能证明手机上的推送送达率或扬声器出声。

## 已接听通话的恢复和记录

- 原生设备接听成功后在内存中持有仅限该次通话的恢复凭据。断线后使用请求头重新校验设备、当前订阅、隐私设置和通话归属。原来电邀请不会延长，也不会再次响铃。先部署 Worker，再更新客户端。
- 信令中断时保留原来的媒体连接、静音状态和音频会话。重试从 350 毫秒开始，最多间隔 2.8 秒。客户端在 23 秒内尝试恢复，服务端在发现断线后保留 25 秒。收到明确挂断、鉴权失败或过期回复即停止。恢复后更新中继配置，由主叫重新协商 ICE。超出窗口、进程被回收或网络长期不可用时需要重新拨号。
- 拒接与超时未接使用不同的事件。聊天记录沿用加密控制消息，按通话 ID 合并，已接通和明确拒接优先于超时。私聊可按原语音或视频类型回拨。锁屏原生端不保存聊天密钥，记录依赖应用内一端成功写入。
- 真机回归时，先接通 45 秒再切换网络，排除原邀请仍有效的情况。验证无二次响铃、静音和计时未重置、恢复双向声音。分别测试另一端在重连期间挂断和订阅被撤销。

## 打包和排查

- GitHub Actions 在可信构建中读取 `FCM_ANDROID_CONFIG` 密钥，内容为客户端配置原文。构建脚本校验包名、发送方编号、应用 ID 和 API key。服务账号 JSON 留在 Worker，不能打进客户端。生产前核对两份配置的项目 ID 一致，确认 Android 设备有可用的 Google Play 服务。
- iOS 设备归档读取仓库变量 `CALL_APNS_ENV`。指定 `development` 或 `production`，与最终签名保持一致。不传该变量会在同步时关闭推送。模拟器包和未签名的归档无法验证真机推送。导出已签名的应用后，在 Mac 上运行 `bash apps/native/scripts/verify-ios-push.sh /path/to/App.app`，核对包名、签名授权和配置环境。归档重新签名后再次检查。
- 两个平台准备好后可将仓库变量 `REQUIRE_CALL_PUSH` 设为 `true`，让缺少推送配置的非 PR 打包失败。普通验证构建允许无配置并显示警告。完整发布需要固定签名和 Firebase 客户端配置。单独发布 Android 时也需要固定签名和证书指纹，若未强制推送，缺少 Firebase 时会在发布说明中注明后台来电不可用。登录后若配置接口返回不可用，检查 Worker 密钥格式。推送请求失败时 Worker 日志只记录平台和状态，不输出设备令牌或密钥。
- 新版 Capacitor 在 Android 8 及以上注册原生来电能力。FCM 高优先级数据消息由系统服务接收，应用在前台且屏幕解锁时转入应用内来电，其余情况尝试全屏来电或私密通知。主叫挂断、被叫拒绝或其他设备应答后，服务端尝试撤回来电。即使撤回丢失，系统也会按剩余邀请时间清理。不要强行停止应用后期待它继续接收推送。Android 设置里检查来电渠道是否允许声音和锁屏显示。
- iOS 的备用普通提醒使用 APNs alert。推送截止时间限制排队投递，无法远程撤下已经显示的通知。应用启动或回到前台时清理过期来电。若系统只允许在通知中心显示，请在「设置 → 通知 → LogosHome」开启锁定屏幕和声音，并检查专注模式。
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
