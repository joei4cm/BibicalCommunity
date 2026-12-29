@main
struct CallRecoveryTest {
    static func main() {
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
