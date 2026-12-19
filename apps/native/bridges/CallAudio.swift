
// AppDelegate.swift is compiled by the generated Xcode target.
import AVFoundation
import UserNotifications

extension AppDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
}

@objc(CallViewController)
final class CallViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(CallAudio())
        NotificationCenter.default.addObserver(self, selector: #selector(clearExpiredAlerts(_:)),
            name: UIApplication.didBecomeActiveNotification, object: nil)
        clearExpiredAlerts(nil)
    }

    @objc private func clearExpiredAlerts(_ event: Notification?) {
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { alerts in
            let now = Date().timeIntervalSince1970 * 1000
            let ids = alerts.compactMap { alert -> String? in
                let data = alert.request.content.userInfo
                guard data["kind"] as? String == "incoming-call",
                      let raw = data["expires"] as? String,
                      let expires = Double(raw), expires <= now else { return nil }
                return alert.request.identifier
            }
            if !ids.isEmpty { center.removeDeliveredNotifications(withIdentifiers: ids) }
        }
    }
}

@objc(CallAudio)
final class CallAudio: CAPPlugin, CAPBridgedPlugin {
    let identifier = "CallAudio"
    let jsName = "CallAudio"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "prepareCalls", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disableCalls", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "callSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "route", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise)
    ]
    private let audio = AVAudioSession.sharedInstance()
    private var original: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

    private var observers: [NSObjectProtocol] = []
    private var wantsSpeaker = false
    private var interrupted = false

    @objc func prepareCalls(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let system = SystemCalls.shared
            system.tokenChanged = { [weak self] in self?.notifyListeners("voipChanged", data: [:]) }
            system.configure(call.getString("base") ?? "", prompt: call.getBool("prompt") == true) { info in
                call.resolve(info)
            }
        }
    }

    @objc func disableCalls(_ call: CAPPluginCall) {
        DispatchQueue.main.async { SystemCalls.shared.disable(); call.resolve() }
    }

    @objc func callSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.reject("Settings unavailable")
                return
            }
            UIApplication.shared.open(url, options: [:]) { opened in
                if opened { call.resolve() } else { call.reject("Settings unavailable") }
            }
        }
    }

    @objc func available(_ call: CAPPluginCall) {
        #if targetEnvironment(simulator)
        call.resolve(["push": false])
        #else
        guard let env = Bundle.main.object(forInfoDictionaryKey: "LogosHomeAPNSEnvironment") as? String,
              ["development", "production"].contains(env) else {
            call.resolve(["push": false])
            return
        }
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            call.resolve(["push": true, "environment": env,
                          "microphone": AVAudioSession.sharedInstance().recordPermission == .granted,
                          "blocked": settings.authorizationStatus == .denied,
                          "lockScreenDisabled": settings.lockScreenSetting == .disabled])
        }
        #endif
    }

    private func observe(_ name: Notification.Name, _ handler: @escaping (CallAudio, Notification) -> Void) {
        observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) {
            [weak self] event in
            guard let self = self, self.original != nil else { return }
            handler(self, event)
        })
    }

    private func activate(automatic: Bool) throws {
        if audio.category != .playAndRecord || audio.mode != .voiceChat ||
            !audio.categoryOptions.contains(.allowBluetooth) {
            try audio.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth])
        }
        try audio.setActive(true)
        if output != "external" || !automatic {
            try audio.overrideOutputAudioPort(wantsSpeaker ? .speaker : .none)
        }
    }

    private func refresh() {
        notifyListeners("routeChanged", data: ["output": output])
    }

    private func listen() {
        observe(AVAudioSession.routeChangeNotification) { plugin, event in
            // Never fall back to loudspeaker after a headset is unplugged.
            if let raw = event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
               AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable {
                plugin.wantsSpeaker = false
                try? plugin.audio.overrideOutputAudioPort(.none)
            }
            plugin.refresh()
        }
        observe(AVAudioSession.interruptionNotification) { plugin, event in
            guard let raw = event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
            plugin.interrupted = raw == AVAudioSession.InterruptionType.began.rawValue
            let options = event.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            if !plugin.interrupted && AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume) {
                try? plugin.activate(automatic: true)
                plugin.refresh()
            }
        }
        observe(AVAudioSession.mediaServicesWereResetNotification) { plugin, _ in
            if !plugin.interrupted { try? plugin.activate(automatic: true) }
            plugin.refresh()
        }
        observe(UIApplication.didBecomeActiveNotification) { plugin, _ in
            if !plugin.interrupted { try? plugin.activate(automatic: true) }
            plugin.refresh()
        }
    }

    private var output: String {
        switch audio.currentRoute.outputs.first?.portType {
        case .builtInSpeaker: return "speaker"
        case .builtInReceiver: return "earpiece"
        default: return "external"
        }
    }

    @objc func current(_ call: CAPPluginCall) {
        call.resolve(["output": output])
    }

    @objc func route(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            do {
                if self.original == nil {
                    self.original = (self.audio.category, self.audio.mode, self.audio.categoryOptions)
                    self.listen()
                }
                self.wantsSpeaker = call.getBool("speaker") == true
                try self.activate(automatic: call.getBool("automatic") == true)
                call.resolve(["output": self.output])
            } catch { call.reject("Audio routing failed") }
        }
    }

    private func restore() {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
        interrupted = false
        wantsSpeaker = false
        if let saved = original {
            original = nil
            try? audio.overrideOutputAudioPort(.none)
            try? audio.setActive(false, options: [.notifyOthersOnDeactivation])
            try? audio.setCategory(saved.0, mode: saved.1, options: saved.2)
        }
    }

    @objc func reset(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.restore()
            call.resolve()
        }
    }

    deinit { restore() }
}
