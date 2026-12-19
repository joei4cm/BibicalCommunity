package app.logoshome.shell;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "CallAudio")
public class CallAudio extends Plugin {
    private Integer previousMode;
    private boolean previousSpeaker;

    private AudioManager manager() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    @PluginMethod public void available(PluginCall call) {
        JSObject result = new JSObject();
        result.put("push", getContext().getResources().getIdentifier(
            "google_app_id", "string", getContext().getPackageName()) != 0);
        call.resolve(result);
    }

    @PluginMethod public void route(PluginCall call) {
        AudioManager audio = manager();
        try {
            if (previousMode == null) {
                previousMode = audio.getMode();
                previousSpeaker = audio.isSpeakerphoneOn();
                audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            }
            boolean speaker = Boolean.TRUE.equals(call.getBoolean("speaker"));
            boolean auto = Boolean.TRUE.equals(call.getBoolean("automatic"));
            JSObject result = new JSObject();
            if (Build.VERSION.SDK_INT >= 31) {
                AudioDeviceInfo current = audio.getCommunicationDevice();
                if (auto && current != null && current.getType() != AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                        && current.getType() != AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                    result.put("output", "external");
                    call.resolve(result);
                    return;
                }
                int type = speaker ? AudioDeviceInfo.TYPE_BUILTIN_SPEAKER : AudioDeviceInfo.TYPE_BUILTIN_EARPIECE;
                boolean switched = false;
                for (AudioDeviceInfo device : audio.getAvailableCommunicationDevices()) {
                    if (device.getType() == type && audio.setCommunicationDevice(device)) {
                        switched = true;
                        break;
                    }
                }
                if (!switched) {
                    call.reject("route unavailable");
                    return;
                }
            } else {
                if (auto && (audio.isWiredHeadsetOn() || audio.isBluetoothScoOn())) {
                    result.put("output", "external");
                    call.resolve(result);
                    return;
                }
                audio.setSpeakerphoneOn(speaker);
                if (audio.isSpeakerphoneOn() != speaker) {
                    call.reject("route unavailable");
                    return;
                }
            }
            result.put("output", speaker ? "speaker" : "earpiece");
            call.resolve(result);
        } catch (RuntimeException e) {
            call.reject("Audio routing failed", e);
        }
    }

    private void restore() {
        if (previousMode == null) return;
        AudioManager audio = manager();
        try {
            if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
            else audio.setSpeakerphoneOn(previousSpeaker);
        } finally {
            audio.setMode(previousMode);
            previousMode = null;
        }
    }

    @PluginMethod public void reset(PluginCall call) {
        restore();
        call.resolve();
    }

    @Override protected void handleOnDestroy() {
        restore();
        super.handleOnDestroy();
    }
}
