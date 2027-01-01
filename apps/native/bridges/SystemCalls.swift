import PushKit
import CallKit
import WebRTC
import CryptoKit
import Security

// Created from didFinishLaunching, before Capacitor loads. Only a device-scoped
// random secret is persisted. The chat session token never leaves the WebView.
final class SystemCalls: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
    static let shared = SystemCalls()
    private let provider: CXProvider
    private var registry: PKPushRegistry?
    private let handsFree = HandsFreeMonitor()
    private var routeObserver: NSObjectProtocol?
    private var interruptionObserver: NSObjectProtocol?
    private var rings = IncomingRings()
    private var current: IncomingAudio?
    private let defaults = UserDefaults.standard
    private let endpointKey = "incomingCallEndpoint"
    private let keyQuery: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "app.logoshome.shell.incoming",
        kSecAttrAccount as String: "device"
    ]
    var tokenChanged: (() -> Void)?
    private(set) var token: String?
    // On a cold launch the ordinary APNs callback can precede PushKit.
    // Distinguish an outstanding callback from an explicit invalidation.
    private var awaitingVoipToken = false

    private override init() {
        let config = CXProviderConfiguration(localizedName: "加利利")
        config.supportedHandleTypes = [.generic]
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 1
        config.supportsVideo = false
        config.includesCallsInRecents = false
        provider = CXProvider(configuration: config)
        super.init()
        provider.setDelegate(self, queue: .main)
    }

    private func secret(create: Bool) -> String? {
        var query = keyQuery
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if let data = item as? Data { return String(data: data, encoding: .utf8) }
        guard create, status == errSecItemNotFound else { return nil }
        let value = SymmetricKey(size: .bits256).withUnsafeBytes { $0.map { String(format: "%02x", $0) }.joined() }
        var attributes = keyQuery
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        attributes[kSecValueData as String] = Data(value.utf8)
        return SecItemAdd(attributes as CFDictionary, nil) == errSecSuccess ? value : nil
    }

    func start() {
        guard !defaults.bool(forKey: "callsDisabled"), registry == nil, defaults.string(forKey: endpointKey) != nil else { return }
        let push = PKPushRegistry(queue: .main)
        awaitingVoipToken = true
        registry = push
        push.delegate = self
        push.desiredPushTypes = [.voIP]
    }

    func configure(_ base: String, prompt: Bool, completion: @escaping ([String: Any]) -> Void) {
        guard let url = URL(string: base), url.scheme == "https", url.host != nil,
              url.user == nil, url.password == nil else { completion([:]); return }
        if prompt { defaults.removeObject(forKey: "callsDisabled") }
        guard !defaults.bool(forKey: "callsDisabled") else { completion([:]); return }
        let audio = AVAudioSession.sharedInstance()
        if prompt && audio.recordPermission == .undetermined {
            audio.requestRecordPermission { _ in
                DispatchQueue.main.async { self.configure(base, prompt: false, completion: completion) }
            }
            return
        }
        guard audio.recordPermission == .granted, let key = secret(create: true) else {
            completion([:]); return
        }
        defaults.set(base, forKey: endpointKey)
        start()
        var info: [String: Any] = ["callKeyHash": SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()]
        if let value = token { info["voipToken"] = value }
        else if awaitingVoipToken { info["voipPending"] = true }
        completion(info)
    }

    func disable() {
        defaults.set(true, forKey: "callsDisabled")
        tokenChanged = nil
        rings = IncomingRings()
        registry?.desiredPushTypes = []
        awaitingVoipToken = false
        registry = nil
        token = nil
        defaults.removeObject(forKey: "callProgress")
        defaults.removeObject(forKey: endpointKey)
        SecItemDelete(keyQuery as CFDictionary)
        finish(.remoteEnded)
        // The shell registers remote notifications solely for call alerts.
        // Revoke the ordinary APNs fallback too if the Worker is unreachable.
        UIApplication.shared.unregisterForRemoteNotifications()
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { notes in
            let ids = notes.filter {
                $0.request.content.userInfo["kind"] as? String == "incoming-call"
            }.map { $0.request.identifier }
            if !ids.isEmpty { center.removeDeliveredNotifications(withIdentifiers: ids) }
        }
    }

    func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
        guard type == .voIP, registry === self.registry else { return }
        awaitingVoipToken = false
        token = credentials.token.map { String(format: "%02x", $0) }.joined()
        tokenChanged?()
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        guard type == .voIP, registry === self.registry else { return }
        awaitingVoipToken = false
        token = nil
        tokenChanged?()
    }

    func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                      for type: PKPushType, completion: @escaping () -> Void) {
        guard type == .voIP else { completion(); return }
        let data = payload.dictionaryPayload
        let room = data["conversationId"] as? String ?? ""
        let expiry = Int64(data["expires"] as? String ?? "") ?? 0
        let id = rings.identifier(room: room, deadline: expiry,
            now: Int64(Date().timeIntervalSince1970 * 1000), activeRegistry: registry === self.registry)
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: "加利利")
        update.localizedCallerName = data["video"] as? Bool == true ? "加利利 · 视频来电（语音接听）" : "加利利"
        update.supportsHolding = true
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        // iOS requires a synchronous report for EVERY VoIP delivery. Do not
        // wait for WebKit, keychain access, authentication or ICE first.
        provider.reportNewIncomingCall(with: id, update: update) { error in
            DispatchQueue.main.async {
                defer { completion() }
                let now = Int64(Date().timeIntervalSince1970 * 1000)
                if registry === self.registry, expiry > now, expiry <= now + 60_000,
                   data["kind"] as? String == "incoming-call" {
                    CallProgress.save(expiry, 1)
                }
                guard error == nil, self.current?.id != id else { return }
                guard registry === self.registry, self.rings.claim(room: room, id: id), self.current == nil,
                      data["kind"] as? String == "incoming-call",
                      room.range(of: "^[a-zA-Z0-9_-]{1,100}$", options: .regularExpression) != nil,
                      let base = self.defaults.string(forKey: self.endpointKey),
                      let key = self.secret(create: false),
                      let call = IncomingAudio(id: id, base: base, room: room, expiry: expiry, key: key)
                else { self.provider.reportCall(with: id, endedAt: Date(), reason: .failed); return }
                CallProgress.save(expiry, 2)
                self.current = call
                call.ended = { [weak self] reason in
                    if self?.current?.id == id { self?.finish(reason) }
                }
                call.start()
            }
        }
    }

    private func stopObservingRoute() {
        handsFree.reset()
        if let observer = routeObserver { NotificationCenter.default.removeObserver(observer) }
        routeObserver = nil
        if let observer = interruptionObserver { NotificationCenter.default.removeObserver(observer) }
        interruptionObserver = nil
    }

    private func finish(_ reason: CXCallEndedReason?) {
        guard let call = current else { return }
        stopObservingRoute()
        current = nil
        call.stop()
        if let reason = reason { provider.reportCall(with: call.id, endedAt: Date(), reason: reason) }
    }

    func providerDidReset(_ provider: CXProvider) { finish(nil) }
    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        guard let call = current, call.id == action.callUUID,
              AVAudioSession.sharedInstance().recordPermission == .granted else {
            action.fail()
            if current?.id == action.callUUID { finish(.failed) }
            return
        }
        do {
            try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth])
            call.answer(action)
        } catch { action.fail(); finish(.failed) }
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        guard let call = current, call.id == action.callUUID else { action.fail(); return }
        call.hangup()
        action.fulfill()
        finish(nil)
    }

    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        guard let call = current, call.id == action.callUUID else { action.fail(); return }
        call.muted = action.isMuted
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXSetHeldCallAction) {
        guard let call = current, call.id == action.callUUID else { action.fail(); return }
        call.setHeld(action.isOnHold)
        if call.playing { handsFree.verify(AVAudioSession.sharedInstance()) }
        else { handsFree.reset() }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, timedOutPerforming action: CXAction) {
        if let action = action as? CXCallAction, current?.id == action.callUUID {
            current?.pendingAnswer = nil
            finish(.failed)
        }
    }

    func provider(_ provider: CXProvider, didActivate session: AVAudioSession) {
        let audio = RTCAudioSession.sharedInstance()
        audio.audioSessionDidActivate(session)
        current?.activate(true)
        stopObservingRoute()
        guard let call = current else { return }
        if call.playing { handsFree.verify(session) }
        interruptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification, object: session, queue: .main
        ) { [weak self, weak call] note in
            guard let call = call, self?.current === call,
                  let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
            let options = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            if type == .began {
                self?.handsFree.reset()
                call.interrupt(true)
            } else if AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume) {
                call.interrupt(false)
                if call.playing { self?.handsFree.verify(session) }
            }
        }
        routeObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification, object: session, queue: .main
        ) { [weak self, weak call] _ in
            guard let call = call, self?.current === call else { return }
            call.routeChanged()
            if call.playing { self?.handsFree.verify(session) }
        }
    }

    func provider(_ provider: CXProvider, didDeactivate session: AVAudioSession) {
        let audio = RTCAudioSession.sharedInstance()
        stopObservingRoute()
        current?.activate(false)
        audio.isAudioEnabled = false
        audio.audioSessionDidDeactivate(session)
    }
}

