package app.conceptflow;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.common.MlKitException;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.vision.digitalink.DigitalInkRecognition;
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModel;
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModelIdentifier;
import com.google.mlkit.vision.digitalink.DigitalInkRecognizer;
import com.google.mlkit.vision.digitalink.DigitalInkRecognizerOptions;
import com.google.mlkit.vision.digitalink.Ink;
import com.google.mlkit.vision.digitalink.RecognitionCandidate;
import com.google.mlkit.vision.digitalink.RecognitionContext;
import com.google.mlkit.vision.digitalink.WritingArea;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * Handwriting recognition on the device with Google ML Kit Digital Ink Recognition.
 *
 * JS: Handwriting.recognize({ strokes: [[x, y, t, x, y, t, ...], ...], language, width, height, preContext })
 *     (preContext: up to 20 characters written just before, for the language model)
 *     → { candidates: string[], scores: number[] } (best first; score lower = better, -1 = none).
 *
 * The model for a language is downloaded the first time it's used (needs internet once, about
 * 20 MB); after that recognition runs offline.
 */
@CapacitorPlugin(name = "Handwriting")
public class HandwritingPlugin extends Plugin {

    @PluginMethod
    public void recognize(PluginCall call) {
        String language = call.getString("language", "en-US");
        JSArray strokes = call.getArray("strokes");
        if (strokes == null || strokes.length() == 0) {
            call.reject("No strokes to recognise");
            return;
        }
        DigitalInkRecognitionModelIdentifier id = modelFor(language);
        if (id == null) {
            call.reject("Handwriting in this language isn't supported: " + language);
            return;
        }
        Ink ink;
        try {
            ink = inkFrom(strokes);
        } catch (JSONException e) {
            call.reject("Bad stroke data: " + e.getMessage());
            return;
        }
        float width = call.getFloat("width", 0f);
        float height = call.getFloat("height", 0f);
        String preContext = call.getString("preContext", "");
        DigitalInkRecognitionModel model = DigitalInkRecognitionModel.builder(id).build();
        RemoteModelManager models = RemoteModelManager.getInstance();
        models
            .isModelDownloaded(model)
            .addOnSuccessListener(downloaded -> {
                if (downloaded) {
                    run(call, model, ink, width, height, preContext);
                } else {
                    models
                        .download(model, new DownloadConditions.Builder().build())
                        .addOnSuccessListener(v -> run(call, model, ink, width, height, preContext))
                        .addOnFailureListener(e ->
                            call.reject("Couldn't download the handwriting model (an internet connection is needed the first time): " + e.getMessage())
                        );
                }
            })
            .addOnFailureListener(e -> call.reject(e.getMessage()));
    }

    /** The model for a language tag: exactly, or any model for the same base language. */
    private static DigitalInkRecognitionModelIdentifier modelFor(String tag) {
        try {
            DigitalInkRecognitionModelIdentifier exact = DigitalInkRecognitionModelIdentifier.fromLanguageTag(tag);
            if (exact != null) return exact;
        } catch (MlKitException ignored) {
            // fall through to a looser match
        }
        String base = tag.split("-")[0];
        for (DigitalInkRecognitionModelIdentifier m : DigitalInkRecognitionModelIdentifier.allModelIdentifiers()) {
            if (base.equalsIgnoreCase(m.getLanguageSubtag()) && m.getScriptSubtag() == null) return m;
        }
        for (DigitalInkRecognitionModelIdentifier m : DigitalInkRecognitionModelIdentifier.allModelIdentifiers()) {
            if (base.equalsIgnoreCase(m.getLanguageSubtag())) return m;
        }
        return null;
    }

    private static Ink inkFrom(JSArray strokes) throws JSONException {
        Ink.Builder ink = Ink.builder();
        for (int i = 0; i < strokes.length(); i++) {
            JSONArray pts = strokes.getJSONArray(i);
            Ink.Stroke.Builder stroke = Ink.Stroke.builder();
            for (int k = 0; k + 2 < pts.length(); k += 3) {
                stroke.addPoint(Ink.Point.create((float) pts.getDouble(k), (float) pts.getDouble(k + 1), pts.getLong(k + 2)));
            }
            ink.addStroke(stroke.build());
        }
        return ink.build();
    }

    private void run(PluginCall call, DigitalInkRecognitionModel model, Ink ink, float width, float height, String preContext) {
        DigitalInkRecognizer recognizer = DigitalInkRecognition.getClient(DigitalInkRecognizerOptions.builder(model).build());
        RecognitionContext.Builder context = RecognitionContext.builder().setPreContext(preContext == null ? "" : preContext);
        if (width > 0 && height > 0) context.setWritingArea(new WritingArea(width, height));
        recognizer
            .recognize(ink, context.build())
            .addOnSuccessListener(result -> {
                JSArray candidates = new JSArray();
                // Lower is better; absent (-1) when the model doesn't give one.
                JSArray scores = new JSArray();
                for (RecognitionCandidate c : result.getCandidates()) {
                    candidates.put(c.getText());
                    Float score = c.getScore();
                    try {
                        scores.put(score == null ? -1.0 : score.doubleValue());
                    } catch (JSONException ignored) {
                        scores.put(-1);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("candidates", candidates);
                ret.put("scores", scores);
                call.resolve(ret);
                recognizer.close();
            })
            .addOnFailureListener(e -> {
                call.reject("Recognition failed: " + e.getMessage());
                recognizer.close();
            });
    }
}
