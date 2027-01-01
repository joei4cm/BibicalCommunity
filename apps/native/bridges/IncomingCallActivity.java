package app.logoshome.shell;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.view.*;
import android.widget.*;

/** Private, isolated lock-screen task. Never exposes the chat WebView or dismisses keyguard. */
public final class IncomingCallActivity extends Activity implements ServiceConnection {
    private NativeCallService service;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean bound;
    private String room;
    private long expires;
    private boolean video;
    private String action;
    private LinearLayout controls;
    private TextView status;
    private boolean visible;
    private PowerManager.WakeLock proximity;

    private void updateProximity() {
        boolean handset = visible && service != null && service.connected && !service.finished
                && !service.interrupted && !service.speaker() && !service.headsetActive();
        if (!handset) {
            if (proximity != null && proximity.isHeld()) proximity.release();
            return;
        }
        PowerManager power = getSystemService(PowerManager.class);
        if (!power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return;
        if (proximity == null) {
            proximity = power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "Galilee:Handset");
            proximity.setReferenceCounted(false);
        }
        if (!proximity.isHeld()) proximity.acquire(30 * 60 * 1000L);
    }

    @Override protected void onResume() {
        super.onResume();
        visible = true;
        updateProximity();
        execute();
    }

    @Override protected void onPause() {
        visible = false;
        updateProximity();
        super.onPause();
    }

    static PendingIntent open(
            Context context, String room, long expires, boolean video, String action) {
        Intent intent =
                new Intent(context, IncomingCallActivity.class)
                        .setAction("call." + room + "." + expires + "." + action)
                        .putExtra("action", action)
                        .putExtra("room", room)
                        .putExtra("expires", expires)
                        .putExtra("video", video)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else
            getWindow()
                    .addFlags(
                            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        Intent intent = getIntent();
        room = intent.getStringExtra("room");
        expires = intent.getLongExtra("expires", 0);
        video = intent.getBooleanExtra("video", false);
        action = state == null ? intent.getStringExtra("action") :
                state.getString("pendingAction", "show");
        if (room == null || !NativeCallService.canOpen(this, room, expires)) {
            finish();
            return;
        }
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(dp(16), dp(60), dp(16), dp(52));
        root.setBackground(
                new GradientDrawable(
                        GradientDrawable.Orientation.TOP_BOTTOM,
                        new int[] {0xff206b66, 0xff102a35, 0xff081823}));
        TextView emblem = label("✦", 54);
        root.addView(emblem);
        root.addView(label("加利利", 32));
        setVolumeControlStream(android.media.AudioManager.STREAM_VOICE_CALL);
        status = label(video ? "视频来电 · 以语音接听" : "语音来电", 17);
        root.addView(status);
        root.addView(new Space(this), new LinearLayout.LayoutParams(1, 0, 1));
        controls = new LinearLayout(this);
        controls.setGravity(Gravity.CENTER);
        root.addView(controls);
        setContentView(root);
        render();
        bound = bindService(new Intent(this, NativeCallService.class), this, BIND_AUTO_CREATE);
        if (!bound) finish();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("pendingAction", action);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (room.equals(intent.getStringExtra("room"))
                && expires == intent.getLongExtra("expires", 0)) {
            setIntent(intent);
            // A late full-screen "show" must not erase the user's tap while binding.
            String requested = intent.getStringExtra("action");
            if ("answer".equals(requested) || "decline".equals(requested)) action = requested;
            execute();
        } else if (service == null || !service.answered) {
            finish();
            startActivity(intent);
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView label(String title, int size) {
        TextView view = new TextView(this);
        view.setText(title);
        view.setTextSize(size);
        view.setGravity(Gravity.CENTER);
        view.setTextColor(Color.WHITE);
        view.setPadding(0, dp(10), 0, dp(10));
        return view;
    }

    private void button(String text, int color, Runnable task) {
        TextView view = label(text, 16);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(36));
        view.setBackground(shape);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(86), dp(68));
        params.setMargins(dp(5), 0, dp(5), 0);
        view.setFocusable(true);
        view.setOnClickListener(v -> task.run());
        controls.addView(view, params);
    }

    private final Runnable clock = this::showStatus;
    private void showStatus() {
        main.removeCallbacks(clock);
        if (service == null || service.finished || !service.answered) return;
        updateProximity();
        String phase = service.phase();
        String route = service.routeError ? "切换失败，请重试" :
            service.bluetoothActive() ? (service.phoneMic() ? "蓝牙播放 · 请检查麦克风" : "蓝牙 / 车载") : service.speaker() ? "扬声器" : service.headsetActive() ? "耳机" : "听筒";
        if (service.connectedSince > 0) {
            long sec = (android.os.SystemClock.elapsedRealtime() - service.connectedSince) / 1000;
            phase += String.format(java.util.Locale.ROOT, "  %d:%02d", sec / 60, sec % 60);
        }
        status.setText(phase + " · " + route);
        main.postDelayed(clock, 1000);
    }

    private void chooseOutput() {
        NativeCallService call = service;
        if (call == null || call.finished) return;
        if (!call.hasBluetooth()) {
            call.route(call.speaker() ? "private" : "speaker");
            return;
        }
        String[] routes = {"earpiece", "speaker", "bluetooth"};
        int current = call.bluetoothActive() ? 2 : call.speaker() ? 1 : call.headsetActive() ? -1 : 0;
        new android.app.AlertDialog.Builder(this).setTitle("音频输出")
                .setSingleChoiceItems(new String[]{"听筒", "扬声器", "蓝牙 / 车载"}, current,
                        (dialog, choice) -> {
                            dialog.dismiss();
                            if (service == call) call.route(routes[choice]);
                        }).show();
    }

    private void render() {
        if (service != null && service.finished) {
            finishAndRemoveTask();
            return;
        }
        controls.removeAllViews();
        if (service != null && service.answered) {
            showStatus();
            button(service.muted ? "取消静音" : "静音", 0xff36535c, service::mute);
            button("挂断", 0xffc93950, service::hangup);
            button(service.hasBluetooth() ? "音频输出" : service.speaker() ? "听筒/耳机" : "扬声器",
                    0xff36535c, this::chooseOutput);
        } else {
            button(
                    "拒绝",
                    0xffc93950,
                    () -> {
                        action = "decline";
                        execute();
                    });
            button(
                    "接听",
                    0xff07855d,
                    () -> {
                        action = "answer";
                        execute();
                    });
        }
    }

    private void execute() {
        if (service == null || !visible || isFinishing() || !hasWindowFocus()) return;
        if (!service.answered && !NativeCallService.canOpen(this, room, expires)) {
            finish();
            return;
        }
        String next = action;
        action = "show";
        if ("decline".equals(next)) service.decline();
        else if ("answer".equals(next) && !service.answered) {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, 7);
            else service.answer();
        }
    }

    @Override
    public void onWindowFocusChanged(boolean active) {
        super.onWindowFocusChanged(active);
        if (active) execute();
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] names, int[] results) {
        super.onRequestPermissionsResult(request, names, results);
        if (request != 7) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            action = "answer";
            execute();
        } else status.setText("请允许使用麦克风后接听");
    }

    @Override
    public void onServiceConnected(ComponentName name, IBinder binder) {
        NativeCallService boundService = ((NativeCallService.Local) binder).service();
        if (!boundService.attach(room, expires, this::render)) {
            finish();
            return;
        }
        service = boundService;
        render();
        main.post(this::execute);
    }

    @Override
    public void onServiceDisconnected(ComponentName name) {
        finish();
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (bound) unbindService(this);
        if (service != null) service.detach();
        super.onDestroy();
    }
}
