import Foundation
@main
struct CallRecoveryTest {
    static func main() {
        let suite = "test-" + UUID().uuidString
        let store = UserDefaults(suiteName: suite)!
        defer { store.removePersistentDomain(forName: suite) }
        CallProgress.save(123, 1, in: store)
        CallProgress.save(123, 4, in: store)
        CallProgress.save(123, 2, in: store)
        precondition(CallProgress.load(store).stage == 4)
        CallProgress.save(124, 1, in: store)
        CallProgress.save(123, 3, in: store)
        precondition(CallProgress.load(store).stage == 1)
        precondition(CallProgress.load(store).expires == 124)
        var bandwidth = VoiceBandwidth()
        precondition(bandwidth.sample(loss: 0.1, delay: nil, jitter: nil))
        precondition(bandwidth.sample(loss: nil, delay: nil, jitter: nil))
        precondition(bandwidth.sample(loss: 0, delay: 0.1, jitter: 0))
        precondition(bandwidth.sample(loss: 0, delay: 0.1, jitter: 0))
        precondition(!bandwidth.sample(loss: 0, delay: 0.1, jitter: 0))
        precondition(bandwidth.sample(loss: 0, delay: 0.51, jitter: 0))
        var rings = IncomingRings()
        let first = rings.identifier(room: "dm", deadline: 30000, now: 0)
        precondition(first == rings.identifier(room: "dm", deadline: 30000, now: 500))
        let retired = rings.identifier(room: "dm", deadline: 31000, now: 600, activeRegistry: false)
        precondition(retired != first && !rings.claim(room: "dm", id: retired))
        precondition(rings.claim(room: "dm", id: first))
        precondition(!rings.claim(room: "dm", id: first))
        let second = rings.identifier(room: "dm", deadline: 41000, now: 11000)
        let stale = rings.identifier(room: "dm", deadline: 30000, now: 12000)
        precondition(!rings.claim(room: "dm", id: stale))
        precondition(rings.claim(room: "dm", id: second))
        let expired = rings.identifier(room: "other", deadline: 1000, now: 1001)
        precondition(!rings.claim(room: "other", id: expired))
        let car = CallPort(id:"car", name:"HFP")
        let other = CallPort(id:"second", name:"HFP")
        precondition(car.inputIndex(in:[other,car]) == 1)
        precondition(car.inputIndex(in:[other,CallPort(id:"another",name:"HFP")]) == nil)
        precondition(car.inputIndex(in:[]) == nil)
        var flow = CallAudioFlow()
        precondition(flow.sample(tx: "a", sent: 20, rx: "b", received: 10, port: nil) == nil)
        precondition(flow.sample(tx: "a", sent: 30, rx: "b", received: 10, port: nil) == nil)
        precondition(flow.sample(tx: "a", sent: 30, rx: "b", received: 20, port: nil) == nil)
        precondition(flow.sample(tx: "other", sent: 40, rx: "b", received: 30, port: nil) == nil)
        flow.reset()
        precondition(flow.sample(tx: "a", sent: 50, rx: "b", received: 40, port: "car") == nil)
        precondition(flow.sample(tx: "a", sent: 60, rx: "b", received: 50, port: "headset") == 5)
        precondition(flow.sample(tx: "a", sent: 70, rx: "b", received: 60, port: "headset") == 6)
        precondition(flow.sample(tx: "a", sent: 80, rx: "b", received: 70, port: nil) == nil)
        precondition(flow.sample(tx:"a", sent:90, rx:"b", received:80, port:"car", source:"mic", captured:0, decoded:0) == nil)
        precondition(flow.sample(tx:"a", sent:100, rx:"b", received:90, port:"car", source:"mic", captured:0, decoded:1) == nil)
        precondition(flow.sample(tx:"a", sent:110, rx:"b", received:100, port:"car", source:"mic", captured:1, decoded:1) == nil)
        precondition(flow.sample(tx:"a", sent:120, rx:"b", received:110, port:"car", source:"mic", captured:2, decoded:2) == 7)
        var recovery = MicRecovery()
        precondition(!recovery.request(input: "car", matched: nil))
        precondition(recovery.request(input: "car", matched: false))
        precondition(!recovery.request(input: "car", matched: false))
        precondition(recovery.request(input: "other", matched: false))
        precondition(!recovery.request(input: "other", matched: true))
        precondition(recovery.request(input: "other", matched: false))
        precondition(!recovery.request(input: nil, matched: false))
        precondition(recovery.request(input: "other", matched: false))
        var gate = CallAudioGate()
        precondition(!gate.microphone && !gate.playback)
        gate.active = true
        precondition(gate.playback && gate.microphone)
        gate.muted = true
        gate.held = true
        gate.active = false
        gate.active = true
        precondition(!gate.playback && !gate.microphone)
        gate.held = false
        precondition(gate.playback && !gate.microphone)
        gate.muted = false
        precondition(gate.microphone)
        gate.interrupted = true
        precondition(!gate.microphone && !gate.playback)
        gate.muted = true
        gate.interrupted = false
        precondition(!gate.microphone && gate.playback)
        var invite = RingRetry()
        for status in [401, 403, 409, 410] {
            precondition(invite.next(status: status, remaining: 20) == nil)
        }
        precondition(invite.next(status: nil, remaining: 0.3) == nil)
        for delay in [0.35, 0.7, 1.4, 2.8] {
            precondition(invite.next(status: 503, remaining: 20) == delay)
        }
        precondition(invite.next(status: nil, remaining: 20) == nil)
        var policy = CallRecovery()
        for status in [401, 403, 409, 410] {
            precondition(policy.retry(status: status) == nil && !policy.active)
        }
        for delay in [0.35, 0.7, 1.4, 2.8, 2.8] {
            precondition(policy.retry(status: nil) == delay && policy.active)
        }
        policy.restored()
        precondition(!policy.active)
        precondition(policy.retry(status: 503) == 0.35)
    }
}
