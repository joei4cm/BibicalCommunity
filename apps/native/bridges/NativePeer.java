package app.logoshome.shell;

import android.content.Context;
import android.media.AudioManager;
import android.media.AudioDeviceInfo;
import org.webrtc.audio.JavaAudioDeviceModule;
import android.os.Handler;
import android.os.Looper;

import org.json.*;
import org.webrtc.*;

import java.util.*;
import java.util.function.Consumer;

/** Audio-only answerer. Serialize SDP and trickle ICE on the service thread. */
final class NativePeer implements PeerConnection.Observer {
    private static boolean initialized;
    private final PeerConnectionFactory factory;
    private final JavaAudioDeviceModule module;
    private int inputId = -1;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Consumer<String> send;
    private final Consumer<Boolean> mediaState;
    private final Runnable failed;
    private final Consumer<Collection<RTCStats>> audioReport;
    private final PeerConnection pc;
    private final AudioSource source;
    private final RtpSender sender;
    private boolean capped;
    private int improving;
    private final Runnable report = this::readStats;
    private final AudioTrack track;
    private final List<IceCandidate> candidates = new ArrayList<>();
    private boolean busy, ready, closed;
    private String pending;

    NativePeer(
            Context context,
            JSONArray servers,
            Consumer<String> send,
            Consumer<Boolean> mediaState,
            Consumer<Collection<RTCStats>> audioReport,
            Runnable failed)
            throws JSONException {
        this.send = send;
        this.mediaState = mediaState;
        this.audioReport = audioReport;
        this.failed = failed;
        PeerConnection.RTCConfiguration config = configuration(servers);
        if (!initialized) {
            PeerConnectionFactory.initialize(
                    PeerConnectionFactory.InitializationOptions.builder(
                                    context.getApplicationContext())
                            .setEnableInternalTracer(false)
                            .createInitializationOptions());
            initialized = true;
        }
        // Keep the input preference scoped to this call. The factory owns
        // the native reference after creation, while Java retains route control.
        module = JavaAudioDeviceModule.builder(context.getApplicationContext()).createAudioDeviceModule();
        try {
            factory = PeerConnectionFactory.builder().setAudioDeviceModule(module).createPeerConnectionFactory();
        } finally { module.release(); }
        PeerConnection connection = factory.createPeerConnection(config, this);
        if (connection == null) {
            factory.dispose();
            throw new IllegalStateException("Unable to create peer");
        }
        pc = connection;
        source = factory.createAudioSource(new MediaConstraints());
        track = factory.createAudioTrack("voice", source);
        sender = pc.addTrack(track, Collections.singletonList("call"));
        main.postDelayed(report, 3000);
    }

    private static PeerConnection.RTCConfiguration configuration(JSONArray servers)
            throws JSONException {
        List<PeerConnection.IceServer> ice = new ArrayList<>();
        for (int i = 0; i < servers.length(); i++) {
            JSONObject entry = servers.getJSONObject(i);
            JSONArray urls = entry.optJSONArray("urls");
            if (urls == null) urls = new JSONArray().put(entry.getString("urls"));
            for (int j = 0; j < urls.length(); j++)
                ice.add(
                        PeerConnection.IceServer.builder(urls.getString(j))
                                .setUsername(entry.optString("username"))
                                .setPassword(entry.optString("credential"))
                                .createIceServer());
        }
        PeerConnection.RTCConfiguration config = new PeerConnection.RTCConfiguration(ice);
        config.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
        return config;
    }

    boolean refresh(JSONArray servers) throws JSONException {
        candidates.clear();
        pending = null;
        return !closed && pc.setConfiguration(configuration(servers));
    }

    void mute(boolean muted) {
        if (!closed) track.setEnabled(!muted);
    }

    void ice(JSONObject item) throws JSONException {
        IceCandidate c =
                new IceCandidate(
                        item.optString("sdpMid", "0"),
                        item.optInt("sdpMLineIndex"),
                        item.getString("candidate"));
        if (ready && !busy) pc.addIceCandidate(c);
        else if (candidates.size() < 128) candidates.add(c);
    }

    private void post(Runnable action) {
        main.post(
                () -> {
                    if (!closed) action.run();
                });
    }

    private class Step implements SdpObserver {
        public void onCreateSuccess(SessionDescription sdp) {}

        public void onSetSuccess() {}

        public void onCreateFailure(String error) {
            post(failed);
        }

        public void onSetFailure(String error) {
            post(failed);
        }
    }

    void offer(String sdp) {
        if (busy) {
            pending = sdp;
            return;
        }
        busy = true;
        pc.setRemoteDescription(
                new Step() {
                    @Override
                    public void onSetSuccess() {
                        post(NativePeer.this::answer);
                    }
                },
                new SessionDescription(SessionDescription.Type.OFFER, sdp));
    }

