
// AppDelegate.swift is compiled by the generated Xcode target.
import AVFoundation
import Speech
import WebKit
import UserNotifications

extension AppDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
}

// The system may deliver a route change for the speaker before its
// matching microphone is active. Never guess between multiple car inputs.
enum HandsFree {
    static func supports(_ port: AVAudioSessionPortDescription) -> Bool {
        [.bluetoothHFP, .bluetoothLE, .carAudio].contains(port.portType)
    }

    static func input(_ session: AVAudioSession) -> AVAudioSessionPortDescription? {
        let options = (session.availableInputs ?? []).filter(supports)
        if let output = session.currentRoute.outputs.first, supports(output) {
            let out = CallPort(id: output.uid, name: output.portName)
            let sameProfile = options.filter { $0.portType == output.portType }
            let ports = sameProfile.map { CallPort(id: $0.uid, name: $0.portName) }
            return out.inputIndex(in: ports).map { sameProfile[$0] }
        }
        return options.count == 1 ? options.first : nil
    }

    static func microphone(_ session: AVAudioSession) -> Bool? {
        guard let output = session.currentRoute.outputs.first, supports(output),
              let source = session.currentRoute.inputs.first else { return nil }
        guard supports(source) else { return false }
        guard let expected = input(session) else { return nil }
        return expected.uid == source.uid
    }

}

// AVAudioSession can retain a preferred HFP input while the recorder uses
// the handset after an interruption. Recheck the live route after it settles.
final class HandsFreeMonitor {
    private var retry: DispatchWorkItem?
    private var recovery = MicRecovery()

    func reset() {
        retry?.cancel()
        retry = nil
        recovery = MicRecovery()
    }

    func verify(_ session: AVAudioSession) {
        guard let output = session.currentRoute.outputs.first, HandsFree.supports(output),
              let input = HandsFree.input(session) else { reset(); return }
        let matched = HandsFree.microphone(session)
        if matched == true { reset(); return }
        guard recovery.request(input: input.uid, matched: matched) else { return }
        retry?.cancel()
        let task = DispatchWorkItem { [weak self] in
            guard self != nil, session.currentRoute.outputs.first?.uid == output.uid,
                  HandsFree.microphone(session) == false,
                  let live = HandsFree.input(session), live.uid == input.uid else { return }
            try? session.setPreferredInput(live)
        }
        retry = task
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.1, execute: task)
        if session.preferredInput?.uid != input.uid { try? session.setPreferredInput(input) }
    }
}

