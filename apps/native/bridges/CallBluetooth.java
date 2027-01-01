package app.logoshome.shell;

import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.media.AudioRecordingConfiguration;
import java.util.List;

// Hands-free profiles carry both microphone and playback. A2DP music
// devices alone must never appear as a usable car microphone.
final class CallBluetooth {
    private boolean ownsSco;
    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioManager.AudioRecordingCallback recorder;
    private Runnable repair;
    private boolean repaired, pending;
    private int observedPort = -1;

    // Output selection alone cannot prove that WebRTC is using the car mic.
    // Ambiguous or redacted recording information is treated as unknown.
    static Boolean microphone(AudioManager audio) {
        if (Build.VERSION.SDK_INT < 24) return null;
        try {
            if (!selected(audio)) return null;
            List<AudioRecordingConfiguration> inputs = audio.getActiveRecordingConfigurations();
            if (inputs.size() != 1) return null;
            AudioRecordingConfiguration input = inputs.get(0);
            if (Build.VERSION.SDK_INT >= 29 && input.isClientSilenced()) return null;
            AudioDeviceInfo source = input.getAudioDevice();
            if (source == null || !source.isSource()) return null;
            if (!duplex(source)) return false;
            if (Build.VERSION.SDK_INT < 31) return true;
            AudioDeviceInfo output = audio.getCommunicationDevice();
            if (!duplex(output)) return null;
            if (source.getType() != output.getType()) return false;
            AudioDeviceInfo expected = matchingInput(output, audio.getDevices(AudioManager.GET_DEVICES_INPUTS));
            return expected == null ? null : expected.getId() == source.getId();
        } catch (RuntimeException unavailable) { return null; }
    }

    static int confirmedPort(AudioManager audio) {
        // Older SCO APIs do not identify the selected output uniquely.
        if (Build.VERSION.SDK_INT < 31) return -1;
        try {
            AudioDeviceInfo output = audio.getCommunicationDevice();
            if (duplex(output) && Boolean.TRUE.equals(microphone(audio))
                    && output.equals(audio.getCommunicationDevice())) return output.getId();
        } catch (RuntimeException ignored) { /* route disappeared */ }
        return -1;
    }

    void observe(AudioManager audio, Runnable changed) {
        observe(audio, changed, () -> {});
    }

    void observe(AudioManager audio, Runnable changed, Runnable rebindMicrophone) {
        if (Build.VERSION.SDK_INT < 24 || recorder != null) return;
        repair = () -> {
            pending = false;
            if (recorder == null || repaired || !Boolean.FALSE.equals(microphone(audio))) return;
            repaired = true;
            try {
                // Keep the currently selected hands-free unit, including when
                // more than one headset is paired. Never switch to speaker.
                if (Build.VERSION.SDK_INT >= 31) {
                    AudioDeviceInfo current = audio.getCommunicationDevice();
                    if (duplex(current)) audio.setCommunicationDevice(current);
                } else if (ownsSco) {
                    release(audio);
                    select(audio);
                }
            } catch (RuntimeException ignored) { /* device disconnected */ }
            // AudioRecord may have restarted on the phone even though the
            // headset port ID and WebRTC's cached preference never changed.
            rebindMicrophone.run();
            changed.run();
        };
        recorder = new AudioManager.AudioRecordingCallback() {
            @Override public void onRecordingConfigChanged(List<AudioRecordingConfiguration> configs) {
                if (this != recorder) return;
                verify(audio);
                changed.run();
            }
        };
        try { audio.registerAudioRecordingCallback(recorder, main); }
        catch (RuntimeException unsupported) { recorder = null; }
        verify(audio);
    }

    void verify(AudioManager audio) {
        if (recorder == null) return;
        try {
            Boolean input = microphone(audio);
            AudioDeviceInfo output = Build.VERSION.SDK_INT >= 31 ? audio.getCommunicationDevice() : null;
            int port = output == null ? -1 : output.getId();
            if (!selected(audio) || Boolean.TRUE.equals(input) || observedPort != port) repaired = false;
            if (observedPort != port || !Boolean.FALSE.equals(input)) {
                main.removeCallbacks(repair);
                pending = false;
            }
            observedPort = port;
            // A burst of recording callbacks must not postpone repair indefinitely.
            if (!repaired && !pending && Boolean.FALSE.equals(input)) pending = main.postDelayed(repair, 1100);
        } catch (RuntimeException unavailable) { /* media service restarting */ }
    }