    private void answer() {
        pc.createAnswer(
                new Step() {
                    @Override
                    public void onCreateSuccess(SessionDescription sdp) {
                        post(() -> local(sdp));
                    }
                },
                new MediaConstraints());
    }

    private void local(SessionDescription sdp) {
        pc.setLocalDescription(
                new Step() {
                    @Override
                    public void onSetSuccess() {
                        post(
                                () -> {
                                    send.accept(
                                            "{\"type\":\"answer\",\"sdp\":"
                                                    + JSONObject.quote(sdp.description)
                                                    + "}");
                                    busy = false;
                                    ready = true;
                                    for (IceCandidate c : candidates) pc.addIceCandidate(c);
                                    candidates.clear();
                                    if (pending != null) {
                                        String next = pending;
                                        pending = null;
                                        offer(next);
                                    }
                                });
                    }
                },
                sdp);
    }

    private void readStats() {
        if (closed) return;
        pc.getStats(stats -> post(() -> {
            if (ready && !busy) {
                audioReport.accept(stats.getStatsMap().values());
                for (RTCStats stream : stats.getStatsMap().values()) {
                    Map<String, Object> data = stream.getMembers();
                    if (!"remote-inbound-rtp".equals(stream.getType()) || !"audio".equals(data.get("kind"))) continue;
                    adapt(data);
                    break;
                }
            }
            main.postDelayed(report, 3000);
        }));
    }

    private static double metric(Map<String, Object> data, String key) {
        Object value = data.get(key);
        return value instanceof Number ? ((Number) value).doubleValue() : -1;
    }

    private void adapt(Map<String, Object> data) {
        double loss = metric(data, "fractionLost");
        double delay = metric(data, "roundTripTime");
        double jitter = metric(data, "jitter");
        if (loss < 0 && delay < 0 && jitter < 0) return;
        boolean limit = loss >= 0.08 || delay >= 0.5 || jitter >= 0.08;
        if (limit) improving = 0;
        if (limit == capped || (!limit && ++improving < 3)) return;
        RtpParameters params = sender.getParameters();
        if (params.encodings.isEmpty()) return;
        RtpParameters.Encoding encoding = params.encodings.get(0);
        if (limit ? encoding.maxBitrateBps != null : !Integer.valueOf(20000).equals(encoding.maxBitrateBps)) return;
        encoding.maxBitrateBps = limit ? 20000 : null;
        if (sender.setParameters(params)) capped = limit;
    }

    void rebindInput(AudioManager audio) {
        if (!closed && CallBluetooth.selected(audio)) {
            inputId = -1;
            followOutput(audio);
        }
    }

    void followOutput(AudioManager audio) {
        if (closed) return;
        try {
            AudioDeviceInfo input = CallBluetooth.capture(audio, inputId != -1);
            if (input == null || inputId == input.getId()) return;
            module.setPreferredInputDevice(input);
            inputId = input.getId();
        } catch (RuntimeException changed) { /* OS routing remains the fallback. */ }
    }

    void close() {
        if (closed) return;
        closed = true;
        main.removeCallbacks(report);
        pc.dispose();
        track.dispose();
        source.dispose();
        factory.dispose();
    }

    @Override
    public void onIceCandidate(IceCandidate c) {
        post(
                () -> {
                    try {
                        JSONObject data =
                                new JSONObject()
                                        .put("candidate", c.sdp)
                                        .put("sdpMid", c.sdpMid)
                                        .put("sdpMLineIndex", c.sdpMLineIndex);
                        send.accept(
                                new JSONObject()
                                        .put("type", "ice")
                                        .put("candidate", data)
                                        .toString());
                    } catch (JSONException error) {
                        failed.run();
                    }
                });
    }

    @Override
    public void onIceConnectionChange(PeerConnection.IceConnectionState state) {
        if (state == PeerConnection.IceConnectionState.CONNECTED
                || state == PeerConnection.IceConnectionState.COMPLETED)
            post(() -> mediaState.accept(true));
        if (state == PeerConnection.IceConnectionState.DISCONNECTED
                || state == PeerConnection.IceConnectionState.FAILED)
            post(() -> mediaState.accept(false));
    }

    @Override
    public void onSignalingChange(PeerConnection.SignalingState state) {}

    @Override
    public void onIceConnectionReceivingChange(boolean receiving) {}

    @Override
    public void onIceGatheringChange(PeerConnection.IceGatheringState state) {}

    @Override
    public void onIceCandidatesRemoved(IceCandidate[] c) {}

    @Override
    public void onAddStream(MediaStream stream) {}

    @Override
    public void onRemoveStream(MediaStream stream) {}

    @Override
    public void onDataChannel(DataChannel channel) {}

    @Override
    public void onRenegotiationNeeded() {}
}
