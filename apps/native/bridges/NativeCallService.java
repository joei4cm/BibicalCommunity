package app.logoshome.shell;

import android.app.*;
import android.content.*;
import android.media.*;
import android.os.*;

import okhttp3.*;

import org.json.*;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.concurrent.TimeUnit;

/** Bound while ringing. Promote only after a visible, user-initiated answer with mic permission. */
public final class NativeCallService extends Service {
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final OkHttpClient client =
            new OkHttpClient.Builder()
                    .followRedirects(false)
                    .pingInterval(15, TimeUnit.SECONDS)
                    .build();
    private static NativeCallService live;

    private static File file(Context c) {
        return new File(c.getNoBackupFilesDir(), "incoming-call");
    }

    private static String hex(byte[] bytes) {
        StringBuilder value = new StringBuilder();
        for (byte b : bytes) value.append(String.format("%02x", b & 255));
        return value.toString();
    }

    static synchronized String configure(Context c, String base) throws Exception {
        if (disabled(c)) return null;
        android.net.Uri uri = android.net.Uri.parse(base);
        if (!"https".equals(uri.getScheme())
                || uri.getHost() == null
                || uri.getUserInfo() != null
                || uri.getQuery() != null
                || uri.getFragment() != null) return null;
        String secret = null;
        if (configured(c)) {
            try (DataInputStream in = new DataInputStream(new FileInputStream(file(c)))) {
                if (base.equals(in.readUTF())) secret = in.readUTF();
            } catch (IOException ignored) {
            }
        }
        if (secret == null) {
            byte[] key = new byte[32];
            new SecureRandom().nextBytes(key);
            secret = hex(key);
            try (DataOutputStream out = new DataOutputStream(new FileOutputStream(file(c)))) {
                out.writeUTF(base);
                out.writeUTF(secret);
            }
        }
        return hex(
                MessageDigest.getInstance("SHA-256")
                        .digest(secret.getBytes(StandardCharsets.UTF_8)));
    }

    static boolean disabled(Context c) {
        return c.getSharedPreferences("call-consent", MODE_PRIVATE).getBoolean("disabled", false);
    }

    static synchronized void optIn(Context c) {
        c.getSharedPreferences("call-consent", MODE_PRIVATE).edit().remove("disabled").apply();
    }

    static boolean configured(Context c) {
        return !disabled(c) && file(c).isFile();
    }

    // Only correlate the most recent push. No room id or caller is recorded.
    static synchronized void progress(Context c, long deadline, int stage) {
        if (disabled(c)) return;
        SharedPreferences prefs = c.getSharedPreferences("call-progress", MODE_PRIVATE);
        long previous = prefs.getLong("expires", 0);
        if (deadline < previous || (stage > 1 && deadline != previous)
                || (deadline == previous && stage <= prefs.getInt("stage", 0))) return;
        prefs.edit().putLong("expires", deadline).putInt("stage", stage).apply();
    }

    static synchronized void disable(Context c) {
        CallAlerts.forget();
        c.getSharedPreferences("call-consent", MODE_PRIVATE).edit().putBoolean("disabled", true).apply();
        SharedPreferences notices = c.getSharedPreferences("call-notices", MODE_PRIVATE);
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        for (String room : notices.getAll().keySet()) manager.cancel("lh-call-" + room, 1);
        notices.edit().clear().apply();
        c.getSharedPreferences("call-progress", MODE_PRIVATE).edit().clear().apply();
        file(c).delete();
        main.post(
                () -> {
                    if (live != null) live.hangup();
                });
    }

    static boolean canOpen(Context c, String room, long expires) {
        if (disabled(c)) return false;
        // A cancellation marks the notice synchronously. The UI-thread
        // dismissal may still be queued when an old notification is tapped.
        if (live != null && live.matches(room, expires) && !live.finished && live.answered) return true;
        return expires > System.currentTimeMillis()
                && configured(c)
                && c.getSharedPreferences("call-notices", MODE_PRIVATE).getLong(room, 0) == expires;
    }

