package app.logoshome.shell;

// Only a milestone leaves the call. Never persist counters, stream IDs or routes.
final class CallAudioFlow {
    private String sentId, receivedId;
    private long sent, received;
    private int handsFree = -1;
    private String sourceId;
    private double captured, decoded;
    private int reported = 4;

    void reset() {
        sentId = receivedId = null;
    }

    // Compare the same pair of local audio streams across consecutive samples.
    // Cumulative counters in a single report do not prove simultaneous traffic.
    int sample(String txId, long tx, String rxId, long rx, int port) {
        return sample(txId, tx, rxId, rx, port, null, 0, 0);
    }

    // DTX/comfort noise can keep packet counters moving in a silent call.
    int sample(String txId, long tx, String rxId, long rx, int port,
               String source, double captureEnergy, double remoteEnergy) {
        if (txId == null || rxId == null || tx < 0 || rx < 0) {
            reset();
            return 0;
        }
        boolean both = txId.equals(sentId) && rxId.equals(receivedId) && tx > sent && rx > received;
        int stage = port >= 0 && handsFree == port ? 6 : 5;
        if (stage == 6 && source != null && source.equals(sourceId)
                && captured >= 0 && decoded >= 0 && Double.isFinite(captureEnergy)
                && Double.isFinite(remoteEnergy) && captureEnergy > captured && remoteEnergy > decoded)
            stage = 7;
        sourceId = source;
        captured = captureEnergy;
        decoded = remoteEnergy;
        sentId = txId;
        receivedId = rxId;
        sent = tx;
        received = rx;
        handsFree = port;
        if (!both || stage <= reported) return 0;
        reported = stage;
        return stage;
    }
}
