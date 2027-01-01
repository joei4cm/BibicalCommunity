package app.logoshome.shell;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.util.Arrays;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.annotation.SQLiteMode;
import org.robolectric.shadows.AudioDeviceInfoBuilder;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.LEGACY)
@SQLiteMode(SQLiteMode.Mode.LEGACY)
public class CallAudioTest {
    private final Context app = RuntimeEnvironment.getApplication();
    private final AudioManager manager = app.getSystemService(AudioManager.class);
    private final CallAudio audio = new CallAudio() {
        @Override public Context getContext() { return app; }
        @Override protected void notifyListeners(String name, JSObject data) {}
    };

    @Test public void backgroundRegistrationNeverPromptsAndRequiresMicForSystemAnswer() {
        JSObject[] reply = {null};
        PluginCall setup = new PluginCall(null, "CallAudio", "test", "prepareCalls",
                new JSObject().put("base", "https://example.invalid").put("prompt", false)) {
            @Override public void resolve(JSObject data) { reply[0] = data; }
        };
        String mic = android.Manifest.permission.RECORD_AUDIO;
        var shadow = shadowOf(RuntimeEnvironment.getApplication());
        shadow.denyPermissions(mic);
        audio.prepareCalls(setup);
        assertFalse(reply[0].has("callKeyHash"));
        shadow.grantPermissions(mic);
        audio.prepareCalls(setup);
        assertEquals(64, reply[0].getString("callKeyHash").length());
        shadow.denyPermissions(mic);
        audio.prepareCalls(setup);
        assertFalse(reply[0].has("callKeyHash"));
    }

    private static class Request extends PluginCall {
        String result;
        Request(boolean speaker, boolean automatic) {
            super(null, "CallAudio", "test", "route",
                new JSObject().put("speaker", speaker).put("automatic", automatic));
        }
        @Override public void resolve(JSObject data) { result = data.getString("output"); }
        @Override public void resolve() { result = "reset"; }
        @Override public void reject(String error) { result = "rejected"; }
        @Override public void reject(String error, Exception cause) { throw new AssertionError(error, cause); }
    }

    private String select(boolean speaker, boolean automatic) {
        Request request = new Request(speaker, automatic);
        audio.route(request);
        return request.result;
    }

    private AudioDeviceInfo device(int type) {
        return AudioDeviceInfoBuilder.newBuilder().setType(type).build();
    }

    @Test public void existingQuietChannelIsDetectedAndNotOverwritten() {
        android.app.NotificationManager manager = app.getSystemService(android.app.NotificationManager.class);
        android.app.NotificationChannel silent = new android.app.NotificationChannel(
            CallMessagingService.CHANNEL, "Calls", android.app.NotificationManager.IMPORTANCE_LOW);
        silent.setSound(null, null);
        manager.createNotificationChannel(silent);
        CallMessagingService.ensureChannel(manager);
        JSObject[] reply = {null};
        audio.available(new PluginCall(null, "CallAudio", "test", "available", new JSObject()) {
            @Override public void resolve(JSObject data) { reply[0] = data; }
        });
        assertTrue(reply[0].optBoolean("quietChannel"));
        assertNull(manager.getNotificationChannel(CallMessagingService.CHANNEL).getSound());
    }