    static void dismiss(String room, long expires) {
        main.post(
                () -> {
                    if (live != null && live.matches(room, expires) && !live.answered) live.stop();
                });
    }

    final class Local extends Binder {
        NativeCallService service() {
            return NativeCallService.this;
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return new Local();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && intent.hasExtra("command")) {
            String command = intent.getStringExtra("command");
            if (room == null || finished) stopSelf(startId);
            else if (answered && room.equals(intent.getStringExtra("room"))
                    && expires == intent.getLongExtra("expires", 0)) {
                if ("hangup".equals(command)) hangup();
                else if (("mute".equals(command) && !muted)
                        || ("unmute".equals(command) && muted)) mute();
            }
        }
        return START_NOT_STICKY;
    }

    private Runnable render;
    private String room;
    private long expires;
    private WebSocket.Factory transport = client;
    private WebSocket ws;
    private Request request;
    private String resumeToken;
    private int attempts;
    private int ringRetries;
    private boolean invitationValid() {
        return expires > System.currentTimeMillis() && configured(this)
                && getSharedPreferences("call-notices", MODE_PRIVATE).getLong(room, 0) == expires;
    }
    boolean reconnecting;
    private boolean everConnected;
    private final Runnable reconnectDeadline = this::stop;
    private final Runnable iceDeadline = this::hangup;
    private final Runnable dial = this::connect;
    private final Runnable requestIce =
            () -> {
                if (!this.connected) send("{\"type\":\"ice-restart\"}");
            };
    private final Runnable restartIce =
            () -> {
                if (!this.finished && !this.connected && !reconnecting && ws != null) lost(ws);
            };
    private NativePeer peer;
    private JSONArray servers;
    private String offer;
    private final JSONArray ice = new JSONArray();
    private boolean ready;
    private final CallAudioFlow flow = new CallAudioFlow();
    private final CallBluetooth bluetooth = new CallBluetooth();
    private AudioManager audio;
    private AudioFocusRequest focus;
    private AudioDeviceCallback devices;
    private Runnable removeRouteListener;
    private int mode;
    boolean interrupted, routeError;
    long connectedSince;
    private boolean originalSpeaker;
    boolean answered, connected, muted, finished;

    private boolean matches(String id, long deadline) {
        return id.equals(room) && deadline == expires;
    }

    boolean attach(String id, long deadline, Runnable changed) {
        if (finished || (room != null && !matches(id, deadline))
                || (!answered && !canOpen(this, id, deadline))) return false;
        render = changed;
        if (room != null) return true;
        room = id;
        expires = deadline;
        live = this;
        try (DataInputStream in = new DataInputStream(new FileInputStream(file(this)))) {
            String base = in.readUTF();
            request =
                    new Request.Builder()
                            .url(
                                    base
                                            + "/v1/calls/native/ws?conversationId="
                                            + room
                                            + "&expires="
                                            + expires)
                            .header("Authorization", "Call " + in.readUTF())
                            .build();
            connect();
        } catch (Exception invalid) {
            stop();
            return false;
        }
        main.postDelayed(
                () -> {
                    if (peer == null) stop();
                },
                Math.max(1, expires - System.currentTimeMillis()));
        return true;
    }

    private void connect() {
        if (finished || ws != null) return;
        if (resumeToken == null && !invitationValid()) {
            stop();
            return;
        }
        Request next =
                resumeToken == null
                        ? request
                        : request.newBuilder().header("X-Call-Resume", resumeToken).build();
        ws =
                transport.newWebSocket(
                        next,
                        new WebSocketListener() {
                            @Override
                            public void onMessage(WebSocket socket, String text) {
                                main.post(
                                        () -> {
                                            if (socket == ws) handle(text);
                                        });
                            }

                            @Override
                            public void onClosing(WebSocket socket, int code, String reason) {
                                main.post(
                                        () -> {
                                            if (socket != ws) return;
                                            if (code == 1000 || code == 1008) stop();
                                            else lost(socket);
                                        });
                            }

                            @Override
                            public void onFailure(
                                    WebSocket socket, Throwable error, Response response) {
                                main.post(
                                        () -> {
                                            if (socket != ws) return;
                                            if (response != null && terminal(response.code()))
                                                stop();
                                            else lost(socket);
                                        });
                            }
                        });
    }

