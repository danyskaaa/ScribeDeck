package app.conceptflow;

import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.hardware.input.InputManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.InputDevice;
import android.view.KeyEvent;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * The stylus signals that don't come as input events (see MainActivity for keys and buttons):
 *  - broadcasts: a few standard ones a pen or a Bluetooth HID device can cause, plus any action
 *    name the user adds in the stylus diagnostics (Android matches broadcast actions exactly, no
 *    wildcards, and vendors' own pen intents aren't published: so they're added by name once
 *    found, e.g. with `adb logcat`). Each one received is sent to the page as a
 *    "raw-hardware-signal" { source: 'broadcast', intentAction, keyCode?, scanCode?, extras }.
 *    Some (MEDIA_BUTTON; Bluetooth ones without the Bluetooth permission) are only ever
 *    delivered to system apps or the media session: listening costs nothing, but may get nothing;
 *  - input devices added, removed or changed (a pencil connecting): { source: 'device' }, and
 *    the page's device description is sent again.
 *
 * JS: StylusBridge.getBroadcastActions() → { defaults, custom };
 *     StylusBridge.setBroadcastActions({ actions }) → the same (custom ones kept on the device).
 */
@CapacitorPlugin(name = "StylusBridge")
public class StylusBridgePlugin extends Plugin {

    private static final String PREFS = "stylus-bridge";
    private static final String KEY_ACTIONS = "broadcast-actions";

    /** Broadcasts listened for out of the box. */
    static final String[] DEFAULT_ACTIONS = {
        Intent.ACTION_MEDIA_BUTTON,
        "android.bluetooth.input.profile.action.CONNECTION_STATE_CHANGED",
        BluetoothDevice.ACTION_ACL_CONNECTED,
        BluetoothDevice.ACTION_ACL_DISCONNECTED,
        "com.samsung.pen.INSERT",
    };

    private BroadcastReceiver receiver;
    private InputManager inputManager;
    private final InputManager.InputDeviceListener deviceListener = new InputManager.InputDeviceListener() {
        @Override
        public void onInputDeviceAdded(int id) {
            deviceChanged("added", id);
        }

        @Override
        public void onInputDeviceRemoved(int id) {
            deviceChanged("removed", id);
        }

        @Override
        public void onInputDeviceChanged(int id) {
            deviceChanged("changed", id);
        }
    };

    @Override
    public void load() {
        listen();
        inputManager = (InputManager) getContext().getSystemService(Context.INPUT_SERVICE);
        if (inputManager != null) inputManager.registerInputDeviceListener(deviceListener, new Handler(Looper.getMainLooper()));
    }

    @Override
    protected void handleOnDestroy() {
        stopListening();
        if (inputManager != null) inputManager.unregisterInputDeviceListener(deviceListener);
    }

    @PluginMethod
    public void getBroadcastActions(PluginCall call) {
        call.resolve(describe());
    }

    @PluginMethod
    public void setBroadcastActions(PluginCall call) {
        JSArray arr = call.getArray("actions", new JSArray());
        Set<String> actions = new LinkedHashSet<>();
        try {
            for (int i = 0; i < arr.length(); i++) {
                String a = arr.getString(i).trim();
                if (!a.isEmpty() && a.length() <= 200) actions.add(a);
            }
        } catch (JSONException e) {
            call.reject("actions must be a list of strings");
            return;
        }
        prefs().edit().putStringSet(KEY_ACTIONS, actions).apply();
        listen();
        call.resolve(describe());
    }

    private JSObject describe() {
        JSObject r = new JSObject();
        JSArray defaults = new JSArray();
        for (String a : DEFAULT_ACTIONS) defaults.put(a);
        JSArray custom = new JSArray();
        for (String a : customActions()) custom.put(a);
        r.put("defaults", defaults);
        r.put("custom", custom);
        return r;
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private List<String> customActions() {
        return new ArrayList<>(prefs().getStringSet(KEY_ACTIONS, new LinkedHashSet<>()));
    }

    /** (Re-)register the receiver for the default actions and the user's. */
    private void listen() {
        stopListening();
        IntentFilter filter = new IntentFilter();
        for (String a : DEFAULT_ACTIONS) filter.addAction(a);
        for (String a : customActions()) filter.addAction(a);
        filter.setPriority(IntentFilter.SYSTEM_HIGH_PRIORITY - 1);
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                received(intent);
            }
        };
        try {
            // Exported: these come from the system and other apps (vendor pen services).
            ContextCompat.registerReceiver(getContext(), receiver, filter, ContextCompat.RECEIVER_EXPORTED);
        } catch (RuntimeException e) {
            receiver = null;
        }
    }

    private void stopListening() {
        if (receiver == null) return;
        try {
            getContext().unregisterReceiver(receiver);
        } catch (RuntimeException ignored) {
            // not registered
        }
        receiver = null;
    }

    private void received(Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        MainActivity activity = getActivity() instanceof MainActivity ? (MainActivity) getActivity() : null;
        if (activity == null) return;
        KeyEvent key = null;
        try {
            Object extra = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
            if (extra instanceof KeyEvent) key = (KeyEvent) extra;
        } catch (RuntimeException ignored) {
            // unreadable extras
        }
        String detail = String.format(Locale.US,
            "{source:'broadcast',intentAction:%s,keyCode:%d,code:%d,scanCode:%d,action:'%s',extras:%s}",
            MainActivity.jsString(intent.getAction()),
            key == null ? -1 : key.getKeyCode(), key == null ? -1 : key.getKeyCode(), key == null ? 0 : key.getScanCode(),
            key == null ? "received" : key.getAction() == KeyEvent.ACTION_DOWN ? "down" : "up",
            MainActivity.jsString(extrasOf(intent.getExtras())));
        activity.runOnUiThread(() -> activity.sendSignal(detail, ""));
    }

    /** A broadcast's extras as short text (key=value, …). */
    private static String extrasOf(Bundle b) {
        if (b == null) return "";
        StringBuilder s = new StringBuilder();
        try {
            for (String k : b.keySet()) {
                if (s.length() > 0) s.append(", ");
                Object v = b.get(k);
                s.append(k).append('=').append(v);
                if (s.length() > 300) break;
            }
        } catch (RuntimeException e) {
            s.append("(unreadable)");
        }
        return s.length() > 300 ? s.substring(0, 300) + "…" : s.toString();
    }

    private void deviceChanged(String what, int id) {
        MainActivity activity = getActivity() instanceof MainActivity ? (MainActivity) getActivity() : null;
        if (activity == null) return;
        InputDevice d = InputDevice.getDevice(id);
        String detail = String.format(Locale.US, "{source:'device',action:'%s',code:%d,deviceName:%s,deviceSources:%d}",
            what, id, MainActivity.jsString(d == null ? "" : d.getName()), d == null ? 0 : d.getSources());
        activity.sendSignal(detail, "");
        activity.pushStylusDeviceToWeb();
    }
}