// Native audio keeps an answered call independent of suspended JavaScript.
// No audio track is created until the room confirms this exact invitation.
private final class IncomingAudio: NSObject, RTCPeerConnectionDelegate {
    private static let factory: RTCPeerConnectionFactory = {
        _ = RTCInitializeSSL()
        return RTCPeerConnectionFactory()
    }()
    let id: UUID
    let expiry: TimeInterval
    private let request: URLRequest
    private var socket: URLSessionWebSocketTask?
    private var resumeToken: String?
    private var recovery = CallRecovery()
    private var recoveryDeadline: DispatchWorkItem?
    private var iceDeadline: DispatchWorkItem?
    private var wasConnected = false
    private let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
    private var pc: RTCPeerConnection?
    private var track: RTCAudioTrack?
    private var servers: [RTCIceServer] = []
    private var candidates: [RTCIceCandidate] = []
    private var offer: String?
    private var negotiating = false
    private var ringRetry = RingRetry()
    private var ready = false
    private var stopped = false
    private var connected = false
    private var closing = false
    private var flow = CallAudioFlow()
    func routeChanged() { flow.reset() }
    private var gate = CallAudioGate()
    var playing: Bool { gate.playback && !stopped }
    var muted: Bool {
        get { gate.muted }
        set { gate.muted = newValue; applyAudio() }
    }
    func setHeld(_ held: Bool) { gate.held = held; applyAudio() }
    func activate(_ active: Bool) {
        gate.active = active
        gate.interrupted = false
        applyAudio()
    }
    func interrupt(_ interrupted: Bool) {
        guard gate.active else { return }
        gate.interrupted = interrupted
        applyAudio()
    }
    private func applyAudio() {
        guard !stopped else { return }
        if !gate.microphone { flow.reset() }
        track?.isEnabled = gate.microphone
        if pc != nil { RTCAudioSession.sharedInstance().isAudioEnabled = gate.playback }
    }
    var pendingAnswer: CXAnswerCallAction?
    var ended: ((CXCallEndedReason) -> Void)?