    static boolean terminal(int code) {
        return code == 401 || code == 403 || code == 409 || code == 410;
    }

    static long retryDelay(int attempt) {
        return 350L << Math.min(attempt, 3);
    }

    private void lost(WebSocket previous) {
        if (finished || ws != previous) return;
        ws = null;
        previous.cancel();
        if (resumeToken == null) {
            // A radio handover can interrupt the invitation before an answer.
            // Never reuse the previous socket's SDP or send an unconfirmed claim.
            long delay = retryDelay(ringRetries);
            if (peer != null || !invitationValid() || ringRetries >= 4
                    || System.currentTimeMillis() + delay >= expires) {
                stop();
                return;
            }
            ready = false;
            offer = null;
            servers = null;
            while (ice.length() != 0) ice.remove(ice.length() - 1);
            ringRetries++;
            main.postDelayed(dial, delay);
            return;
        }
        if (!reconnecting) {
            reconnecting = true;
            flow.reset();
            main.postDelayed(reconnectDeadline, 23000);
            update();
        }
        main.postDelayed(dial, retryDelay(attempts++));
    }

    private static double energy(org.webrtc.RTCStats stream) {
        Object value = stream.getMembers().get("totalAudioEnergy");
        return value instanceof Number ? ((Number) value).doubleValue() : -1;
    }

    private void audioReport(java.util.Collection<org.webrtc.RTCStats> streams) {
        if (!connected || finished || muted || interrupted || reconnecting || audio == null) {
            flow.reset();
            return;
        }
        String tx = null, rx = null;
        long sent = -1, received = -1;
        String source = null;
        double captured = -1, decoded = -1;
        for (var stream : streams) {
            var data = stream.getMembers();
            if (!"audio".equals(data.get("kind"))) continue;
            if ("outbound-rtp".equals(stream.getType()) && data.get("packetsSent") instanceof Number) {
                if (tx != null) { flow.reset(); return; }
                tx = stream.getId();
                if (data.get("mediaSourceId") instanceof String) source = (String) data.get("mediaSourceId");
                sent = ((Number) data.get("packetsSent")).longValue();
            }
            if ("inbound-rtp".equals(stream.getType()) && data.get("packetsReceived") instanceof Number) {
                if (rx != null) { flow.reset(); return; }
                rx = stream.getId();
                decoded = energy(stream);
                received = ((Number) data.get("packetsReceived")).longValue();
            }
        }
        // Some vehicle kits finish switching input after the route callback.
        bluetooth.verify(audio);
        int port = CallBluetooth.confirmedPort(audio);
        if (port >= 0 && source != null) {
            for (var stream : streams) {
                if ("media-source".equals(stream.getType()) && source.equals(stream.getId()))
                    captured = energy(stream);
            }
        }
        int stage = flow.sample(tx, sent, rx, received, port, source, captured, decoded);
        if (stage > 0) progress(this, expires, stage);
    }

    private void mediaState(boolean up) {
        if (finished) return;
        if (up) {
            if (!everConnected) progress(this, expires, 4);
            if (!everConnected) connectedSince = SystemClock.elapsedRealtime();
            everConnected = true;
            main.removeCallbacks(requestIce);
            main.removeCallbacks(restartIce);
            main.removeCallbacks(iceDeadline);
        } else if (connected) {
            flow.reset();
            // Give transient route changes time to recover before requesting fresh ICE.
            main.postDelayed(requestIce, 1800);
            // A legacy caller may not understand the request. Fall back to resume.
            main.postDelayed(restartIce, 7000);
            main.postDelayed(iceDeadline, 25000);
        }
        connected = up;
        update();
    }

    void detach() {
        render = null;
    }

