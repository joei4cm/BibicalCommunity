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

    static boolean configured(Context c) {
        return file(c).isFile();
    }

    static synchronized void disable(Context c) {
        file(c).delete();
        main.post(
                () -> {
                    if (live != null) live.hangup();
                });
    }

    static boolean canOpen(Context c, String room, long expires) {
        if (live != null && live.matches(room, expires) && !live.finished) return true;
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
        return START_NOT_STICKY;
    }

    private Runnable render;
    private String room;
    private long expires;
    private WebSocket ws;
    private NativePeer peer;
    private JSONArray servers;
    private String offer;
    private final JSONArray ice = new JSONArray();
    private boolean ready;
    private AudioManager audio;
    private int mode;
    private boolean originalSpeaker;
    boolean answered, connected, muted, finished;

    private boolean matches(String id, long deadline) {
        return id.equals(room) && deadline == expires;
    }

    boolean attach(String id, long deadline, Runnable changed) {
        if (finished || (room != null && !matches(id, deadline))) return false;
        render = changed;
        if (room != null) return true;
        if (!canOpen(this, id, deadline)) return false;
        room = id;
        expires = deadline;
        live = this;
        try (DataInputStream in = new DataInputStream(new FileInputStream(file(this)))) {
            String base = in.readUTF();
            Request request =
                    new Request.Builder()
                            .url(
                                    base
                                            + "/v1/calls/native/ws?conversationId="
                                            + room
                                            + "&expires="
                                            + expires)
                            .header("Authorization", "Call " + in.readUTF())
                            .build();
            ws =
                    client.newWebSocket(
                            request,
                            new WebSocketListener() {
                                @Override
                                public void onMessage(WebSocket socket, String text) {
                                    main.post(() -> handle(text));
                                }

                                @Override
                                public void onClosing(WebSocket socket, int code, String reason) {
                                    main.post(NativeCallService.this::stop);
                                }

                                @Override
                                public void onFailure(
                                        WebSocket socket, Throwable error, Response response) {
                                    main.post(NativeCallService.this::stop);
                                }
                            });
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

    void detach() {
        render = null;
    }

    private void update() {
        if (render != null) render.run();
    }

    private void handle(String text) {
        if (finished) return;
        try {
            JSONObject frame = new JSONObject(text);
            switch (frame.getString("type")) {
                case "joined":
                    servers = frame.getJSONArray("iceServers");
                    break;
                case "ring":
                    if (frame.optLong("expires") != expires) {
                        stop();
                        return;
                    }
                    if (!ready && answered) claim();
                    ready = true;
                    break;
                case "native-accepted":
                    if (!answered || peer != null || servers == null) {
                        stop();
                        return;
                    }
                    peer =
                            new NativePeer(
                                    this,
                                    servers,
                                    this::send,
                                    () -> {
                                        connected = true;
                                        update();
                                    },
                                    this::hangup);
                    if (offer != null) peer.offer(offer);
                    for (int i = 0; i < ice.length(); i++) peer.ice(ice.getJSONObject(i));
                    peer.mute(muted);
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
        if (!finished && !ws.send(text)) stop();
    }

    void answer() {
        if (answered
                || finished
                || !canOpen(this, room, expires)
                || expires <= System.currentTimeMillis()) return;
        try {
            startService(new Intent(this, NativeCallService.class));
            NotificationChannel ongoing = new NotificationChannel("ongoing-calls", "LogosHome · In call",
                    NotificationManager.IMPORTANCE_LOW);
            ongoing.setSound(null, null);
            getSystemService(NotificationManager.class).createNotificationChannel(ongoing);
            Notification note =
                    new Notification.Builder(this, ongoing.getId())
                            .setCategory(Notification.CATEGORY_CALL)
                            .setSmallIcon(android.R.drawable.sym_call_incoming)
                            .setContentTitle("LogosHome")
                            .setContentText("语音通话中 · 点击返回")
                            .setContentIntent(
                                    IncomingCallActivity.open(this, room, expires, false, "active"))
                            .setOngoing(true)
                            .setOnlyAlertOnce(true)
                            .setVisibility(Notification.VISIBILITY_PRIVATE)
                            .build();
            startForeground(22, note);
            getSystemService(NotificationManager.class).cancel("lh-call-" + room, 1);
            audio = getSystemService(AudioManager.class);
            mode = audio.getMode();
            originalSpeaker = audio.isSpeakerphoneOn();
            audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            answered = true;
            if (ready) claim();
            main.postDelayed(
                    () -> {
                        if (!connected) hangup();
                    },
                    25000);
            update();
        } catch (RuntimeException denied) {
            hangup();
        }
    }

    void mute() {
        muted = !muted;
        if (peer != null) peer.mute(muted);
        update();
    }

    boolean speaker() {
        if (audio == null) return false;
        if (Build.VERSION.SDK_INT < 31) return audio.isSpeakerphoneOn();
        AudioDeviceInfo route = audio.getCommunicationDevice();
        return route != null && route.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
    }

    void route() {
        if (audio == null) return;
        if (Build.VERSION.SDK_INT < 31) audio.setSpeakerphoneOn(!speaker());
        else if (speaker()) audio.clearCommunicationDevice();
        else
            for (AudioDeviceInfo device : audio.getAvailableCommunicationDevices())
                if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                    audio.setCommunicationDevice(device);
                    break;
                }
        main.postDelayed(this::update, 300);
    }

    void hangup() {
        if (!finished && ws != null) ws.send("{\"type\":\"hangup\"}");
        stop();
    }

    private void stop() {
        if (finished) return;
        finished = true;
        if (live == this) live = null;
        if (ws != null) ws.close(1000, "ended");
        if (peer != null) peer.close();
        if (audio != null) {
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
