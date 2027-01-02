package app.logoshome.shell;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "CallAudio", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
})
public class CallAudio extends Plugin {
    @PluginMethod public void enqueueUpload(PluginCall call) {
        try {
            OutboxJob.enqueue(getContext(), call.getData());
            call.resolve();
        } catch (Exception e) { call.reject("Scheduling unavailable"); }
    }

    @PluginMethod public void cancelUpload(PluginCall call) {
        try {
            OutboxJob.cancel(getContext(), call.getString("id"));
            call.resolve();
        } catch (Exception e) { call.reject("Cancellation unavailable"); }
    }

    @PluginMethod public void pictureInPicture(PluginCall call) {
        var activity = getActivity();
        if (activity == null || Build.VERSION.SDK_INT < 26 ||
                !activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            call.reject("PiP unavailable");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                if (Boolean.TRUE.equals(call.getBoolean("close"))) {
                    if (activity.isInPictureInPictureMode()) activity.moveTaskToBack(true);
                } else {
                    if (!activity.hasWindowFocus() || previousMode == null)
                        throw new IllegalStateException();
                    var ratio = Boolean.TRUE.equals(call.getBoolean("portrait"))
                        ? new android.util.Rational(3, 4) : new android.util.Rational(4, 3);
                    var params = new android.app.PictureInPictureParams.Builder()
                        .setAspectRatio(ratio).build();
                    if (!activity.enterPictureInPictureMode(params)) throw new IllegalStateException();
                }
                call.resolve();
            } catch (RuntimeException denied) {
                call.reject("PiP unavailable");
            }
        });
    }

    private VoiceRecognition recognition;

    @PluginMethod public void transcribe(PluginCall call) {
        new Handler(Looper.getMainLooper()).post(() -> {
            if (recognition != null) recognition.finish(false);
            recognition = new VoiceRecognition();
            recognition.start(getContext(), call);
        });
    }

    @PluginMethod public void cancelTranscription(PluginCall call) {
        new Handler(Looper.getMainLooper()).post(() -> {
            if (recognition != null) recognition.finish(false);
            recognition = null;
            call.resolve();
        });
    }

    private final CallBluetooth bluetooth = new CallBluetooth();
    private volatile Integer previousMode;
    private boolean previousSpeaker;
    private Runnable stopListening;
    private AudioDeviceCallback deviceListener;

    private AudioManager manager() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    private boolean hasMicrophone() {
        return getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO)
            == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod public void prepareCalls(PluginCall call) {
        if (call.getBoolean("prompt", false)) NativeCallService.optIn(getContext());
        if (Build.VERSION.SDK_INT >= 26 && call.getBoolean("prompt", false))
            CallAlerts.ensureChannel(getContext().getSystemService(android.app.NotificationManager.class));
        // A locked device may require unlocking to grant a first-time permission.
        // Request it during explicit setup only, never on token refresh or resume.
        if (Build.VERSION.SDK_INT >= 26 && call.getBoolean("prompt", false) && !hasMicrophone()) {
            requestPermissionForAlias("microphone", call, "finishCallSetup");
            return;
        }
        finishCallSetup(call);
    }

    @PermissionCallback
    private void finishCallSetup(PluginCall call) {
        JSObject result = new JSObject();
        try {
            if (Build.VERSION.SDK_INT >= 26 && hasMicrophone()) {
                String hash = NativeCallService.configure(getContext(), call.getString("base", ""));
                if (hash != null) result.put("callKeyHash", hash);
            }
            call.resolve(result);
        } catch (Exception e) { call.reject("Cannot set up system calls", e); }
    }

    @PluginMethod public void dismissRing(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 26) CallAlerts.answeredInApp(getContext(),
                call.getString("room", ""), call.getString("expires", ""));
        call.resolve();
    }

    @PluginMethod public void setDirectRestore(PluginCall call) {
        DirectService.setRestore(getContext(), call.getBoolean("enabled", false));
        call.resolve();
    }

    @PluginMethod public void callSettings(PluginCall call) {
        try {
            if ("battery".equals(call.getString("target"))) {
                try {
                    getActivity().startActivity(new android.content.Intent(
                        android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                    call.resolve();
                    return;
                } catch (RuntimeException unavailable) { /* fallback to app details */ }
            }
            if (Build.VERSION.SDK_INT >= 26 && "channel".equals(call.getString("target"))) {
                android.content.Intent settings = new android.content.Intent(
                        android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                        .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, CallAlerts.CHANNEL);
                try {
                    getActivity().startActivity(settings);
                    call.resolve();
                    return;
                } catch (android.content.ActivityNotFoundException missing) { /* fall back below */ }
            }
            String action = Build.VERSION.SDK_INT >= 34 && "fullScreen".equals(call.getString("target"))
                ? android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT
                : android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS;
            getActivity().startActivity(new android.content.Intent(action,
                android.net.Uri.parse("package:" + getContext().getPackageName())));
            call.resolve();
        } catch (RuntimeException error) { call.reject("Settings unavailable", error); }
    }

    // Only replace a token after the server has confirmed this exact value
    // was unregistered by FCM. Capacitor unregister() resolves before deletion.
    @PluginMethod public void renewCallToken(PluginCall call) {
        CallMessagingService.renew(getContext(),call);
    }

    @Override protected void handleOnNewIntent(android.content.Intent intent) {
        if (DirectService.OPEN.equals(intent.getAction())) {
            intent.setAction(null);
            notifyListeners("openChats", new JSObject(), true);
        }
    }

    @PluginMethod public void prepareDirect(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getContext().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("notifications", call, "finishDirect");
            return;
        }
        finishDirect(call);
    }

    @PermissionCallback private void finishDirect(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26 || !getContext().getSystemService(
                android.app.NotificationManager.class).areNotificationsEnabled()) {
            call.reject("Notifications disabled");
            return;
        }
        try {
            JSObject result = new JSObject();
            result.put("destination", DirectService.prepare(getContext(),call.getString("base","")));
            call.resolve(result);
        } catch (Exception error) { call.reject("Cannot prepare listener"); }
    }

    @PluginMethod public void startDirect(PluginCall call) {
        try {
            DirectService.enable(getContext(),call.getString("destination"),call.getBoolean("messages",false),call.getBoolean("calls",false));
            call.resolve();
        } catch (RuntimeException error) { call.reject("Cannot start listener"); }
    }

    @PluginMethod public void checkDirect(PluginCall call) {
        DirectService.checkNow((state, millis) -> {
            JSObject result = new JSObject();
            result.put("state", state);
            result.put("millis", millis);
            call.resolve(result);
        });
    }

    @PluginMethod public void stopDirect(PluginCall call) {
        DirectService.stop(getContext());
        call.resolve();
    }

    @PluginMethod public void directMessagesOff(PluginCall call) {
        DirectService.messagesOff(getContext());
        call.resolve();
    }

    @PluginMethod public void disableCalls(PluginCall call) {
        if (call.getBoolean("keepMessages",false) && DirectService.wants(getContext(),"messages"))
            DirectService.callsOff(getContext());
        else DirectService.stop(getContext());
        NativeCallService.disable(getContext());
        call.resolve();
    }

    @PluginMethod public void available(PluginCall call) {
        JSObject result = new JSObject();
        if (Build.VERSION.SDK_INT >= 34)
            result.put("fullScreen", getContext().getSystemService(android.app.NotificationManager.class).canUseFullScreenIntent());
        result.put("microphone", hasMicrophone());
        result.put("callsDisabled", NativeCallService.disabled(getContext()));
        result.put("nativeCalls", Build.VERSION.SDK_INT >= 26);
        if (Build.VERSION.SDK_INT >= 26) {
            result.put("directMessages", DirectService.wants(getContext(),"messages"));
            result.put("directCalls", DirectService.wants(getContext(),"calls") && NativeCallService.configured(getContext()));
            result.put("directState", DirectService.state(getContext()));
            result.put("directRestore", DirectService.restoreEnabled(getContext()));
            android.os.PowerManager power = getContext().getSystemService(android.os.PowerManager.class);
            result.put("powerSave", power.isPowerSaveMode());
            result.put("batteryExempt", power.isIgnoringBatteryOptimizations(getContext().getPackageName()));
            result.put("manufacturer", Build.MANUFACTURER);
            result.put("restricted", Build.VERSION.SDK_INT >= 28 &&
                    getContext().getSystemService(android.app.ActivityManager.class).isBackgroundRestricted());
            result.put("notifications", getContext().getSystemService(android.app.NotificationManager.class).areNotificationsEnabled());
            android.app.NotificationChannel channel = getContext().getSystemService(
                android.app.NotificationManager.class).getNotificationChannel(CallAlerts.CHANNEL);
            if (channel != null) {
                result.put("quietChannel", channel.getImportance() < android.app.NotificationManager.IMPORTANCE_HIGH
                        || channel.getSound() == null);
                result.put("lockScreenDisabled", channel.getLockscreenVisibility() == android.app.Notification.VISIBILITY_SECRET);
            }
            result.put("blocked", (channel != null && channel.getImportance() == 0)
                || (Build.VERSION.SDK_INT < 33 && !getContext().getSystemService(
                    android.app.NotificationManager.class).areNotificationsEnabled()));
        }
        android.content.SharedPreferences progress = getContext().getSharedPreferences(
            "call-progress", android.content.Context.MODE_PRIVATE);
        result.put("callExpires", progress.getLong("expires", 0));
        result.put("callStage", progress.getInt("stage", 0));
        int project = getContext().getResources().getIdentifier(
            "project_id", "string", getContext().getPackageName());
        if (project != 0) result.put("firebaseProject", getContext().getString(project));
        result.put("push", getContext().getResources().getIdentifier(
            "google_app_id", "string", getContext().getPackageName()) != 0);
        call.resolve(result);
    }

    private String output(AudioManager audio) {
        if (CallBluetooth.selected(audio)) return "bluetooth";
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo device = audio.getCommunicationDevice();
            if (device == null) return "external";
            if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) return "speaker";
            if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) return "earpiece";
            return "external";
        }
        if (audio.isSpeakerphoneOn()) return "speaker";
        if (audio.isWiredHeadsetOn() || audio.isBluetoothScoOn()) return "external";
        return "earpiece";
    }

    private JSObject status(AudioManager audio) {
        JSObject result = new JSObject();
        result.put("output", output(audio));
        result.put("bluetoothAvailable", CallBluetooth.available(audio));
        Boolean microphone = CallBluetooth.microphone(audio);
        if (microphone != null) result.put("bluetoothMic", microphone);
        return result;
    }

    @PluginMethod public void current(PluginCall call) {
        try {
            call.resolve(status(manager()));
        } catch (RuntimeException e) {
            call.reject("Audio route unavailable", e);
        }
    }

    private synchronized void changed() {
        if (previousMode != null) {
            try { notifyListeners("routeChanged", status(manager())); }
            catch (RuntimeException ignored) { /* Device disconnected. */ }
        }
    }

    static boolean headset(AudioDeviceInfo device) {
        // getAvailableCommunicationDevices() already returns output routes.
        // A headset can announce its input port before its output port.
        switch (device.getType()) {
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
            case AudioDeviceInfo.TYPE_USB_HEADSET:
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
            case AudioDeviceInfo.TYPE_HEARING_AID:
                return true;
            default: return false;
        }
    }

    static boolean preferHeadset(AudioManager audio) {
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo current = audio.getCommunicationDevice();
            var routes = audio.getAvailableCommunicationDevices();
            if (current != null && headset(current) && routes.contains(current)) return true;
            for (AudioDeviceInfo device : routes) {
                if (headset(device) && audio.setCommunicationDevice(device)) return true;
            }
        } else if (audio.isWiredHeadsetOn() || audio.isBluetoothScoOn()) {
            audio.setSpeakerphoneOn(false);
            return true;
        }
        return false;
    }

    private void listen(AudioManager audio) {
        AudioDeviceCallback devices = new AudioDeviceCallback() {
            // Registration sends the current device list once. Startup has already
            // selected a route, and this snapshot must not undo a manual change.
            private boolean initial = true;
            @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
                if (initial) { initial = false; return; }
                update(added);
            }
            @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) { update(removed); }

            private void update(AudioDeviceInfo[] devices) {
                synchronized (CallAudio.this) {
                    if (previousMode == null || this != deviceListener) return;
                    for (AudioDeviceInfo device : devices) {
                        if (!headset(device)) continue;
                        try {
                            if (!CallBluetooth.available(audio)) bluetooth.release(audio);
                            if (!preferHeadset(audio) && !bluetooth.select(audio)) {
                                if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
                                else audio.setSpeakerphoneOn(false);
                            }
                        } catch (RuntimeException ignored) { /* Device list changed again. */ }
                        break;
                    }
                    changed();
                }
            }
        };
        bluetooth.observe(audio, this::changed);
        deviceListener = devices;
        audio.registerAudioDeviceCallback(devices, new Handler(Looper.getMainLooper()));
        if (Build.VERSION.SDK_INT >= 31) {
            AudioManager.OnCommunicationDeviceChangedListener listener = device -> {
                bluetooth.verify(audio);
                changed();
            };
            audio.addOnCommunicationDeviceChangedListener(getContext().getMainExecutor(), listener);
            stopListening = () -> audio.removeOnCommunicationDeviceChangedListener(listener);
        }
    }

    @PluginMethod public synchronized void route(PluginCall call) {
        AudioManager audio = manager();
        try {
            if (previousMode == null) {
                previousMode = audio.getMode();
                previousSpeaker = audio.isSpeakerphoneOn();
                audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
                listen(audio);
            }
            boolean speaker = Boolean.TRUE.equals(call.getBoolean("speaker"));
            boolean auto = Boolean.TRUE.equals(call.getBoolean("automatic"));
            String target = call.getString("target", "");
            if ("bluetooth".equals(target)) {
                if (!bluetooth.select(audio)) { call.reject("Bluetooth unavailable"); return; }
                call.resolve(status(audio));
                return;
            }
            if (!auto) bluetooth.release(audio);
            if (auto && (CallBluetooth.selected(audio) || ("external".equals(output(audio))
                    && (Build.VERSION.SDK_INT < 31 || audio.getCommunicationDevice() != null))
                    || preferHeadset(audio) || bluetooth.select(audio))) {
                call.resolve(status(audio));
                return;
            }
            if (Build.VERSION.SDK_INT >= 31) {
                int type = speaker ? AudioDeviceInfo.TYPE_BUILTIN_SPEAKER : AudioDeviceInfo.TYPE_BUILTIN_EARPIECE;
                boolean switched = false;
                for (AudioDeviceInfo device : audio.getAvailableCommunicationDevices()) {
                    if (device.getType() == type && audio.setCommunicationDevice(device)) {
                        switched = true;
                        break;
                    }
                }
                if (!switched && !auto) {
                    call.reject("route unavailable");
                    return;
                }
            } else {
                audio.setSpeakerphoneOn(speaker);
            }
            // A successful request can still be pending or superseded by a headset.
            call.resolve(status(audio));
        } catch (RuntimeException e) {
            call.reject("Audio routing failed", e);
        }
    }

    private synchronized void restore() {
        if (previousMode == null) return;
        AudioManager audio = manager();
        int mode = previousMode;
        previousMode = null;
        try {
            bluetooth.close(audio);
            if (deviceListener != null) audio.unregisterAudioDeviceCallback(deviceListener);
            deviceListener = null;
            if (stopListening != null) stopListening.run();
        } finally {
            stopListening = null;
            try {
                if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
                else audio.setSpeakerphoneOn(previousSpeaker);
            } finally {
                audio.setMode(mode);
            }
        }
    }

    @PluginMethod public void reset(PluginCall call) {
        try {
            restore();
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Audio reset failed", e);
        }
    }

    // Only hand off to the active WebView. The authenticated signaling
    // connection still has to confirm the invitation before displaying it.
    private static java.lang.ref.WeakReference<CallAudio> active = new java.lang.ref.WeakReference<>(null);
    static void directRing(java.util.Map<String, String> data) {
        CallAudio plugin = active.get();
        if (plugin == null) return;
        JSObject event = new JSObject();
        for (String key : new String[]{"kind", "conversationId", "expires"}) event.put(key, data.get(key));
        plugin.notifyListeners("directRing", event, true);
    }

    @Override protected void handleOnResume() {
        active = new java.lang.ref.WeakReference<>(this);
        changed();
    }

    @Override protected void handleOnDestroy() {
        if (active.get() == this) active.clear();
        try { restore(); } catch (RuntimeException ignored) { /* Already detached. */ }
        super.handleOnDestroy();
    }
}