    private PendingIntent control(String command) {
        Intent intent = new Intent(this, NativeCallService.class)
                .setAction("call." + room + "." + expires + "." + command)
                .putExtra("room", room).putExtra("expires", expires).putExtra("command", command);
        return PendingIntent.getService(this, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    String phase() {
        if (interrupted) return "音频已暂停";
        if (reconnecting || (!connected && connectedSince > 0)) return "正在重新连接…";
        return connected ? "通话中" : "正在连接…";
    }

    private Notification ongoingNotification() {
        PendingIntent end = control("hangup");
        Notification.Builder note = new Notification.Builder(this, "ongoing-calls")
                .setCategory(Notification.CATEGORY_CALL)
                .setSmallIcon(android.R.drawable.sym_call_incoming)
                .setContentTitle("加利利")
                .setContentText(phase() + (muted ? " · 已静音" : ""))
                .setContentIntent(IncomingCallActivity.open(this, room, expires, false, "active"))
                .setOngoing(true).setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .addAction(android.R.drawable.ic_btn_speak_now, muted ? "取消静音" : "静音",
                        control(muted ? "unmute" : "mute"));
        if (connectedSince > 0) note.setUsesChronometer(true)
                .setWhen(System.currentTimeMillis() - (SystemClock.elapsedRealtime() - connectedSince));
        if (Build.VERSION.SDK_INT >= 31) {
            android.app.Person person = new android.app.Person.Builder().setName("加利利").build();
            note.setStyle(Notification.CallStyle.forOngoingCall(person, end));
        } else note.addAction(android.R.drawable.ic_menu_close_clear_cancel, "挂断", end);
        return note.build();
    }

    // Keep only the CPU awake during an answered handshake or recovery.
    // No lock while ringing, during normal media, or after hangup.
    private PowerManager.WakeLock connectingLock;

    void keepConnecting() {
        boolean needed = answered && !finished && (!connected || reconnecting);
        try {
            if (needed && connectingLock == null) {
                PowerManager.WakeLock lock = getSystemService(PowerManager.class)
                        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Galilee:CallConnect");
                lock.setReferenceCounted(false);
                lock.acquire(26000L);
                connectingLock = lock;
            } else if (!needed && connectingLock != null) {
                if (connectingLock.isHeld()) connectingLock.release();
                connectingLock = null;
            }
        } catch (RuntimeException denied) {
            connectingLock = null;
        }
    }

    private void update() {
        keepConnecting();
        if (answered && !finished && audio != null) {
            if (peer != null) peer.followOutput(audio);
            try {
                getSystemService(NotificationManager.class).notify(22, ongoingNotification());
            } catch (SecurityException denied) { /* In-app controls remain available. */ }
        }
        if (render != null) render.run();
    }

    private void handle(String text) {
        if (finished) return;
        try {
            JSONObject frame = new JSONObject(text);
            switch (frame.getString("type")) {
                case "joined":
                    servers = frame.getJSONArray("iceServers");
                    if (reconnecting) {
                        if (!frame.optBoolean("resume") || peer == null || !peer.refresh(servers)) {
                            hangup();
                            return;
                        }
                        reconnecting = false;
                        attempts = 0;
                        main.removeCallbacks(reconnectDeadline);
                        update();
                    }
                    break;
                case "ring":
                    if (frame.optLong("expires") != expires) {
                        stop();
                        return;
                    }
                    if (!invitationValid()) { stop(); return; }
                    if (!ready) {
                        ready = true;
                        if (answered) claim();
                    }
                    break;
                case "native-accepted":
                    if (!answered || peer != null || servers == null) {
                        stop();
                        return;
                    }
                    resumeToken = frame.optString("resumeToken", null);
                    peer =
                            new NativePeer(
                                    this, servers, this::send, this::mediaState, this::audioReport, this::hangup);
                    peer.followOutput(audio);
                    if (offer != null) peer.offer(offer);
                    for (int i = 0; i < ice.length(); i++) peer.ice(ice.getJSONObject(i));
                    peer.mute(muted || interrupted);
                    break;
                case "offer":
                case "screen-offer":
                    offer = frame.getString("sdp");
                    if (peer != null) peer.offer(offer);
                    break;
                case "ice":
                    JSONObject item = frame.optJSONObject("candidate");
                    if (item != null) {
                        if (peer != null) peer.ice(item);
                        else if (ice.length() < 128) ice.put(item);
                    }
                    break;
                case "hangup":
                case "error":
                    stop();
                    break;
            }
        } catch (Exception invalid) {
            hangup();
        }
    }

    private void claim() {
        send("{\"type\":\"accept-native\"}");
    }

    private void send(String text) {
        // New SDP and candidates are negotiated on resume. Never replay stale ICE.
        if (!finished && !reconnecting && ws != null && !ws.send(text)) lost(ws);
    }

    void answer() {
        if (answered
                || finished
                || !invitationValid()) return;
        try {
            startService(new Intent(this, NativeCallService.class));
            NotificationChannel ongoing =
                    new NotificationChannel(
                            "ongoing-calls",
                            "加利利 · In call",
                            NotificationManager.IMPORTANCE_LOW);
            ongoing.setSound(null, null);
            getSystemService(NotificationManager.class).createNotificationChannel(ongoing);
            startForeground(22, ongoingNotification());
            getSystemService(NotificationManager.class).cancel("lh-call-" + room, 1);
            audio = getSystemService(AudioManager.class);
            mode = audio.getMode();
            originalSpeaker = audio.isSpeakerphoneOn();
            audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            observeAudio();
            answered = true;
            progress(this, expires, 3);
            if (ready) claim();
            main.postDelayed(
                    () -> {
                        if (!everConnected) hangup();
                    },
                    25000);
            update();
        } catch (RuntimeException denied) {
            hangup();
        }
    }

    void mute() {
        flow.reset();
        muted = !muted;
        if (peer != null) peer.mute(muted || interrupted);
        update();
    }

    boolean speaker() {
        if (audio == null) return false;
        if (Build.VERSION.SDK_INT < 31) return audio.isSpeakerphoneOn();
        AudioDeviceInfo route = audio.getCommunicationDevice();
        return route != null && route.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
    }

    void focusChanged(int change) {
        if (finished) return;
        interrupted = change != AudioManager.AUDIOFOCUS_GAIN;
        if (interrupted) flow.reset();
        if (!interrupted && audio != null) bluetooth.verify(audio);
        if (peer != null) peer.mute(muted || interrupted);
        update();
    }

    private void acquireFocus(int attempt) {
        if (finished) return;
        int result = audio.requestAudioFocus(focus);
        focusChanged(result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
                ? AudioManager.AUDIOFOCUS_GAIN : AudioManager.AUDIOFOCUS_LOSS_TRANSIENT);
        if (result == AudioManager.AUDIOFOCUS_REQUEST_FAILED) {
            if (attempt >= 3) { hangup(); return; }
            main.postDelayed(() -> {
                if (!finished && interrupted) acquireFocus(attempt + 1);
            }, retryDelay(attempt));
        }
    }

    private void observeAudio() {
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setAcceptsDelayedFocusGain(true)
            .setOnAudioFocusChangeListener(this::focusChanged, main).build();
        acquireFocus(0);
        preferPrivate();
        devices = new AudioDeviceCallback() {
            private boolean first = true;

            @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
                if (first) { first = false; return; }
                refreshRoute(added);
            }

            @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
                refreshRoute(removed);
            }

            private void refreshRoute(AudioDeviceInfo[] changed) {
                if (finished) return;
                for (AudioDeviceInfo device : changed) {
                    if (!CallAudio.headset(device)) continue;
                    preferPrivate();
                    main.postDelayed(NativeCallService.this::update, 350);
                    break;
                }
            }
        };
        audio.registerAudioDeviceCallback(devices, main);
        bluetooth.observe(audio, this::update, () -> {
            if (!finished && !interrupted && peer != null) peer.rebindInput(audio);
        });
        if (Build.VERSION.SDK_INT >= 31) {
            AudioManager.OnCommunicationDeviceChangedListener listener = output -> {
                if (finished) return;
                flow.reset();
                bluetooth.verify(audio);
                update();
            };
            audio.addOnCommunicationDeviceChangedListener(getMainExecutor(), listener);
            removeRouteListener = () -> audio.removeOnCommunicationDeviceChangedListener(listener);
        }
    }