    void close(AudioManager audio) {
        if (repair != null) main.removeCallbacks(repair);
        if (recorder != null && Build.VERSION.SDK_INT >= 24) {
            try { audio.unregisterAudioRecordingCallback(recorder); }
            catch (RuntimeException ignored) { /* media service restarted */ }
        }
        recorder = null;
        pending = repaired = false;
        release(audio);
    }

    static boolean duplex(AudioDeviceInfo d) {
        return d != null && (d.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                d.getType() == AudioDeviceInfo.TYPE_BLE_HEADSET);
    }

    // Communication devices are output ports. AudioRecord requires their
    // input counterpart, which can have a different id. Never pair unrelated
    // headsets just because they both support telephony.
    static AudioDeviceInfo matchingInput(AudioDeviceInfo output, AudioDeviceInfo[] inputs) {
        AudioDeviceInfo exact = null, unknown = null;
        int exactCount = 0, unknownCount = 0;
        String address = output != null && Build.VERSION.SDK_INT >= 28 ? output.getAddress() : "";
        for (AudioDeviceInfo input : inputs) {
            if (!duplex(input) || (output != null && output.getType() != input.getType())) continue;
            String source = Build.VERSION.SDK_INT >= 28 ? input.getAddress() : "";
            if (address == null || address.isEmpty() || source == null || source.isEmpty()) {
                unknown = input;
                unknownCount++;
            } else if (address.equals(source)) {
                exact = input;
                exactCount++;
            }
        }
        // Prefer the identified car over a second headset with a redacted address.
        if (exactCount > 0) return exactCount == 1 ? exact : null;
        return unknownCount == 1 ? unknown : null;
    }

    static AudioDeviceInfo capture(AudioManager audio, boolean wasBluetooth) {
        AudioDeviceInfo[] inputs = audio.getDevices(AudioManager.GET_DEVICES_INPUTS);
        AudioDeviceInfo out = Build.VERSION.SDK_INT >= 31 ? audio.getCommunicationDevice() : null;
        if (selected(audio)) return matchingInput(out, inputs);
        if (!wasBluetooth) return null;
        // The WebRTC SDK needs an explicit device to replace a prior preference.
        if (out == null && Build.VERSION.SDK_INT < 31 && !audio.isSpeakerphoneOn()) {
            for (AudioDeviceInfo input : inputs)
                if (input.getType() == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                        input.getType() == AudioDeviceInfo.TYPE_USB_HEADSET) return input;
        }
        if (out != null && (out.getType() == AudioDeviceInfo.TYPE_USB_HEADSET ||
                out.getType() == AudioDeviceInfo.TYPE_WIRED_HEADSET)) {
            for (AudioDeviceInfo input : inputs) if (input.getType() == out.getType()) return input;
        }
        for (AudioDeviceInfo input : inputs)
            if (input.getType() == AudioDeviceInfo.TYPE_BUILTIN_MIC) return input;
        return null;
    }

    static boolean selected(AudioManager audio) {
        return Build.VERSION.SDK_INT >= 31 ? duplex(audio.getCommunicationDevice()) :
                audio.isBluetoothScoOn() && !audio.isSpeakerphoneOn();
    }

    static boolean available(AudioManager audio) {
        if (Build.VERSION.SDK_INT >= 31) {
            for (AudioDeviceInfo d : audio.getAvailableCommunicationDevices())
                if (duplex(d)) return true;
        } else {
            for (AudioDeviceInfo d : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS))
                if (duplex(d)) return true;
        }
        return false;
    }

    boolean select(AudioManager audio) {
        // AudioManager can still report the removed SCO route in the device
        // callback. Only the current list tells us what can be selected.
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo current = audio.getCommunicationDevice();
            List<AudioDeviceInfo> routes = audio.getAvailableCommunicationDevices();
            if (duplex(current) && routes.contains(current)) return true;
            for (AudioDeviceInfo d : routes)
                if (duplex(d) && audio.setCommunicationDevice(d)) return true;
            return false;
        }
        if (!available(audio)) return false;
        if (selected(audio)) return true;
        if (!audio.isBluetoothScoAvailableOffCall()) return false;
        audio.setSpeakerphoneOn(false);
        audio.startBluetoothSco();
        ownsSco = true;
        audio.setBluetoothScoOn(true);
        return true;
    }

    void release(AudioManager audio) {
        if (ownsSco) {
            ownsSco = false;
            audio.setBluetoothScoOn(false);
            audio.stopBluetoothSco();
        }
    }
}