    @Test public void switchRefusalAndHangupRestoreSession() {
        int before = manager.getMode();
        AudioDeviceInfo receiver = device(AudioDeviceInfo.TYPE_BUILTIN_EARPIECE);
        AudioDeviceInfo speaker = device(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER);
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(receiver, speaker));
        assertEquals("earpiece", select(false, true));
        assertEquals(AudioManager.MODE_IN_COMMUNICATION, manager.getMode());
        assertEquals("speaker", select(true, false));
        shadowOf(manager).lockCommunicationDevice(true);
        assertEquals("rejected", select(false, false));
        shadowOf(manager).lockCommunicationDevice(false);
        assertEquals("earpiece", select(false, false));
        audio.reset(new Request(false, false));
        assertEquals(before, manager.getMode());
        assertNull(manager.getCommunicationDevice());
    }

    @Test public void carRequiresDuplexProfileAndSupportsManualReturnToReceiver() {
        AudioDeviceInfo receiver = device(AudioDeviceInfo.TYPE_BUILTIN_EARPIECE);
        AudioDeviceInfo music = device(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP);
        AudioDeviceInfo car = device(AudioDeviceInfo.TYPE_BLUETOOTH_SCO);
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(receiver, music));
        assertFalse(CallBluetooth.available(manager));
        assertEquals("earpiece", select(false, true));
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(receiver, car));
        assertTrue(CallBluetooth.available(manager));
        Request request = new Request(false, false);
        request.getData().put("target", "bluetooth");
        audio.route(request);
        assertEquals("bluetooth", request.result);
        assertEquals(car, manager.getCommunicationDevice());
        assertEquals("earpiece", select(false, false));
        audio.reset(new Request(false, false));
    }

    @Test public void answeringKeepsTheSystemSelectedCarWhenAnotherHeadsetIsFirst() {
        AudioDeviceInfo other = device(AudioDeviceInfo.TYPE_BLE_HEADSET);
        AudioDeviceInfo car = device(AudioDeviceInfo.TYPE_BLUETOOTH_SCO);
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(other, car));
        assertTrue(manager.setCommunicationDevice(car));
        assertTrue(CallAudio.preferHeadset(manager));
        assertSame(car, manager.getCommunicationDevice());
        assertTrue(new CallBluetooth().select(manager));
        assertSame(car, manager.getCommunicationDevice());
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(other));
        assertTrue(CallAudio.preferHeadset(manager));
        assertSame(other, manager.getCommunicationDevice());
    }

    @Test public void handsFreeInputIsUniqueAndMatchesThePlaybackProfile() {
        AudioDeviceInfo car = device(AudioDeviceInfo.TYPE_BLUETOOTH_SCO);
        AudioDeviceInfo mic = device(AudioDeviceInfo.TYPE_BLUETOOTH_SCO);
        AudioDeviceInfo other = device(AudioDeviceInfo.TYPE_BLUETOOTH_SCO);
        AudioDeviceInfo music = device(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP);
        AudioDeviceInfo phone = device(AudioDeviceInfo.TYPE_BUILTIN_MIC);
        assertSame(mic, CallBluetooth.matchingInput(car, new AudioDeviceInfo[]{music,phone,mic}));
        assertNull(CallBluetooth.matchingInput(car, new AudioDeviceInfo[]{mic,other}));
        assertNull(CallBluetooth.matchingInput(null, new AudioDeviceInfo[]{phone,music}));
    }

    @Test public void videoDoesNotStealConnectedHeadset() {
        AudioDeviceInfo headset = device(AudioDeviceInfo.TYPE_WIRED_HEADSET);
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(
            device(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER), headset));
        assertEquals("external", select(true, true));
        assertEquals(headset, manager.getCommunicationDevice());
        audio.reset(new Request(false, false));
    }

    @Test public void headsetInsertionDuringVideoReleasesSpeakerAndStopsListeningAtHangup() {
        AudioDeviceInfo headset = device(AudioDeviceInfo.TYPE_BLUETOOTH_SCO);
        AudioDeviceInfo speaker = device(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER);
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(speaker));
        assertEquals("speaker", select(true, true));
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(speaker, headset));
        shadowOf(manager).addOutputDevice(headset,true);
        assertEquals(headset,manager.getCommunicationDevice());
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(speaker));
        shadowOf(manager).removeOutputDevice(headset,true);
        assertNull(manager.getCommunicationDevice());
        audio.reset(new Request(false,false));
        shadowOf(manager).setAvailableCommunicationDevices(Arrays.asList(speaker, headset));
        shadowOf(manager).addOutputDevice(headset,true);
        assertNull(manager.getCommunicationDevice());
    }

    @Test @Config(sdk = 28) public void legacySpeakerStateRestored() {
        manager.setSpeakerphoneOn(false);
        assertEquals("speaker", select(true, false));
        audio.reset(new Request(false, false));
        assertFalse(manager.isSpeakerphoneOn());
    }
}