    private boolean choose(int type) {
        if (Build.VERSION.SDK_INT < 31) {
            audio.setSpeakerphoneOn(type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER);
            return true;
        }
        for (AudioDeviceInfo d : audio.getAvailableCommunicationDevices())
            if (d.getType() == type && audio.setCommunicationDevice(d)) return true;
        return false;
    }

    private void preferPrivate() {
        try {
            // Preserve a car selected in the system route picker while other
            // headset ports are added or removed.
            if (!CallBluetooth.available(audio)) bluetooth.release(audio);
            routeError = !CallAudio.preferHeadset(audio) && !bluetooth.select(audio)
                    && !choose(AudioDeviceInfo.TYPE_BUILTIN_EARPIECE);
            if (routeError && Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
        } catch (RuntimeException unavailable) { routeError = true; }
    }

    boolean headsetActive() {
        if (audio == null) return false;
        if (Build.VERSION.SDK_INT < 31) return !speaker() && (audio.isBluetoothScoOn() || audio.isWiredHeadsetOn());
        AudioDeviceInfo route = audio.getCommunicationDevice();
        return route != null && CallAudio.headset(route);
    }

    boolean hasBluetooth() {
        return audio != null && CallBluetooth.available(audio);
    }

    boolean phoneMic() {
        return audio != null && Boolean.FALSE.equals(CallBluetooth.microphone(audio));
    }

    boolean bluetoothActive() {
        return audio != null && CallBluetooth.selected(audio);
    }

    void route(String target) {
        if (audio == null || finished) return;
        try {
            if ("bluetooth".equals(target)) routeError = !bluetooth.select(audio);
            else {
                bluetooth.release(audio);
                if ("private".equals(target)) preferPrivate();
                else routeError = !choose("speaker".equals(target) ?
                        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER : AudioDeviceInfo.TYPE_BUILTIN_EARPIECE);
            }
        } catch (RuntimeException unavailable) { routeError = true; }
        main.postDelayed(() -> {
            if (finished) return;
            bluetooth.verify(audio);
            update();
        }, 350);
    }

    void decline() {
        if (!finished && !answered && ws != null)
            ws.send("{\"type\":\"hangup\",\"reason\":\"declined\"}");
        if (!answered) stop();
    }

    void hangup() {
        if (!finished && ws != null) ws.send("{\"type\":\"hangup\"}");
        stop();
    }

    private void stop() {
        if (finished) return;
        finished = true;
        keepConnecting();
        main.removeCallbacks(dial);
        main.removeCallbacks(reconnectDeadline);
        main.removeCallbacks(iceDeadline);
        main.removeCallbacks(requestIce);
        main.removeCallbacks(restartIce);
        resumeToken = null;
        request = null;
        if (live == this) live = null;
        if (ws != null) {
            ws.close(1000, "ended");
            ws = null;
        }
        if (peer != null) peer.close();
        if (audio != null) {
            if (devices != null) audio.unregisterAudioDeviceCallback(devices);
            if (removeRouteListener != null) removeRouteListener.run();
            bluetooth.close(audio);
            if (focus != null) audio.abandonAudioFocusRequest(focus);
            if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
            else audio.setSpeakerphoneOn(originalSpeaker);
            audio.setMode(mode);
        }
        if (room != null
                && getSharedPreferences("call-notices", MODE_PRIVATE).getLong(room, 0) == expires) {
            getSharedPreferences("call-notices", MODE_PRIVATE)
                    .edit()
                    .putLong(room, -expires)
                    .apply();
            getSystemService(NotificationManager.class).cancel("lh-call-" + room, 1);
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
        update();
    }

    @Override
    public void onDestroy() {
        stop();
        super.onDestroy();
    }
}
