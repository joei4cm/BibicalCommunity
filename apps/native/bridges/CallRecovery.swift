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
