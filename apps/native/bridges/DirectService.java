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
        stop(c);
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        String secret = hex(bytes);
        try (DataOutputStream out = new DataOutputStream(new FileOutputStream(file(c)))) {
            out.writeUTF(base);
            out.writeUTF(secret);
        }
        String digest = hex(MessageDigest.getInstance("SHA-256").digest(secret.getBytes(StandardCharsets.UTF_8)));
        prefs(c).edit().putString("pending",digest).apply();
        return digest;
    }

    static synchronized void enable(Context c,String pending,boolean messages,boolean calls) {
        if (pending==null || !pending.equals(prefs(c).getString("pending",null)) || !file(c).isFile())
            throw new IllegalStateException();
        prefs(c).edit().remove("pending").putBoolean("calls",calls).putBoolean("messages",messages).putBoolean("enabled",true).apply();
        try { c.startForegroundService(new Intent(c,DirectService.class)); }
        catch (RuntimeException denied) { stop(c); throw denied; }
    }

    static synchronized void stop(Context c) {
        prefs(c).edit().clear().apply();
        file(c).delete();
        status="waiting";
        c.stopService(new Intent(c,DirectService.class));
        c.getSystemService(NotificationManager.class).cancel(MESSAGE);
    }

    private static volatile boolean running;
    static final String OPEN = "app.logoshome.shell.OPEN_CHATS";

    // A task killer may suppress START_STICKY. Only resume a previous opt-in
    // from a visible activity, never a boot receiver or a repeating alarm.
    static void foreground(Context c) {
        if (!running && enabled(c) && Build.VERSION.SDK_INT >= 26) {
            try { c.startForegroundService(new Intent(c, DirectService.class)); }
            catch (RuntimeException ignored) { status = "offline"; }
        }
        c.getSystemService(NotificationManager.class).cancel(MESSAGE);
    }
    static boolean wants(Context c,String key) {
        return prefs(c).getBoolean(key,false);
    }
    static synchronized void callsOff(Context c) {
        prefs(c).edit().putBoolean("calls",false).apply();
    }
    static synchronized void messagesOff(Context c) {
        if (!wants(c,"calls")) { stop(c); return; }
        prefs(c).edit().putBoolean("messages",false).apply();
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
            .setContentText("online".equals(status) ? "已连接" : "offline".equals(status) ? "等待网络" : "正在连接")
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

    private final Handler main=new Handler(Looper.getMainLooper());
    private ConnectivityManager networks;
    private Network current;
    private WebSocket socket;
    private boolean closed;
    private int attempts;
    private final Runnable retry=this::connect;
    private final Runnable stable=()->attempts=0;
    private final Runnable handshakeTimeout=()->lost(socket,false);
    private final ConnectivityManager.NetworkCallback changes=new ConnectivityManager.NetworkCallback(){
        @Override public void onAvailable(Network network) { switchNetwork(network); }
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
        main.removeCallbacks(stable);
        main.removeCallbacks(handshakeTimeout);
        WebSocket old=socket;
        socket=null;
        if(old!=null) old.cancel();
    }
    private void switchNetwork(Network next) {
        if (closed || java.util.Objects.equals(current,next)) return;
        current=next;
        clearSocket();
        attempts=0;
        update(next==null?"offline":"waiting");
        if (next!=null) main.postDelayed(retry,400);
    }

    static long backoff(int attempt,double jitter) {
        return (long)(Math.min(120000L,2000L << Math.min(6,attempt))*(0.8+0.4*jitter));
    }
    private void lost(WebSocket ws,boolean revoked) {
        if (closed || ws==null || ws!=socket) return;
        clearSocket();
        if(revoked) { stop(this); return; }
        update(current==null?"offline":"waiting");
        if(current!=null) main.postDelayed(retry,backoff(attempts++,Math.random()));
    }
    private void connect() {
        if(closed || socket!=null || current==null || !enabled(this)) return;
        try (DataInputStream in=new DataInputStream(new FileInputStream(file(this)))) {
            Request request=new Request.Builder().url(in.readUTF()+"/v1/calls/direct/ws")
                .header("Authorization","Direct "+in.readUTF()).build();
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
                                update("online");
                                main.postDelayed(stable,30000);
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

    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        if (intent!=null && STOP.equals(intent.getAction())) { stop(this); return START_NOT_STICKY; }
        var manager=getSystemService(NotificationManager.class);
        if (!enabled(this) || !manager.areNotificationsEnabled()) { stop(this); return START_NOT_STICKY; }
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"加利利 · 后台连接",NotificationManager.IMPORTANCE_LOW));
        try {
            startForeground(STATUS,notice());
            running=true;
            if(networks==null) {
                networks=getSystemService(ConnectivityManager.class);
                networks.registerDefaultNetworkCallback(changes,main);
                update("offline");
                switchNetwork(networks.getActiveNetwork());
            }
            return START_STICKY;
        } catch(RuntimeException denied) { stop(this); return START_NOT_STICKY; }
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onDestroy() {
        running=false;
        closed=true;
        clearSocket();
        if(networks!=null) try { networks.unregisterNetworkCallback(changes); } catch(RuntimeException ignored) {}
        status="waiting";
        super.onDestroy();
    }
}
