import Foundation

// An unanswered invitation has no resume credential. Only retry the same
// short-lived invitation, never a refused or expired one.
struct RingRetry {
    private var attempts = 0

    mutating func next(status: Int?, remaining: TimeInterval) -> TimeInterval? {
        if let status = status, (400..<500).contains(status) { return nil }
        let delays = [0.35, 0.7, 1.4, 2.8]
        guard attempts < delays.count, remaining > delays[attempts] else { return nil }
        defer { attempts += 1 }
        return delays[attempts]
    }
}

// One retry sequence per accepted call. The wall-clock deadline belongs to IncomingAudio.
struct CallRecovery {
    private(set) var active = false
    private var delay = 0.35

    mutating func retry(status: Int?) -> Double? {
        if let status = status, [401, 403, 409, 410].contains(status) { return nil }
        active = true
        defer { delay = min(delay * 2, 2.8) }
        return delay
    }

    mutating func restored() {
        self = CallRecovery()
    }
}

// CallKit can activate the audio session before or after WebRTC creates
// its track. Hold and user mute must survive both orderings and reconnects.
struct CallAudioGate {
    var active = false
    var held = false
    var muted = false
    var interrupted = false
    var playback: Bool { active && !held && !interrupted }
    var microphone: Bool { playback && !muted }
}

// PushKit requires a CallKit report even for repeated deliveries. Keep one
// UUID per ring and let only one successful callback claim the audio session.
struct IncomingRings {
    private struct Ring {
        let deadline: Int64
        let id = UUID()
        var claimed = false
    }
    private var latest = [String: Ring]()

    mutating func identifier(room: String, deadline: Int64, now: Int64, activeRegistry: Bool = true) -> UUID {
        // CallKit still requires a report for a retired registry. Use a fresh
        // UUID without modifying the active account's ring or its claim.
        guard activeRegistry else { return UUID() }
        latest = latest.filter { $0.value.deadline > now }
        guard !room.isEmpty, deadline > now, deadline <= now + 60_000 else { return UUID() }
        if let ring = latest[room], ring.deadline >= deadline {
            return ring.deadline == deadline ? ring.id : UUID()
        }
        let ring = Ring(deadline: deadline)
        latest[room] = ring
        return ring.id
    }

    mutating func claim(room: String, id: UUID) -> Bool {
        guard let ring = latest[room], ring.id == id, !ring.claimed else { return false }
        latest[room]?.claimed = true
        return true
    }
}

// Only apply a ceiling to an otherwise uncapped audio stream. Missing RTCP
// reports during an ICE restart are not evidence of recovery.
struct VoiceBandwidth {
    private var improving = 0
    private(set) var limited = false

    mutating func sample(loss: Double?, delay: Double?, jitter: Double?) -> Bool {
        guard loss != nil || delay != nil || jitter != nil else { return limited }
        if (loss ?? 0) >= 0.08 || (delay ?? 0) >= 0.5 || (jitter ?? 0) >= 0.08 {
            limited = true
            improving = 0
        } else if limited {
            improving += 1
            if improving >= 3 { limited = false }
        }
        return limited
    }
}

// Input and output ports can use distinct UIDs. Prefer an exact match,
// then a unique display name. Do not guess among identically named cars.
struct CallPort {
    let id: String
    let name: String

    func inputIndex(in candidates: [CallPort]) -> Int? {
        if let index = candidates.firstIndex(where: { $0.id == id }) { return index }
        let matches = candidates.indices.filter { candidates[$0].name == name }
        if matches.count == 1 { return matches[0] }
        return candidates.count == 1 ? 0 : nil
    }
}

// One repair per mismatched route. A route change callback triggered by
// setPreferredInput must not cause an endless loop of reconfiguration.
struct MicRecovery {
    private var attempted: String?

    mutating func request(input: String?, matched: Bool?) -> Bool {
        guard let input = input, matched != true else {
            attempted = nil
            return false
        }
        guard matched == false, attempted != input else { return false }
        attempted = input
        return true
    }
}

// Local evidence only. Do not persist stream IDs, port UIDs or counters.
struct CallAudioFlow {
    private var previous: (tx: String, sent: Int64, rx: String, received: Int64, port: String?)?
    private var signal: (source: String?, captured: Double, decoded: Double)?
    private var reported = 4

    mutating func reset() { previous = nil }

    mutating func sample(tx: String, sent: Int64, rx: String, received: Int64, port: String?,
                         source: String? = nil, captured: Double = -1, decoded: Double = -1) -> Int? {
        guard sent >= 0, received >= 0 else { reset(); return nil }
        defer {
            previous = (tx, sent, rx, received, port)
            signal = (source, captured, decoded)
        }
        guard let old = previous, old.tx == tx, old.rx == rx,
              sent > old.sent, received > old.received else { return nil }
        var stage = port != nil && old.port == port ? 6 : 5
        if stage == 6, let last = signal, let source = source, last.source == source,
           last.captured >= 0, last.decoded >= 0, captured.isFinite, decoded.isFinite,
           captured > last.captured, decoded > last.decoded {
            stage = 7
        }
        guard stage > reported else { return nil }
        reported = stage
        return stage
    }
}

// Keep a single receipt for comparison with this registration's server result.
struct CallProgress {
    private(set) var expires: Int64 = 0
    private(set) var stage = 0

    mutating func record(_ deadline: Int64, _ next: Int) {
        guard deadline >= expires, deadline == expires ? next > stage : next == 1 else { return }
        expires = deadline
        stage = next
    }

    static func load(_ store: UserDefaults = .standard) -> CallProgress {
        let pair = store.array(forKey: "callProgress") as? [NSNumber]
        guard let values = pair, values.count == 2 else { return CallProgress() }
        return CallProgress(expires: values[0].int64Value, stage: values[1].intValue)
    }

    // All updates run on the main queue.
    static func save(_ deadline: Int64, _ stage: Int, in store: UserDefaults = .standard) {
        var progress = load(store)
        progress.record(deadline, stage)
        store.set([progress.expires, Int64(progress.stage)], forKey: "callProgress")
    }
}
