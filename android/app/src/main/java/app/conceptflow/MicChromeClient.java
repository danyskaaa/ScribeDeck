package app.conceptflow;

import android.Manifest;
import android.content.pm.PackageManager;
import android.webkit.PermissionRequest;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.Arrays;
import java.util.List;

/**
 * Capacitor's WebChromeClient, with microphone requests from the page (Web Speech API,
 * getUserMedia audio) handled here:
 *  - the app has the microphone: granted straight away;
 *  - it doesn't yet: Android is asked for RECORD_AUDIO alone (MainActivity.requestMicrophone),
 *    and the page's request is granted or denied by the answer.
 * Capacitor's own handling asks Android again on every request and denies unless every
 * permission in its list (RECORD_AUDIO and MODIFY_AUDIO_SETTINGS) comes back granted; Vivo
 * OriginOS / Funtouch (Vivo Pad among them) report that inconsistently, so the microphone
 * would stay blocked. Anything else (camera…) goes through Capacitor as usual.
 */
public class MicChromeClient extends BridgeWebChromeClient {

    private final Bridge bridge;
    private final MainActivity activity;

    public MicChromeClient(Bridge bridge, MainActivity activity) {
        super(bridge);
        this.bridge = bridge;
        this.activity = activity;
    }

    @Override
    public void onPermissionRequest(final PermissionRequest request) {
        List<String> wanted = Arrays.asList(request.getResources());
        boolean audio = wanted.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
        boolean video = wanted.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
        if (!audio || video) {
            super.onPermissionRequest(request);
            return;
        }
        boolean micAllowed =
            ContextCompat.checkSelfPermission(bridge.getContext(), Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        if (micAllowed) {
            grant(request);
            return;
        }
        activity.requestMicrophone((granted) -> {
            if (granted) grant(request);
            else activity.runOnUiThread(() -> {
                try {
                    request.deny();
                } catch (RuntimeException ignored) {
                    // The page went away meanwhile.
                }
            });
        });
    }

    /** Answered on the UI thread (WebView requires it); a request the page dropped meanwhile is ignored. */
    private void grant(PermissionRequest request) {
        activity.runOnUiThread(() -> {
            try {
                request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
            } catch (RuntimeException ignored) {
                // Already answered or gone.
            }
        });
    }
}
