package app.logoshome.shell;

import android.content.Context;
import android.content.Intent;
import android.media.AudioFormat;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.IOException;
import java.util.ArrayList;

// Only Android 13+ supports feeding an existing PCM source to the recognizer.
// Never use the default network recognizer or initiate microphone capture.
final class VoiceRecognition implements RecognitionListener {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final StringBuilder words = new StringBuilder();
    private PluginCall pending;
    private SpeechRecognizer recognizer;
    private ParcelFileDescriptor input;
    private final Runnable timeout = () -> finish(false);

    void start(Context context, PluginCall call) {
        if (pending != null || Build.VERSION.SDK_INT < 33 ||
            !SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) {
            call.reject("speechUnavailable");
            return;
        }
        pending = call;
        try {
            byte[] pcm = Base64.decode(call.getString("pcm", ""), Base64.DEFAULT);
            if (pcm.length == 0 || pcm.length > 1936000 || pcm.length % 2 != 0) {
                finish(false);
                return;
            }
            recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context);
            recognizer.setRecognitionListener(this);
            ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
            input = pipe[0];
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.getString("lang", "zh-CN"));
            intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
            org.json.JSONArray hints = call.getArray("phrases");
            if (hints != null && hints.length() > 0) {
                ArrayList<String> words = new ArrayList<>();
                for (int i = 0; i < Math.min(64, hints.length()); i++)
                    words.add(hints.getString(i));
                intent.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, words);
                intent.putExtra(RecognizerIntent.EXTRA_ENABLE_FORMATTING, RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY);
            }
            intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, input);
            intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16000);
            intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1);
            intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT);
            intent.putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE);
            new Thread(() -> {
                try (ParcelFileDescriptor.AutoCloseOutputStream output =
                         new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                    output.write(pcm);
                } catch (IOException ignored) { /* recognizer cancelled or closed */ }
            }, "voice-input").start();
            handler.postDelayed(timeout, 75000);
            recognizer.startListening(intent);
        } catch (Exception error) { finish(false); }
    }

    void finish(boolean success) {
        PluginCall call = pending;
        if (call == null) return;
        pending = null;
        handler.removeCallbacks(timeout);
        if (input != null) try { input.close(); } catch (IOException ignored) {}
        if (recognizer != null) recognizer.destroy();
        if (success) {
            JSObject result = new JSObject();
            result.put("text", words.toString().trim());
            call.resolve(result);
        } else call.reject("speechUnavailable");
        words.setLength(0);
        recognizer = null;
        input = null;
    }

    @Override public void onSegmentResults(Bundle results) {
        if (pending == null) return;
        ArrayList<String> items = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (items != null && !items.isEmpty()) words.append(items.get(0)).append(" ");
    }
    @Override public void onEndOfSegmentedSession() { finish(true); }
    @Override public void onResults(Bundle results) {
        // A final aggregate can follow the individual segments on some devices.
        if (words.length() == 0) onSegmentResults(results);
        finish(true);
    }
    @Override public void onError(int code) { finish(code == SpeechRecognizer.ERROR_NO_MATCH); }
    @Override public void onBeginningOfSpeech() {}
    @Override public void onReadyForSpeech(Bundle params) {}
    @Override public void onRmsChanged(float value) {}
    @Override public void onBufferReceived(byte[] buffer) {}
    @Override public void onEndOfSpeech() {}
    @Override public void onPartialResults(Bundle results) {}
    @Override public void onEvent(int type, Bundle params) {}
}
