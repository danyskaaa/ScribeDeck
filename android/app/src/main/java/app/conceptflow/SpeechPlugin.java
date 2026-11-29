package app.conceptflow;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognitionService;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.text.TextUtils;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;

/**
 * Voice input with Android's speech recognition.
 *
 * JS: Speech.start({ language }) → resolves once listening; then events:
 *   "level"     { value }   loudness 0…1, many times a second (drives the animation)
 *   "partial"   { text }    the words so far
 *   "result"    { text }    the final text (then "end")
 *   "error"     { message } (then "end")
 *   "cancelled" {}          the person closed the system voice typing screen
 *   "end"       {}
 * Speech.stop() finishes (a result follows); Speech.cancel() drops it.
 * Needs the microphone permission (asked the first time).
 *
 * Works on phones without Google's default recogniser too (Vivo OriginOS / Funtouch, Chinese
 * ROMs…). Recognisers are tried in turn until one starts listening:
 *   1. the system default recogniser;
 *   2. every other speech recognition service installed (Google's first);
 *   3. the on-device recogniser (Android 12+);
 *   4. the system voice typing screen (RecognizerIntent), which most ROMs provide even when
 *      the background service can't be used. No live level/partial text there.
 * A recogniser that rejects the language is tried again with the device's language.
 *
 * Vivo Pad (OriginOS) and similar ROMs: their recognisers may never report "ready for speech"
 * (any sign of listening counts as started: loudness, speech, words), take a while to start
 * (cloud engines), or fail with an audio error the moment the microphone was just granted or
 * released (retried once, then the next recogniser). When nothing works, the error names the
 * recognisers tried and how each failed, so it can be told apart from a permission problem.
 */