    init?(id: UUID, base: String, room: String, expiry: Int64, key: String) {
        self.id = id
        self.expiry = Double(expiry) / 1000
        let remaining = self.expiry - Date().timeIntervalSince1970
        guard remaining > 0, remaining <= 60, var url = URLComponents(string: base),
              url.scheme == "https" else { return nil }
        url.scheme = "wss"
        url.path += "/v1/calls/native/ws"
        url.queryItems = [URLQueryItem(name: "conversationId", value: room),
                          URLQueryItem(name: "expires", value: String(expiry))]
        guard let endpoint = url.url else { return nil }
        var request = URLRequest(url: endpoint, timeoutInterval: 8)
        request.setValue("Call " + key, forHTTPHeaderField: "Authorization")
        self.request = request
        super.init()
    }

    func start() {
        connect()
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, expiry - Date().timeIntervalSince1970)) { [weak self] in
            if let self = self, self.pc == nil, self.pendingAnswer == nil { self.ended?(.unanswered) }
        }
    }

    private func connect() {
        guard !closing, !stopped, socket == nil else { return }
        if resumeToken == nil && expiry <= Date().timeIntervalSince1970 {
            ended?(.unanswered)
            return
        }
        var next = request
        if let token = resumeToken { next.setValue(token, forHTTPHeaderField: "X-Call-Resume") }
        let task = URLSession.shared.webSocketTask(with: next)
        socket = task
        task.resume()
        receive(task)
        heartbeat(task)
    }

    private func heartbeat(_ task: URLSessionWebSocketTask) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self, weak task] in
            guard let self = self, let task = task, task === self.socket, !self.stopped else { return }
            let timeout = DispatchWorkItem { [weak self] in self?.lost(task) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 6, execute: timeout)
            task.sendPing { [weak self] error in
                DispatchQueue.main.async {
                    timeout.cancel()
                    guard let self = self, task === self.socket else { return }
                    if error != nil { self.lost(task) } else { self.heartbeat(task) }
                }
            }
        }
    }

    private func lost(_ task: URLSessionWebSocketTask) {
        guard !closing, !stopped, task === socket else { return }
        socket = nil
        flow.reset()
        let status = (task.response as? HTTPURLResponse)?.statusCode
        let closed = task.closeCode == .normalClosure || task.closeCode == .policyViolation
        task.cancel(with: .goingAway, reason: nil)
        if !closed, resumeToken == nil, pc == nil,
           let delay = ringRetry.next(status: status, remaining: expiry - Date().timeIntervalSince1970) {
            ready = false
            servers.removeAll()
            candidates.removeAll()
            offer = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.connect() }
            return
        }
        guard !closed, resumeToken != nil, let delay = recovery.retry(status: status) else {
            ended?(.remoteEnded)
            return
        }
        if recoveryDeadline == nil {
            let timeout = DispatchWorkItem { [weak self] in self?.ended?(.failed) }
            recoveryDeadline = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + 23, execute: timeout)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.connect() }
    }

    private var bandwidth = VoiceBandwidth()
    private var capped = false

    private func checkAudio(_ report: RTCStatisticsReport) {
        guard connected, gate.microphone, !recovery.active, !negotiating else {
            flow.reset()
            return
        }
        let streams = report.statistics.filter { ($0.value.values["kind"] as? String) == "audio" }
        let outgoing = streams.filter { $0.value.type == "outbound-rtp" }
        let incoming = streams.filter { $0.value.type == "inbound-rtp" }
        guard outgoing.count == 1, incoming.count == 1,
              let tx = outgoing.first, let rx = incoming.first,
              let sent = tx.value.values["packetsSent"] as? NSNumber,
              let received = rx.value.values["packetsReceived"] as? NSNumber else {
            flow.reset()
            return
        }
        let session = AVAudioSession.sharedInstance()
        let port = HandsFree.microphone(session) == true ? session.currentRoute.outputs.first?.uid : nil
        let source = tx.value.values["mediaSourceId"] as? String
        let capture = source.flatMap { streams[$0] }
        let captured = (capture?.values["totalAudioEnergy"] as? NSNumber)?.doubleValue
        let decoded = (rx.value.values["totalAudioEnergy"] as? NSNumber)?.doubleValue
        if let stage = flow.sample(tx: tx.key, sent: sent.int64Value,
                                   rx: rx.key, received: received.int64Value, port: port,
                                   source: source, captured: captured ?? -1, decoded: decoded ?? -1) {
            CallProgress.save(Int64((expiry * 1000).rounded()), stage)
        }
    }

    private func scheduleReport() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            guard let self = self, !self.stopped, let peer = self.pc else { return }
            guard self.connected else { self.scheduleReport(); return }
            peer.statistics { [weak self] report in
                DispatchQueue.main.async {
                    guard let self = self, !self.stopped else { return }
                    defer { self.scheduleReport() }
                    self.checkAudio(report)
                    guard self.connected, let stream = report.statistics.values.first(where: {
                        $0.type == "remote-inbound-rtp" && ($0.values["kind"] as? String) == "audio"
                    }), let sender = self.pc?.senders.first(where: { $0.track?.kind == "audio" }) else { return }
                    func metric(_ key: String) -> Double? { (stream.values[key] as? NSNumber)?.doubleValue }
                    let limit = self.bandwidth.sample(loss: metric("fractionLost"),
                        delay: metric("roundTripTime"), jitter: metric("jitter"))
                    guard self.capped != limit else { return }
                    let params = sender.parameters
                    guard let encoding = params.encodings.first,
                          limit ? encoding.maxBitrateBps == nil : encoding.maxBitrateBps?.intValue == 20000 else { return }
                    encoding.maxBitrateBps = limit ? NSNumber(value: 20000) : nil
                    sender.parameters = params
                    self.capped = sender.parameters.encodings.first?.maxBitrateBps?.intValue == 20000
                }
            }
        }
    }

    private func mediaState(_ up: Bool) {
        guard !stopped else { return }
        if up {
            if !wasConnected {
                CallProgress.save(Int64((expiry * 1000).rounded()), 4)
                scheduleReport()
            }
            wasConnected = true
            iceDeadline?.cancel()
            iceDeadline = nil
        } else if connected {
            flow.reset()
            let timeout = DispatchWorkItem { [weak self] in self?.ended?(.failed) }
            iceDeadline = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + 25, execute: timeout)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) { [weak self] in
                guard let self = self, !self.connected, self.iceDeadline === timeout else { return }
                self.send(["type": "ice-restart"])
            }
            // Keep a healthy signal path while waiting for the restart offer.
            DispatchQueue.main.asyncAfter(deadline: .now() + 7) { [weak self] in
                guard let self = self, !self.connected, !self.recovery.active,
                      self.iceDeadline === timeout, let task = self.socket else { return }
                self.lost(task)
            }
        }
        connected = up
    }

    func answer(_ action: CXAnswerCallAction) {
        guard pendingAnswer == nil, pc == nil, expiry > Date().timeIntervalSince1970 else { action.fail(); return }
        CallProgress.save(Int64((expiry * 1000).rounded()), 3)
        pendingAnswer = action
        if ready { send(["type":"accept-native"]) }
    }

    func hangup() {
        closing = true
        guard let ws = socket else { return }
        let message = pc == nil && pendingAnswer == nil
            ? #"{"type":"hangup","reason":"declined"}"# : #"{"type":"hangup"}"#
        ws.send(.string(message)) { _ in ws.cancel(with: .normalClosure, reason: nil) }
    }

    func stop() {
        activate(false)
        stopped = true
        pendingAnswer?.fail()
        pendingAnswer = nil
        recoveryDeadline?.cancel()
        iceDeadline?.cancel()
        if !closing { socket?.cancel(with: .normalClosure, reason: nil) }
        socket = nil
        resumeToken = nil
        pc?.close()
        pc = nil
        track = nil
    }

    private func send(_ frame: [String: Any]) {
        guard !stopped, !recovery.active, let socket = socket, let data = try? JSONSerialization.data(withJSONObject: frame) else { return }
        socket.send(.data(data)) { [weak self] error in
            if error != nil { DispatchQueue.main.async { self?.lost(socket) } }
        }
    }

    private func receive(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self, !self.stopped, task === self.socket else { return }
                let data: Data
                switch result {
                case .success(.data(let bytes)): data = bytes
                case .success(.string(let text)): data = Data(text.utf8)
                default: self.lost(task); return
                }
                if let frame = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    self.handle(frame)
                }
                if !self.stopped && task === self.socket { self.receive(task) }
            }
        }
    }

    private func handle(_ frame: [String: Any]) {
        switch frame["type"] as? String {
        case "joined":
            let entries = frame["iceServers"] as? [[String: Any]] ?? []
            servers = entries.compactMap { item -> RTCIceServer? in
                let urls = item["urls"] as? [String] ?? [item["urls"] as? String ?? ""]
                guard !urls.isEmpty, !urls[0].isEmpty else { return nil }
                return RTCIceServer(urlStrings: urls, username: item["username"] as? String, credential: item["credential"] as? String)
            }
            if recovery.active {
                guard frame["resume"] as? Bool == true, let peer = pc else { ended?(.failed); return }
                let config = peer.configuration
                config.iceServers = servers
                guard peer.setConfiguration(config) else { ended?(.failed); return }
                candidates.removeAll()
                offer = nil
                recoveryDeadline?.cancel()
                recoveryDeadline = nil
                recovery.restored()
            }
        case "ring":
            guard let deadline = frame["expires"] as? NSNumber,
                  deadline.doubleValue / 1000 == expiry, expiry > Date().timeIntervalSince1970 else {
                ended?(.unanswered)
                return
            }
            if !ready { ready = true; if pendingAnswer != nil { send(["type":"accept-native"]) } }
        case "native-accepted":
            guard let action = pendingAnswer, pc == nil else { return }
            resumeToken = frame["resumeToken"] as? String
            let config = RTCConfiguration()
            config.iceServers = servers
            config.sdpSemantics = .unifiedPlan
            let audio = RTCAudioSession.sharedInstance()
            audio.useManualAudio = true
            audio.isAudioEnabled = gate.playback
            guard let peer = Self.factory.peerConnection(with: config, constraints: constraints, delegate: self)
                else { ended?(.failed); return }
            pc = peer
            let local = Self.factory.audioTrack(withTrackId: "voice")
            local.isEnabled = gate.microphone
            track = local
            _ = peer.add(local, streamIds: ["call"])
            pendingAnswer = nil
            action.fulfill()
            negotiate()
            DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in
                if let self = self, !self.wasConnected { self.ended?(.failed) }
            }
        case "offer", "screen-offer":
            offer = frame["sdp"] as? String
            negotiate()
        case "ice":
            guard let item = frame["candidate"] as? [String: Any], let sdp = item["candidate"] as? String else { return }
            let ice = RTCIceCandidate(sdp: sdp, sdpMLineIndex: item["sdpMLineIndex"] as? Int32 ?? 0, sdpMid: item["sdpMid"] as? String)
            if let peer = pc, peer.remoteDescription != nil && !negotiating { peer.add(ice) }
            else if candidates.count < 128 { candidates.append(ice) }
        case "hangup", "error":
            ended?(frame["reason"] as? String == "answered-elsewhere" ? .answeredElsewhere : .remoteEnded)
        default: break
        }
    }

    private func negotiate() {
        guard !stopped, !negotiating, let peer = pc, let sdp = offer else { return }
        offer = nil
        negotiating = true
        peer.setRemoteDescription(RTCSessionDescription(type: .offer, sdp: sdp)) { [weak self] error in
            DispatchQueue.main.async {
                guard let self = self, !self.stopped else { return }
                guard error == nil else { self.ended?(.failed); return }
                peer.answer(for: self.constraints) { [weak self] answer, error in
                    guard let answer = answer, error == nil else {
                        DispatchQueue.main.async { self?.ended?(.failed) }
                        return
                    }
                    peer.setLocalDescription(answer) { [weak self] error in
                        DispatchQueue.main.async {
                            guard let self = self, !self.stopped else { return }
                            guard error == nil else { self.ended?(.failed); return }
                            self.send(["type":"answer", "sdp":answer.sdp])
                            self.negotiating = false
                            for candidate in self.candidates { peer.add(candidate) }
                            self.candidates.removeAll()
                            self.negotiate()
                        }
                    }
                }
            }
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        DispatchQueue.main.async { [weak self] in
            self?.send(["type":"ice", "candidate":["candidate":candidate.sdp,
                "sdpMid":candidate.sdpMid ?? "0", "sdpMLineIndex":candidate.sdpMLineIndex]])
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange state: RTCIceConnectionState) {
        DispatchQueue.main.async { [weak self] in
            if state == .connected || state == .completed { self?.mediaState(true) }
            if state == .disconnected || state == .failed { self?.mediaState(false) }
        }
    }
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange state: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange state: RTCIceGatheringState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
}
