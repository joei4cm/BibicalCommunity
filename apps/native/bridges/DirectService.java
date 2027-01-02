package app.logoshome.shell;

import android.app.*;
import android.content.*;
import android.net.*;
import android.os.*;
import java.io.*;
import java.security.*;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.concurrent.TimeUnit;
import okhttp3.*;
import org.json.JSONObject;

/** User-started, visible listener. No WebView, login bearer, wake lock or polling. */
public final class DirectService extends Service {
    private static final int STATUS = 71, MESSAGE = 72;
    private static final String CHANNEL = "direct-listener", CHAT = "direct-messages";
    private static final String STOP = "direct.stop";
    private static volatile String status = "waiting";
    private static final OkHttpClient http = new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false)
        .pingInterval(55, TimeUnit.SECONDS).connectTimeout(12, TimeUnit.SECONDS).build();

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("direct-state", MODE_PRIVATE);
    }
    private static File file(Context c) {
        return new File(c.getNoBackupFilesDir(),"direct-listener");
    }
    private static String hex(byte[] data) {
        StringBuilder b = new StringBuilder();
        for (byte n : data) b.append(String.format("%02x",n & 255));
        return b.toString();
    }
    static String state(Context c) {
        return enabled(c) ? status : "off";
    }
    static boolean enabled(Context c) {
        return prefs(c).getBoolean("enabled",false) && file(c).isFile();
    }

    // A fresh receive-only capability is independent of the key for answering a call.
    static synchronized String prepare(Context c,String base) throws Exception {
        Uri uri = Uri.parse(base);
        if (!"https".equals(uri.getScheme()) || uri.getHost()==null || uri.getUserInfo()!=null
            || uri.getQuery()!=null || uri.getFragment()!=null) throw new IOException();
        // Updating an opt-in must not kill the listener if a permission
        // prompt is dismissed or the registration request fails offline.
        String secret;
        if (enabled(c)) {
            try (DataInputStream in = new DataInputStream(new FileInputStream(file(c)))) {
                if (!base.equals(in.readUTF())) throw new IOException("Stop before switching servers");
                secret = in.readUTF();
            }
        } else {
            byte[] bytes = new byte[32];
            new SecureRandom().nextBytes(bytes);
            secret = hex(bytes);
            try (DataOutputStream out = new DataOutputStream(new FileOutputStream(file(c)))) {
                out.writeUTF(base);
                out.writeUTF(secret);
            }
        }
        String digest = hex(MessageDigest.getInstance("SHA-256").digest(secret.getBytes(StandardCharsets.UTF_8)));
        prefs(c).edit().putString("pending",digest).apply();
        return digest;
    }

    static synchronized void enable(Context c,String pending,boolean messages,boolean calls) {
        if (pending==null || !pending.equals(prefs(c).getString("pending",null)) || !file(c).isFile())
            throw new IllegalStateException();
        prefs(c).edit().remove("pending").putBoolean("calls",calls).putBoolean("messages",messages).putBoolean("enabled",true).putString("active",pending).apply();
        DirectService live = instance;
        if (live != null && live.runningDigest.equals(pending)) return;
        try { c.startForegroundService(new Intent(c,DirectService.class)); }
        catch (RuntimeException denied) { stop(c); throw denied; }
    }

    static synchronized void stop(Context c) {
        if (wants(c, "calls")) CallAlerts.forget();
        prefs(c).edit().clear().apply();
        file(c).delete();
        status="waiting";
        c.stopService(new Intent(c,DirectService.class));
        c.getSystemService(NotificationManager.class).cancel(MESSAGE);
    }

    private static volatile DirectService instance;
    private String runningDigest = "";
    static final String OPEN = "app.logoshome.shell.OPEN_CHATS";

    static boolean restoreEnabled(Context c) {
        return prefs(c).getBoolean("restore", true);
    }

    static synchronized void setRestore(Context c, boolean value) {
        if (enabled(c)) prefs(c).edit().putBoolean("restore", value).apply();
    }

    // A visible launch is also a recovery opportunity if the OS denied background start.
    static void foreground(Context c) {
        DirectService live = instance;
        if (live != null && enabled(c)) live.main.post(() -> live.check(false, null));
        if (live == null && enabled(c) && Build.VERSION.SDK_INT >= 26) {
            try { c.startForegroundService(new Intent(c, DirectService.class)); }
            catch (RuntimeException ignored) { status = "offline"; }
        }
        c.getSystemService(NotificationManager.class).cancel(MESSAGE);
    }
    static boolean wants(Context c,String key) {
        return prefs(c).getBoolean(key,false);
    }
    static synchronized void callsOff(Context c) {
        prefs(c).edit().remove("pending").putBoolean("calls",false).apply();
    }
    static synchronized void messagesOff(Context c) {
        if (!wants(c,"calls")) { stop(c); return; }
        prefs(c).edit().remove("pending").putBoolean("messages",false).apply();
        c.getSystemService(NotificationManager.class).cancel(MESSAGE);
    }

    private static PendingIntent app(Context c, boolean messages) {
        Intent intent=new Intent(c,MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (messages) intent.setAction(OPEN);
        return PendingIntent.getActivity(c,0,intent,PendingIntent.FLAG_IMMUTABLE);
    }
    private Notification notice() {
        PendingIntent stop = PendingIntent.getService(this,0,new Intent(this,DirectService.class)
            .setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
        var builder = new Notification.Builder(this,CHANNEL);
        if (Build.VERSION.SDK_INT >= 31)
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return builder
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle("加利利 · 后台直连")
            .setContentText("online".equals(status) ? "已连接" : "sleeping".equals(status)
                ? "系统休眠中 · 网络恢复后补收" : "offline".equals(status) ? "等待网络" : "正在连接")
            .setContentIntent(app(this,false)).setOnlyAlertOnce(true).setOngoing(true)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel,"停止",stop).build();
    }

    // Never display the message body, sender, account or conversation on the lock screen.
    static synchronized void deliver(Context c, JSONObject event) {
        if (!enabled(c)) return;
        String kind=event.optString("kind");
        if ("message".equals(kind)) {
            SharedPreferences store=prefs(c);
            long at=event.optLong("at");
            if (!store.getBoolean("messages",false) || at<=store.getLong("last",0)) return;
            store.edit().putLong("last",at).apply();
            if (CallAlerts.resumed && c.getSystemService(PowerManager.class).isInteractive()
                && !c.getSystemService(KeyguardManager.class).isKeyguardLocked()) return;
            var manager=c.getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHAT,"加利利 · 新消息",NotificationManager.IMPORTANCE_DEFAULT));
            manager.notify(MESSAGE,new Notification.Builder(c,CHAT)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setCategory(Notification.CATEGORY_MESSAGE)
                .setSmallIcon(android.R.drawable.stat_notify_chat).setContentTitle("加利利")
                .setContentText("有新消息，点按查看").setContentIntent(app(c,true)).setAutoCancel(true).build());
        } else if ("incoming-call".equals(kind) || "call-ended".equals(kind)) {
            if (!wants(c,"calls")) return;
            HashMap<String,String> data=new HashMap<>();
            for (String field : new String[]{"kind","conversationId","expires","systemCall","video"})
                data.put(field,event.optString(field));
            if (CallAlerts.receive(c,data,"direct-"+data.get("expires"))) CallAudio.directRing(data);
        }
    }

    // The notification Stop action may run without the WebView or a login
    // token. Erase locally first and retire only this exact server credential.
    private static synchronized void stopFromNotification(Context context) {
        Request revoke = null;
        try { revoke = request(context).delete().build(); }
        catch (IOException | RuntimeException ignored) { }
        stop(context);
        if (revoke == null) return;
        http.newCall(revoke).enqueue(new Callback() {
            @Override public void onFailure(Call call, IOException e) { /* offline */ }
            @Override public void onResponse(Call call, Response response) { response.close(); }
        });
    }

    private static Request.Builder request(Context context) throws IOException {
        try (DataInputStream in = new DataInputStream(new FileInputStream(file(context)))) {
            return new Request.Builder().url(in.readUTF() + "/v1/calls/direct/ws")
                    .header("Authorization", "Direct " + in.readUTF());
        }
    }

    static void checkNow(DirectHealth.Result callback) {
        DirectService live = instance;
        if (live == null) callback.complete("offline", 0);
        else live.main.post(() -> live.check(false, callback));
    }

    private final DirectHealth health = new DirectHealth();
    private boolean validated;
    private boolean blocked;
    private boolean sleeping;
    private boolean listening;
    private final BroadcastReceiver powerEvents = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent event) {
            if (closed || !enabled(c)) return;
            if (Intent.ACTION_SCREEN_OFF.equals(event.getAction())) CallAlerts.background(c);
            refreshPower();
            if (Intent.ACTION_SCREEN_ON.equals(event.getAction())) check(false, null);
        }
    };

    static boolean idleRestricted(Context context) {
        PowerManager power = context.getSystemService(PowerManager.class);
        return power.isDeviceIdleMode() && !power.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    private void refreshPower() {
        boolean next = idleRestricted(this);
        if (next == sleeping) return;
        sleeping = next;
        reconcile();
    }

    private void listenForPower() {
        IntentFilter filter = new IntentFilter(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(powerEvents, filter, RECEIVER_NOT_EXPORTED);
        else registerReceiver(powerEvents, filter);
        listening = true;
        refreshPower();
    }

    // No timed wakeup. Once network use is suspended there must be no socket
    // ping, handshake timeout, or retry timer left to fire in a maintenance window.
    private void reconcile() {
        clearSocket();
        if (sleeping || blocked || current == null) {
            update(sleeping ? "sleeping" : "offline");
            return;
        }
        attempts = 0;
        update("waiting");
        main.postDelayed(retry, 400);
    }
    private long lastRetry = -1;
    private final Handler main=new Handler(Looper.getMainLooper());
    private ConnectivityManager networks;
    private Network current;
    private WebSocket socket;
    private boolean closed;
    private int attempts;
    private final Runnable retry=this::connect;
    private final Runnable stable=()->attempts=0;
    private final Runnable handshakeTimeout=()->lost(socket,false);
    private final Runnable probeTimeout = () -> lost(socket, false);

    private void check(boolean recovered, DirectHealth.Result callback) {
        if (closed || !enabled(this) || current == null || blocked || sleeping) {
            if (callback != null) callback.complete("offline", 0);
            return;
        }
        long now = SystemClock.elapsedRealtime();
        if (socket == null) {
            if ((recovered || callback != null) && (lastRetry < 0 || now - lastRetry >= 3000)) {
                lastRetry = now;
                main.removeCallbacks(retry);
                connect();
            }
            if (callback != null) callback.complete("waiting", 0);
        } else if (!"online".equals(status)) {
            if (callback != null) callback.complete("waiting", 0);
        } else if (health.begin(now, recovered, callback)) {
            if (socket.send("probe")) main.postDelayed(probeTimeout, DirectHealth.TIMEOUT_MS);
            else lost(socket, false);
        }
    }

    private final ConnectivityManager.NetworkCallback changes=new ConnectivityManager.NetworkCallback(){
        @Override public void onAvailable(Network network) { switchNetwork(network); }
        @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities info) {
            if (!network.equals(current) || closed) return;
            // Validation is only a recovery hint. Some domestic ROMs cannot
            // reach the Android connectivity checker even with usable internet.
            boolean valid = info.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
            boolean recovered = !validated && valid;
            validated = valid;
            if (recovered) check(true, null);
        }
        @Override public void onBlockedStatusChanged(Network network, boolean restricted) {
            if (!network.equals(current) || closed || blocked == restricted) return;
            blocked = restricted;
            reconcile();
        }
        @Override public void onLost(Network network) {
            if(network.equals(current)) switchNetwork(null);
        }
    };
    private void update(String value) {
        if (status.equals(value)) return;
        status=value;
        getSystemService(NotificationManager.class).notify(STATUS,notice());
    }
    private void clearSocket() {
        main.removeCallbacks(retry);
        main.removeCallbacks(probeTimeout);
        health.reset();
        main.removeCallbacks(stable);
        main.removeCallbacks(handshakeTimeout);
        WebSocket old=socket;
        socket=null;
        if(old!=null) old.cancel();
    }
    private void switchNetwork(Network next) {
        if (closed || java.util.Objects.equals(current,next)) return;
        current=next;
        validated = blocked = false;
        reconcile();
    }

    static long backoff(int attempt,double jitter) {
        return (long)(Math.min(120000L,2000L << Math.min(6,attempt))*(0.8+0.4*jitter));
    }
    static long retryDelay(int attempts, double jitter, boolean powerSave) {
        long base = backoff(attempts, jitter);
        return powerSave && attempts >= 4 ? Math.min(300000L, base * 2) : base;
    }
    private void lost(WebSocket ws,boolean revoked) {
        if (closed || ws==null || ws!=socket) return;
        clearSocket();
        if(revoked) { stop(this); return; }
        update(current==null?"offline":"waiting");
        if (current != null && !blocked && !sleeping)
            main.postDelayed(retry, retryDelay(attempts++, Math.random(),
                    getSystemService(PowerManager.class).isPowerSaveMode()));
    }
    private void connect() {
        if(closed || blocked || sleeping || socket!=null || current==null || !enabled(this)) return;
        try {
            Request request = request(this).build();
            socket=http.newWebSocket(request,new WebSocketListener(){
                @Override public void onMessage(WebSocket ws,String body) {
                    main.post(()->{
                        if (closed || ws!=socket || !enabled(DirectService.this)) return;
                        try {
                            JSONObject frame=new JSONObject(body);
                            String kind=frame.optString("kind");
                            if ("revoked".equals(kind)) lost(ws,true);
                            else if ("ready".equals(kind)) {
                                main.removeCallbacks(handshakeTimeout);
                                health.ready(frame.optBoolean("probe"), SystemClock.elapsedRealtime());
                                update("online");
                                main.postDelayed(stable,30000);
                            } else if ("alive".equals(kind) || "busy".equals(kind)) {
                                main.removeCallbacks(probeTimeout);
                                health.reply(SystemClock.elapsedRealtime(), "busy".equals(kind));
                            } else deliver(DirectService.this,frame);
                        } catch(Exception ignored) { /* malformed notice or permission revoked */ }
                    });
                }
                @Override public void onClosing(WebSocket ws,int code,String reason) {
                    main.post(()->lost(ws,code==4003));
                }
                @Override public void onFailure(WebSocket ws,Throwable failure,Response response) {
                    main.post(()->lost(ws,response!=null && (response.code()==401 || response.code()==403)));
                }
            });
            main.postDelayed(handshakeTimeout,22000);
        } catch(Exception invalid) { stop(this); }
    }

    // Privacy-safe Android diagnostics for adb dumpsys activity service.
    @Override protected void dump(FileDescriptor fd, PrintWriter out, String[] args) {
        out.println("direct=" + state(this) + " socket=" + (socket != null)
                + " sleeping=" + sleeping + " blocked=" + blocked
                + " attempts=" + attempts);
    }

    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        if (intent!=null && STOP.equals(intent.getAction())) { stopFromNotification(this); return START_NOT_STICKY; }
        boolean restoring = intent != null && (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction()));
        if (restoring && !restoreEnabled(this) && instance == null) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        var manager=getSystemService(NotificationManager.class);
        if (!enabled(this) || !manager.areNotificationsEnabled()) { stop(this); return START_NOT_STICKY; }
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"加利利 · 后台连接",NotificationManager.IMPORTANCE_LOW));
        try {
            startForeground(STATUS,notice());
            String digest = prefs(this).getString("active", "");
            if (networks != null && !digest.equals(runningDigest)) {
                clearSocket();
                current = null;
                switchNetwork(networks.getActiveNetwork());
            }
            runningDigest = digest;
            instance = this;
            if(networks==null) {
                networks=getSystemService(ConnectivityManager.class);
                update("offline");
                listenForPower();
                networks.registerDefaultNetworkCallback(changes,main);
                switchNetwork(networks.getActiveNetwork());
            }
            return START_STICKY;
        } catch(RuntimeException denied) {
            // A vendor may deny startup after a system event. Preserve the
            // credential so an explicit foreground launch can recover.
            stopSelf(startId);
            return START_NOT_STICKY;
        }
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onDestroy() {
        if (instance == this) instance = null;
        closed=true;
        if (listening) unregisterReceiver(powerEvents);
        clearSocket();
        if(networks!=null) try { networks.unregisterNetworkCallback(changes); } catch(RuntimeException ignored) {}
        status="waiting";
        super.onDestroy();
    }
}