@CapacitorPlugin(
    name = "Speech",
    permissions = { @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone") }
)
public class SpeechPlugin extends Plugin {

    /** Errors that mean "this recogniser can't be used here": move on to the next one. */
    private static final int[] UNUSABLE = {
        SpeechRecognizer.ERROR_CLIENT,
        SpeechRecognizer.ERROR_SERVER,
        SpeechRecognizer.ERROR_NETWORK,
        SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS, // the service app itself lacks the mic
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY,
        10, // ERROR_TOO_MANY_REQUESTS
        11, // ERROR_SERVER_DISCONNECTED
        14, // ERROR_CANNOT_CHECK_SUPPORT
    };
    /** ERROR_LANGUAGE_NOT_SUPPORTED, ERROR_LANGUAGE_UNAVAILABLE (Android 12+). */
    private static final int LANGUAGE_NOT_SUPPORTED = 12;
    private static final int LANGUAGE_UNAVAILABLE = 13;

    private interface Factory {
        SpeechRecognizer create(Context context);
    }

    /** A recogniser that hasn't started listening after this long is given up on. */
    private static final long START_TIMEOUT_MS = 7000;
    /** An audio error before listening (microphone just granted or still being released): retry after this. */
    private static final long AUDIO_RETRY_MS = 450;
    /** Right after the permission prompt closes, the microphone may not be ready yet. */
    private static final long AFTER_PERMISSION_MS = 300;

    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer recognizer;
    /** Each recogniser's callbacks carry its generation; late ones from an old one are ignored. */
    private int generation = 0;
    private String lastPartial = "";
    /** The start() call, until something is listening (or the voice typing screen answers). */
    private PluginCall pending;
    private final List<Factory> plan = new ArrayList<>();
    private int next = 0;
    private String language = "";
    private boolean languageDropped = false;
    /** The current recogniser already had its one audio-error retry. */
    private boolean audioRetried = false;
    /** How each recogniser tried so far failed, for the final message. */
    private final List<String> attempts = new ArrayList<>();
    private String currentName = "";

    @PluginMethod
    public void available(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", !services().isEmpty() || SpeechRecognizer.isRecognitionAvailable(getContext()) || canShowVoiceTyping());
        call.resolve(ret);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "afterPermission");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) main.postDelayed(() -> begin(call), AFTER_PERMISSION_MS);
        else call.reject("Microphone permission is needed for voice input. Allow it in Settings → Apps → ScribeDeck → Permissions.");
    }

    private void begin(PluginCall call) {
        String lang = call.getString("language", "");
        getActivity().runOnUiThread(() -> {
            destroy();
            if (pending != null) pending.reject("Replaced by a new voice input.");
            pending = call;
            language = lang == null ? "" : lang;
            languageDropped = false;
            lastPartial = "";
            attempts.clear();
            buildPlan();
            next = 0;
            tryNext();
        });
    }

    /** The recognisers to try, best first. */
    private void buildPlan() {
        plan.clear();
        names.clear();
        Context ctx = getContext();
        try {
            if (SpeechRecognizer.isRecognitionAvailable(ctx)) {
                plan.add(SpeechRecognizer::createSpeechRecognizer);
                names.add("default");
            }
        } catch (RuntimeException ignored) {
            // Some ROMs throw here instead of answering.
        }
        for (ComponentName service : services()) {
            plan.add((c) -> SpeechRecognizer.createSpeechRecognizer(c, service));
            names.add(service.getPackageName());
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)) {
                plan.add(SpeechRecognizer::createOnDeviceSpeechRecognizer);
                names.add("on-device");
            }
        } catch (RuntimeException ignored) {
            // Not supported here.
        }
    }

    /** Names of the recognisers in `plan` (same order), for messages. */
    private final List<String> names = new ArrayList<>();

    /** Installed speech recognition services, Google's first. */
    private List<ComponentName> services() {
        List<ComponentName> google = new ArrayList<>();
        List<ComponentName> others = new ArrayList<>();
        PackageManager pm = getContext().getPackageManager();
        List<ResolveInfo> found = pm.queryIntentServices(new Intent(RecognitionService.SERVICE_INTERFACE), 0);
        if (found != null) {
            for (ResolveInfo info : found) {
                if (info.serviceInfo == null) continue;
                ComponentName cn = new ComponentName(info.serviceInfo.packageName, info.serviceInfo.name);
                (info.serviceInfo.packageName.startsWith("com.google") ? google : others).add(cn);
            }
        }
        google.addAll(others);
        return google;
    }

    private boolean canShowVoiceTyping() {
        return new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).resolveActivity(getContext().getPackageManager()) != null;
    }

    private Intent recognizeIntent(boolean withLanguage) {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
        // Let people pause to think without being cut off.
        intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L);
        intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2000L);
        if (withLanguage && !language.isEmpty()) intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
        return intent;
    }

    /** Start the next recogniser in the plan; when none is left, the voice typing screen. */
    private void tryNext() {
        destroy();
        while (next < plan.size()) {
            currentName = names.size() > next ? names.get(next) : "recogniser " + next;
            Factory factory = plan.get(next++);
            audioRetried = false;
            try {
                listenWith(factory);
                return;
            } catch (RuntimeException e) {
                // This one can't even be created here: try the next.
                attempts.add(currentName + ": " + e.getClass().getSimpleName());
            }
        }
        showVoiceTyping();
    }

    private void listenWith(Factory factory) {
        recognizer = factory.create(getContext());
        int gen = ++generation;
        recognizer.setRecognitionListener(new Listener(gen, factory));
        recognizer.startListening(recognizeIntent(!languageDropped));
        // Some ROMs bind to a recogniser that never answers: don't wait for it forever.
        main.postDelayed(() -> {
            if (gen == generation && pending != null) {
                attempts.add(currentName + ": no answer");
                tryNext();
            }
        }, START_TIMEOUT_MS);
    }

    private void showVoiceTyping() {
        PluginCall call = pending;
        pending = null;
        if (call == null) {
            emit("error", "message", "Speech recognition isn't available on this device.");
            emit("end", null, null);
            return;
        }
        if (!canShowVoiceTyping()) {
            call.reject(unavailableMessage());
            return;
        }
        Intent intent = recognizeIntent(true);
        intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak now");
        try {
            startActivityForResult(call, intent, "voiceTypingResult");
        } catch (RuntimeException e) {
            // The voice typing screen is listed but won't open (seen on some ROMs).
            attempts.add("voice typing screen: " + e.getClass().getSimpleName());
            call.reject(unavailableMessage());
        }
    }

    /** Nothing could listen: say so, with what was tried (helps tell a ROM problem from a setting). */
    private String unavailableMessage() {
        String tried = attempts.isEmpty() ? "" : " (tried " + TextUtils.join("; ", attempts) + ")";
        return "Speech recognition isn't available on this device. Install or enable a voice input app (for example Google, or the system's voice input) and allow it the microphone." + tried;
    }

    @ActivityCallback
    private void voiceTypingResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String text = "";
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            ArrayList<String> list = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (list != null && !list.isEmpty() && list.get(0) != null) text = list.get(0);
        }
        if (result.getResultCode() == Activity.RESULT_OK) {
            emit("result", "text", text);
            emit("end", null, null);
        } else {
            emit("cancelled", null, null);
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (recognizer != null) recognizer.stopListening();
            call.resolve();
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            destroy();
            if (pending != null) {
                pending.reject("Cancelled.");
                pending = null;
            }
            call.resolve();
        });
    }

    private void destroy() {
        generation++;
        if (recognizer != null) {
            try {
                recognizer.cancel();
                recognizer.destroy();
            } catch (RuntimeException ignored) {
                // already gone
            }
            recognizer = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        destroy();
    }

    private void emit(String event, String key, Object value) {
        JSObject data = new JSObject();
        if (key != null) data.put(key, value);
        notifyListeners(event, data);
    }

    private static String first(Bundle results) {
        if (results == null) return "";
        ArrayList<String> list = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0);
    }

    private static boolean unusable(int error) {
        for (int e : UNUSABLE) if (e == error) return true;
        return false;
    }

    private class Listener implements RecognitionListener {
        private final int gen;
        private final Factory factory;

        Listener(int gen, Factory factory) {
            this.gen = gen;
            this.factory = factory;
        }

        private boolean stale() {
            return gen != generation;
        }

        /** It's listening: start() is answered now (once). */
        private void listening() {
            if (pending != null) {
                pending.resolve();
                pending = null;
            }
        }

        @Override
        public void onReadyForSpeech(Bundle params) {
            if (stale()) return;
            listening();
            emit("level", "value", 0.0);
        }

        // Some recognisers (Vivo's among them) never call onReadyForSpeech: hearing anything counts.
        @Override
        public void onBeginningOfSpeech() {
            if (stale()) return;
            listening();
        }
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onEvent(int eventType, Bundle params) {}

        @Override
        public void onRmsChanged(float rmsdB) {
            if (stale()) return;
            listening();
            // Roughly -2 dB (silence) … 10 dB (loud speech) → 0…1.
            double v = Math.max(0, Math.min(1, (rmsdB + 2) / 12.0));
            emit("level", "value", v);
        }

        @Override
        public void onPartialResults(Bundle partial) {
            if (stale()) return;
            listening();
            String text = first(partial);
            if (!text.isEmpty()) {
                lastPartial = text;
                emit("partial", "text", text);
            }
        }

        @Override
        public void onResults(Bundle results) {
            if (stale()) return;
            String text = first(results);
            if (pending != null) {
                pending.resolve();
                pending = null;
            }
            emit("result", "text", text.isEmpty() ? lastPartial : text);
            emit("end", null, null);
            destroy();
        }

        @Override
        public void onError(int error) {
            if (stale()) return;
            // Before it ever listened: this recogniser doesn't work here. Try another way.
            if (pending != null) {
                if ((error == LANGUAGE_NOT_SUPPORTED || error == LANGUAGE_UNAVAILABLE) && !languageDropped) {
                    languageDropped = true;
                    destroy();
                    try {
                        listenWith(factory);
                        return;
                    } catch (RuntimeException ignored) {
                        // fall through to the next one
                    }
                }
                // The microphone wasn't free yet (just granted, or being released): once more.
                if (error == SpeechRecognizer.ERROR_AUDIO && !audioRetried) {
                    audioRetried = true;
                    destroy();
                    final int retryGen = generation;
                    main.postDelayed(() -> {
                        if (retryGen != generation || pending == null) return;
                        try {
                            listenWith(factory);
                        } catch (RuntimeException e) {
                            tryNext();
                        }
                    }, AUDIO_RETRY_MS);
                    return;
                }
                attempts.add(currentName + ": error " + error);
                // Before it ever listened, any of these means this one doesn't work here.
                if (unusable(error) || error == LANGUAGE_NOT_SUPPORTED || error == LANGUAGE_UNAVAILABLE
                    || error == SpeechRecognizer.ERROR_AUDIO || error == SpeechRecognizer.ERROR_NO_MATCH
                    || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    tryNext();
                    return;
                }
                pending.reject(message(error));
                pending = null;
                destroy();
                return;
            }
            // Stopped before anything was understood: whatever was heard so far still counts.
            if ((error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) && !lastPartial.isEmpty()) {
                emit("result", "text", lastPartial);
            } else {
                emit("error", "message", message(error));
            }
            emit("end", null, null);
            destroy();
        }
    }

    private static String message(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                return "Didn't catch that. Try again.";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "Voice input needs a connection (or an offline speech pack).";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "The voice input app needs microphone permission (check it in the system settings).";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "Voice input is busy. Try again in a moment.";
            case SpeechRecognizer.ERROR_AUDIO:
                return "Couldn't use the microphone (is another app using it?).";
            case LANGUAGE_NOT_SUPPORTED:
            case LANGUAGE_UNAVAILABLE:
                return "This language isn't available for voice input on this device.";
            default:
                return "Voice input stopped (error " + error + ").";
        }
    }
}
