
// AppDelegate.swift is compiled by the generated Xcode target.
import AVFoundation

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
    }
}

@objc(CallAudio)
final class CallAudio: CAPPlugin, CAPBridgedPlugin {
    let identifier = "CallAudio"
    let jsName = "CallAudio"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "route", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise)
    ]
    private let audio = AVAudioSession.sharedInstance()
    private var original: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

    @objc func route(_ call: CAPPluginCall) {
        do {
            if original == nil {
                original = (audio.category, audio.mode, audio.categoryOptions)
            }
            try audio.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth])
            try audio.setActive(true)
            let external = audio.currentRoute.outputs.contains { ![.builtInSpeaker, .builtInReceiver].contains($0.portType) }
            if !external || call.getBool("automatic") != true {
                try audio.overrideOutputAudioPort(call.getBool("speaker") == true ? .speaker : .none)
            }
            let port = audio.currentRoute.outputs.first?.portType
            let output = port == .builtInSpeaker ? "speaker" : (port == .builtInReceiver ? "earpiece" : "external")
            call.resolve(["output":output])
        } catch { call.reject("Audio routing failed") }
    }

    @objc func reset(_ call: CAPPluginCall) {
        if let saved = original {
            try? audio.overrideOutputAudioPort(.none)
            try? audio.setActive(false, options: [.notifyOthersOnDeactivation])
            try? audio.setCategory(saved.0, mode: saved.1, options: saved.2)
            original = nil
        }
        call.resolve()
    }
}
