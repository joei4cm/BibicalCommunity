package app.logoshome.shell;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import org.json.*;
import org.webrtc.*;

import java.util.*;
import java.util.function.Consumer;

/** Audio-only answerer. Serialize SDP and trickle ICE on the service thread. */
final class NativePeer implements PeerConnection.Observer {
    private static PeerConnectionFactory factory;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Consumer<String> send;
    private final Consumer<Boolean> mediaState;
    private final Runnable failed;
    private final PeerConnection pc;
    private final AudioSource source;
    private final AudioTrack track;
    private final List<IceCandidate> candidates = new ArrayList<>();
    private boolean busy, ready, closed;
    private String pending;

    NativePeer(
            Context context,
            JSONArray servers,
            Consumer<String> send,
            Consumer<Boolean> mediaState,
            Runnable failed)
            throws JSONException {
        this.send = send;
        this.mediaState = mediaState;
        this.failed = failed;
        if (factory == null) {
            PeerConnectionFactory.initialize(
                    PeerConnectionFactory.InitializationOptions.builder(
                                    context.getApplicationContext())
                            .setEnableInternalTracer(false)
                            .createInitializationOptions());
            factory = PeerConnectionFactory.builder().createPeerConnectionFactory();
        }
        pc = Objects.requireNonNull(factory.createPeerConnection(configuration(servers), this));
        source = factory.createAudioSource(new MediaConstraints());
        track = factory.createAudioTrack("voice", source);
        pc.addTrack(track, Collections.singletonList("call"));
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

    void close() {
        if (closed) return;
        closed = true;
        pc.dispose();
        track.dispose();
        source.dispose();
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