@objc(CallViewController)
final class CallViewController: CAPBridgeViewController {
    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let config = super.webViewConfiguration(for: instanceConfiguration)
        config.allowsPictureInPictureMediaPlayback = true
        return config
    }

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
        CAPPluginMethod(name: "enqueueUpload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelUpload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "transcribe", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelTranscription", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "prepareCalls", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disableCalls", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "callSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "route", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise)
    ]
    @objc func enqueueUpload(_ call: CAPPluginCall) {
        DispatchQueue.main.async { BackgroundUploads.shared.enqueue(call) }
    }
    @objc func cancelUpload(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            BackgroundUploads.shared.cancel(call.getString("id"))
            call.resolve()
        }
    }
    private var recognition: SFSpeechRecognitionTask?
    private var speechCall: CAPPluginCall?
    private var engine: SFSpeechRecognizer?

    private func finishSpeech(_ text: String?) {
        guard let call = speechCall else { return }
        speechCall = nil
        recognition?.cancel()
        recognition = nil
        engine = nil
        if let text = text { call.resolve(["text": text]) }
        else { call.reject("speechUnavailable") }
    }

    @objc func cancelTranscription(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.finishSpeech(nil)
            call.resolve()
        }
    }

    @objc func transcribe(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.finishSpeech(nil)
            self.speechCall = call
            SFSpeechRecognizer.requestAuthorization { status in
                DispatchQueue.main.async {
                    guard self.speechCall === call else { return }
                    guard status == .authorized,
                          let engine = SFSpeechRecognizer(locale: Locale(identifier: call.getString("lang") ?? "zh-CN")),
                          engine.supportsOnDeviceRecognition,
                          let data = Data(base64Encoded: call.getString("pcm") ?? ""),
                          !data.isEmpty, data.count <= 1936000, data.count % 2 == 0,
                          let format = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1),
                          let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(data.count/2)),
                          let channel = buffer.floatChannelData?[0] else {
                        self.finishSpeech(nil)
                        return
                    }
                    buffer.frameLength = buffer.frameCapacity
                    data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
                        for index in 0..<(data.count/2) {
                            let bits = UInt16(bytes[2*index]) | UInt16(bytes[2*index+1]) << 8
                            channel[index] = Float(Int16(bitPattern: bits)) / 32768
                        }
                    }
                    let request = SFSpeechAudioBufferRecognitionRequest()
                    request.requiresOnDeviceRecognition = true
                    request.shouldReportPartialResults = false
                    if let hints = call.options["phrases"] as? [String], !hints.isEmpty {
                        request.taskHint = .dictation
                        request.contextualStrings = Array(hints.prefix(96))
                        if #available(iOS 16, *) { request.addsPunctuation = true }
                    }
                    self.engine = engine
                    self.recognition = engine.recognitionTask(with: request) { result, error in
                        DispatchQueue.main.async {
                            guard self.speechCall === call else { return }
                            if let result = result, result.isFinal {
                                self.finishSpeech(result.bestTranscription.formattedString)
                            } else if error != nil { self.finishSpeech(nil) }
                        }
                    }
                    request.append(buffer)
                    request.endAudio()
                    DispatchQueue.main.asyncAfter(deadline: .now() + 75) { [weak self, weak call] in
                        if let call = call, self?.speechCall === call { self?.finishSpeech(nil) }
                    }
                }
            }
        }
    }

    private let handsFree = HandsFreeMonitor()
    private let audio = AVAudioSession.sharedInstance()
    private var original: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

    private var observers: [NSObjectProtocol] = []
    private var wantsSpeaker = false
    private var selectedPort: String?
    private var previousProximity = false

    private var carPort: AVAudioSessionPortDescription? {
        HandsFree.input(audio)
    }

    private var status: [String: Any] {
        var state: [String: Any] = ["output": output, "bluetoothAvailable": carPort != nil || output == "bluetooth"]
        if let mic = HandsFree.microphone(audio) { state["bluetoothMic"] = mic }
        return state
    }
    private func proximity() {
        UIDevice.current.isProximityMonitoringEnabled = output == "earpiece" && !interrupted
    }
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
            let progress = CallProgress.load()
            call.resolve(["push": true, "environment": env,
                          "callsDisabled": UserDefaults.standard.bool(forKey: "callsDisabled"),
                          "callExpires": Int(progress.expires), "callStage": progress.stage,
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
        if automatic && output == "bluetooth" {
            handsFree.verify(audio)
        } else if selectedPort == "bluetooth" {
            guard let device = carPort else { throw NSError(domain:"CallAudio", code:1) }
            try audio.overrideOutputAudioPort(.none)
            try audio.setPreferredInput(device)
            handsFree.verify(audio)
        } else if selectedPort == "earpiece" {
            try audio.overrideOutputAudioPort(.none)
            try audio.setPreferredInput(audio.availableInputs?.first { $0.portType == .builtInMic })
        } else if !automatic || (output != "external" && output != "bluetooth") {
            try audio.setPreferredInput(nil)
            try audio.overrideOutputAudioPort(wantsSpeaker ? .speaker : .none)
        }
    }

    private func refresh() {
        proximity()
        notifyListeners("routeChanged", data: status)
    }

    private func listen() {
        observe(AVAudioSession.routeChangeNotification) { plugin, event in
            // Never fall back to loudspeaker after a headset is unplugged.
            if let raw = event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
               AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable {
                plugin.wantsSpeaker = false
                plugin.selectedPort = nil
                try? plugin.audio.setPreferredInput(nil)
                try? plugin.audio.overrideOutputAudioPort(.none)
            }
            if !plugin.interrupted { plugin.handsFree.verify(plugin.audio) }
            plugin.refresh()
        }
        observe(AVAudioSession.interruptionNotification) { plugin, event in
            guard let raw = event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
            plugin.interrupted = raw == AVAudioSession.InterruptionType.began.rawValue
            if plugin.interrupted { plugin.handsFree.reset() }
            plugin.proximity()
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
        case .bluetoothHFP, .bluetoothLE, .carAudio: return "bluetooth"
        default: return "external"
        }
    }

    @objc func current(_ call: CAPPluginCall) {
        call.resolve(status)
    }

    @objc func route(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            do {
                if self.original == nil {
                    self.original = (self.audio.category, self.audio.mode, self.audio.categoryOptions)
                    self.previousProximity = UIDevice.current.isProximityMonitoringEnabled
                    self.listen()
                }
                self.handsFree.reset()
                self.selectedPort = call.getString("target")
                self.wantsSpeaker = call.getBool("speaker") == true
                try self.activate(automatic: call.getBool("automatic") == true)
                self.proximity()
                call.resolve(self.status)
            } catch { call.reject("Audio routing failed") }
        }
    }

    private func restore() {
        handsFree.reset()
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
        interrupted = false
        wantsSpeaker = false
        if let saved = original {
            original = nil
            selectedPort = nil
            UIDevice.current.isProximityMonitoringEnabled = previousProximity
            try? audio.setPreferredInput(nil)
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
