package app.logoshome.shell;

import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;

// Hands-free profiles carry both microphone and playback. A2DP music
// devices alone must never appear as a usable car microphone.
final class CallBluetooth {
    private boolean ownsSco;

    static boolean duplex(AudioDeviceInfo d) {
        return d != null && (d.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                d.getType() == AudioDeviceInfo.TYPE_BLE_HEADSET);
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
            for (AudioDeviceInfo d : audio.getAvailableCommunicationDevices())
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
