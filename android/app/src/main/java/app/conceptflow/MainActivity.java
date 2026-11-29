package app.conceptflow;

import android.Manifest;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.graphics.Insets;
import androidx.core.util.Consumer;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * ScribeDeck shell:
 *  - Immersive full screen: status and navigation bars are hidden. A swipe from the edge
 *    shows them briefly over the canvas.
 *  - Edge-to-edge into display cutouts (notches / punch holes).
 *  - Cutout, visible system-bar and keyboard (IME) insets are sent to the web app as the CSS
 *    variables --native-inset-{top,right,bottom,left}, because Android WebView often reports
 *    env(safe-area-inset-*) as 0. index.css uses the larger of the two.
 *  - WebView tuned for a canvas: no overscroll glow/bounce, no page zoom, system font scaling ignored.
 *  - Handwriting recognition plugin (ML Kit, on-device): see HandwritingPlugin.
 *  - Voice input plugin (Android speech recognition): see SpeechPlugin. The page's own
 *    microphone requests are answered by MicChromeClient (asking for RECORD_AUDIO here when
 *    the app doesn't have it yet).
 *  - Files: exports saved through the system picker, project files picked or opened with the
 *    app from elsewhere (see FilesPlugin; intents are taken here).
 *  - Raw hardware signals (every key, pen and mouse buttons, other HID motion, OEM / Bluetooth
 *    broadcasts, input devices coming and going) are sent to the web app right away as the
 *    window event "raw-hardware-signal" (a tap / squeeze also as "native-stylus-gesture"); its
 *    stylus shortcuts (src/canvas/stylus.ts) show, bind and run them. See sendKey and
 *    StylusBridgePlugin. The device and its styluses are described once the page loads
 *    ("stylus-device-info"), for its stylus profile.
 */
public class MainActivity extends BridgeActivity {

    private Insets lastInsets = Insets.NONE;

    /** Asks Android for the microphone (for the page's own requests, see MicChromeClient). */
    private ActivityResultLauncher<String> micLauncher;
    /** Who's waiting for the answer (one request at a time; later ones join it). */
    private final List<Consumer<Boolean>> micWaiting = new ArrayList<>();

    /** Ask for the microphone permission (RECORD_AUDIO alone); `done` gets whether it was granted. */
    public void requestMicrophone(Consumer<Boolean> done) {
        runOnUiThread(() -> {
            if (micLauncher == null) {
                done.accept(false);
                return;
            }
            micWaiting.add(done);
            if (micWaiting.size() > 1) return; // already asking
            try {
                micLauncher.launch(Manifest.permission.RECORD_AUDIO);
            } catch (RuntimeException e) {
                answerMicrophone(false);
            }
        });
    }

    private void answerMicrophone(boolean granted) {
        List<Consumer<Boolean>> waiting = new ArrayList<>(micWaiting);
        micWaiting.clear();
        for (Consumer<Boolean> c : waiting) c.accept(granted);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // App plugins must be registered before the bridge starts.
        registerPlugin(HandwritingPlugin.class);
        registerPlugin(SpeechPlugin.class);
        registerPlugin(FilesPlugin.class);
        registerPlugin(StylusBridgePlugin.class);
        super.onCreate(savedInstanceState);
        // Started by opening a project file with the app.
        takeFileFrom(getIntent());
        // Must be registered while the activity is being created.
        micLauncher = registerForActivityResult(new ActivityResultContracts.RequestPermission(), this::answerMicrophone);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        Bridge bridge = getBridge();
        if (bridge == null) return; // no WebView available on this device
        WebView webView = bridge.getWebView();
        // Microphone requests from the page are granted once the app may use the microphone.
        webView.setWebChromeClient(new MicChromeClient(bridge, this));

        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        WebSettings settings = webView.getSettings();
        settings.setTextZoom(100);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        ViewCompat.setOnApplyWindowInsetsListener(webView, (view, insets) -> {
            // Hidden bars report 0; transient (swiped-in) bars overlay without changing insets.
            lastInsets = insets.getInsets(
                WindowInsetsCompat.Type.displayCutout()
                    | WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.ime()
            );
            pushInsetsToWeb();
            return insets;
        });

        // The WebView's own hooks too (a second path for keys and generic motion; the Activity
        // normally sees them first, and each event is sent once).
        webView.setOnKeyListener((v, keyCode, ev) -> {
            sendKey(ev, "webview");
            return false;
        });
        webView.setOnGenericMotionListener((v, ev) -> {
            onGenericMotion(ev, "webview");
            return false;
        });

        // The page may load after the first insets pass, so send them again once it has loaded.
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView view) {
                pushInsetsToWeb();
                pushStylusDeviceToWeb();
            }
        });

        hideSystemBars();
    }

    // Android's stylus key codes (KeyEvent.KEYCODE_STYLUS_BUTTON_*, API 34; the values are fixed).
    private static final int KEY_STYLUS_PRIMARY = 211;
    private static final int KEY_STYLUS_SECONDARY = 212;
    private static final int KEY_STYLUS_TERTIARY = 213;
    private static final int KEY_STYLUS_TAIL = 214;
    /** Pen buttons whose press is a signal (the MotionEvent button bits). */
    private static final int PEN_BUTTONS = MotionEvent.BUTTON_STYLUS_PRIMARY | MotionEvent.BUTTON_STYLUS_SECONDARY
        | MotionEvent.BUTTON_SECONDARY | MotionEvent.BUTTON_TERTIARY | MotionEvent.BUTTON_BACK | MotionEvent.BUTTON_FORWARD;
    /** The pen's buttons as last seen (hovering or touching), to see one go down. */
    private int penButtons = 0;
    /** The last key event sent (one event can pass several of our hooks: sent once). */
    private KeyEvent lastKey;
    private MotionEvent lastMotion;
    private long lastOtherMotionAt = 0;

    /*
     * Raw hardware signals, every one sent to the page as the window event "raw-hardware-signal"
     * ({ source, path, keyCode, scanCode, action, deviceName, deviceSources, metaState,
     * buttonState, button, type }), where the page's stylus shortcuts (src/canvas/stylus.ts)
     * show, bind and run them; a recognised tap / squeeze also as "native-stylus-gesture".
     *  - Keys, unfiltered: every key going down or up (stylus keys, F-keys, BUTTON_*, ASSIST,
     *    CAMERA, MEDIA_*, DPAD_*, unnamed ones with only a scan code…), from the Activity (it
     *    sees each key before the WebView), the WebView's own key listener and the unhandled-key
     *    fallbacks. Only the stylus keys 211–214 are kept from the WebView; the rest go on as usual.
     *  - Pen and mouse buttons: a press or release (ACTION_BUTTON_PRESS / RELEASE), or a pen
     *    button bit appearing while it hovers or touches (Wacom EMR S Pens report their button
     *    only so on some firmware).
     *  - Other generic motion (a joystick- or trackball-like HID device), at most every 100 ms.
     *  - Broadcasts (OEM / Bluetooth intents) and input devices coming and going: StylusBridgePlugin.
     */
    @Override
    public boolean dispatchKeyEvent(KeyEvent ev) {
        sendKey(ev, "activity");
        int code = ev.getKeyCode();
        if (code >= KEY_STYLUS_PRIMARY && code <= KEY_STYLUS_TAIL) return true;
        return super.dispatchKeyEvent(ev);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent ev) {
        sendKey(ev, "onKeyDown");
        return super.onKeyDown(keyCode, ev);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent ev) {
        sendKey(ev, "onKeyUp");
        return super.onKeyUp(keyCode, ev);
    }

    private void sendKey(KeyEvent ev, String path) {
        if (ev == null || ev == lastKey) return;
        if (lastKey != null && lastKey.getEventTime() == ev.getEventTime() && lastKey.getKeyCode() == ev.getKeyCode()
            && lastKey.getScanCode() == ev.getScanCode() && lastKey.getAction() == ev.getAction()) return;
        lastKey = ev;
        int code = ev.getKeyCode();
        String action = ev.getAction() == KeyEvent.ACTION_DOWN ? "down" : ev.getAction() == KeyEvent.ACTION_UP ? "up" : "multiple";
        String type = code == KEY_STYLUS_PRIMARY ? "squeeze"
            : code == KEY_STYLUS_SECONDARY || code == KEY_STYLUS_TAIL ? "tap"
            : code == KEY_STYLUS_TERTIARY ? "tertiary" : "key";
        InputDevice d = ev.getDevice();
        sendSignal(String.format(Locale.US,
            "{source:'key',path:'%s',keyCode:%d,code:%d,scanCode:%d,action:'%s',repeat:%d,metaState:%d,deviceName:%s,deviceSources:%d,type:'%s',event:%s}",
            path, code, code, ev.getScanCode(), action, ev.getRepeatCount(), ev.getMetaState(),
            jsString(d == null ? "" : d.getName()), d == null ? 0 : d.getSources(), type,
            jsString(KeyEvent.keyCodeToString(code))), type);
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent ev) {
        onGenericMotion(ev, "activity");
        return super.dispatchGenericMotionEvent(ev);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        // The pen touching: its button pressed while it draws (or as it lands).
        if (isPen(ev)) watchButtons(ev, "touch", MotionEvent.actionToString(ev.getActionMasked()));
        return super.dispatchTouchEvent(ev);
    }

    private void onGenericMotion(MotionEvent ev, String path) {
        if (ev == null || ev == lastMotion) return;
        lastMotion = ev;
        int action = ev.getActionMasked();
        if (action == MotionEvent.ACTION_BUTTON_PRESS || action == MotionEvent.ACTION_BUTTON_RELEASE) {
            // Any tool: a pen, or a mouse-like device a pen may pretend to be.
            int button = ev.getActionButton();
            boolean press = action == MotionEvent.ACTION_BUTTON_PRESS;
            if (isPen(ev)) penButtons = press ? penButtons | button : ev.getButtonState();
            if (button != 0) sendButton(ev, button, isPen(ev) ? "motion" : "pointer-device", press ? "press" : "release", path);
            return;
        }
        if (isPen(ev)) {
            if (action == MotionEvent.ACTION_HOVER_ENTER || action == MotionEvent.ACTION_HOVER_MOVE) watchButtons(ev, "motion", "ACTION_HOVER_MOVE");
            else if (action == MotionEvent.ACTION_HOVER_EXIT) penButtons = ev.getButtonState();
            return;
        }
        // Not a pointer at all (joystick, trackball, a vendor HID): reported, at most every 100 ms.
        if (!ev.isFromSource(InputDevice.SOURCE_CLASS_POINTER) && ev.getEventTime() - lastOtherMotionAt > 100) {
            lastOtherMotionAt = ev.getEventTime();
            InputDevice d = ev.getDevice();
            sendSignal(String.format(Locale.US,
                "{source:'motion-other',path:'%s',action:%s,code:%d,buttonState:%d,deviceName:%s,deviceSources:%d}",
                path, jsString(MotionEvent.actionToString(action)), ev.getSource(), ev.getButtonState(),
                jsString(d == null ? "" : d.getName()), d == null ? 0 : d.getSources()), "");
        }
    }

    private static boolean isPen(MotionEvent ev) {
        int tool = ev.getToolType(ev.getActionIndex());
        return tool == MotionEvent.TOOL_TYPE_STYLUS || tool == MotionEvent.TOOL_TYPE_ERASER;
    }

    /** Pen buttons that went down since the last event (each sent once). */
    private void watchButtons(MotionEvent ev, String source, String event) {
        int now = ev.getButtonState();
        int pressed = now & ~penButtons & PEN_BUTTONS;
        penButtons = now;
        for (int bit = 1; bit != 0 && bit <= pressed; bit <<= 1) {
            if ((pressed & bit) != 0) sendButton(ev, bit, source, "press", event);
        }
    }

    private void sendButton(MotionEvent ev, int button, String source, String action, String path) {
        String type = !action.equals("press") ? "release"
            : button == MotionEvent.BUTTON_STYLUS_PRIMARY || button == MotionEvent.BUTTON_SECONDARY ? "squeeze"
            : button == MotionEvent.BUTTON_STYLUS_SECONDARY ? "tap" : "button";
        InputDevice d = ev.getDevice();
        sendSignal(String.format(Locale.US,
            "{source:'%s',path:%s,code:%d,button:%d,buttonState:%d,action:'%s',tool:%d,deviceName:%s,deviceSources:%d,type:'%s'}",
            source, jsString(path), button, button, ev.getButtonState(), action, ev.getToolType(ev.getActionIndex()),
            jsString(d == null ? "" : d.getName()), d == null ? 0 : d.getSources(), type), type);
    }

    /** Hand a raw signal (a JS object literal) to the web app now. */
    void sendSignal(String detail, String type) {
        Bridge bridge = getBridge();
        if (bridge == null || bridge.getWebView() == null) return;
        String js = "(function(d){window.dispatchEvent(new CustomEvent('raw-hardware-signal',{detail:d}));"
            + (type.equals("tap") || type.equals("squeeze") ? "window.dispatchEvent(new CustomEvent('native-stylus-gesture',{detail:d}));" : "")
            + "})(" + detail + ")";
        final WebView webView = bridge.getWebView();
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) webView.evaluateJavascript(js, null);
        else webView.post(() -> webView.evaluateJavascript(js, null));
    }

    /**
     * The device and its styluses, for the page's stylus profile (Wacom EMR S Pen, an active
     * pencil, none): window.cfStylusDevice, and the event "stylus-device-info".
     */
    void pushStylusDeviceToWeb() {
        Bridge bridge = getBridge();
        if (bridge == null || bridge.getWebView() == null) return;
        StringBuilder pens = new StringBuilder();
        for (int id : InputDevice.getDeviceIds()) {
            InputDevice d = InputDevice.getDevice(id);
            if (d == null || !(d.supportsSource(InputDevice.SOURCE_STYLUS) || d.supportsSource(InputDevice.SOURCE_BLUETOOTH_STYLUS))) continue;
            boolean external = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && d.isExternal();
            if (pens.length() > 0) pens.append(',');
            pens.append(String.format(Locale.US, "{name:%s,vendorId:%d,productId:%d,bluetooth:%b,external:%b}",
                jsString(d.getName()), d.getVendorId(), d.getProductId(), d.supportsSource(InputDevice.SOURCE_BLUETOOTH_STYLUS), external));
        }
        String info = String.format(Locale.US, "{manufacturer:%s,brand:%s,model:%s,sdk:%d,styluses:[%s]}",
            jsString(Build.MANUFACTURER), jsString(Build.BRAND), jsString(Build.MODEL), Build.VERSION.SDK_INT, pens);
        final WebView webView = bridge.getWebView();
        final String js = "(function(i){window.cfStylusDevice=i;window.dispatchEvent(new CustomEvent('stylus-device-info',{detail:i}));})(" + info + ")";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    /** A Java string as a JavaScript string literal. */
    static String jsString(String s) {
        if (s == null) return "''";
        StringBuilder b = new StringBuilder("'");
        for (char c : s.toCharArray()) {
            if (c == '\'' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20 || c > 0x7e) b.append(String.format(Locale.US, "\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('\'').toString();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // A project file opened with the app while it's running: the web app takes it now.
        if (takeFileFrom(intent)) {
            Bridge bridge = getBridge();
            if (bridge != null) bridge.triggerWindowJSEvent("cfopenfile");
        }
    }

    /** A file opened with the app ("Open with", or shared to it): handed to FilesPlugin. */
    private boolean takeFileFrom(Intent intent) {
        if (intent == null) return false;
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) uri = intent.getData();
        else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Object extra = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (extra instanceof Uri) uri = (Uri) extra;
        }
        if (uri == null) return false;
        FilesPlugin.offer(uri);
        // Handled: a later restart (rotation…) mustn't open it again.
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
        intent.removeExtra(Intent.EXTRA_STREAM);
        return true;
    }

    @Override
    public void onResume() {
        super.onResume();
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    private void hideSystemBars() {
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }

    private void pushInsetsToWeb() {
        Bridge bridge = getBridge();
        if (bridge == null || bridge.getWebView() == null) return;
        final WebView webView = bridge.getWebView();
        float density = getResources().getDisplayMetrics().density;
        final String js = String.format(
            Locale.US,
            "(function(s){" +
                "s.setProperty('--native-inset-top','%.2fpx');" +
                "s.setProperty('--native-inset-right','%.2fpx');" +
                "s.setProperty('--native-inset-bottom','%.2fpx');" +
                "s.setProperty('--native-inset-left','%.2fpx');" +
                "})(document.documentElement.style)",
            lastInsets.top / density,
            lastInsets.right / density,
            lastInsets.bottom / density,
            lastInsets.left / density
        );
        webView.post(() -> webView.evaluateJavascript(js, null));
    }
}
