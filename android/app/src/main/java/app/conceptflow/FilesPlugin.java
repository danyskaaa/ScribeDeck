package app.conceptflow;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Files in and out, through the system's own pickers (Storage Access Framework): no storage
 * permission is needed on any Android version, and the person chooses where.
 *
 * JS (see src/lib/files.ts):
 *   Files.saveAs({ uri, name, mime })  the "Save to…" picker; the file at `uri` (an export
 *                                      written to the app's cache) is copied to the place
 *                                      chosen → { saved }
 *   Files.pickFile()                   the "Open" picker → { name, text } or { cancelled }
 *   Files.takeOpened()                 a file opened with the app from elsewhere (see
 *                                      MainActivity), once → { name, text } / { error } / {}
 * MainActivity raises the window event "cfopenfile" when one arrives while the app is open.
 */
@CapacitorPlugin(name = "Files")
public class FilesPlugin extends Plugin {

    /** Project files bigger than this aren't read into memory (they'd be unusable anyway). */
    private static final long MAX_BYTES = 300L * 1024 * 1024;

    /** A file opened with the app (VIEW / SEND), until the web app takes it. */
    private static Uri opened;

    /** MainActivity: a file was opened with the app. */
    static void offer(Uri uri) {
        opened = uri;
    }

    @PluginMethod
    public void saveAs(PluginCall call) {
        String uri = call.getString("uri");
        String name = call.getString("name", "export");
        String mime = call.getString("mime", "application/octet-stream");
        if (uri == null) {
            call.reject("Nothing to save.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime);
        intent.putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(call, intent, "afterSave");
        } catch (RuntimeException e) {
            call.reject("This device has no file picker to save with. Use Share instead.");
        }
    }

    @ActivityCallback
    private void afterSave(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri target = result.getData() != null ? result.getData().getData() : null;
        if (result.getResultCode() != Activity.RESULT_OK || target == null) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            call.resolve(ret);
            return;
        }
        String source = call.getString("uri", "");
        new Thread(() -> {
            try (InputStream in = openSource(source); OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
                if (out == null) throw new IOException("The chosen place can't be written to.");
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                JSObject ret = new JSObject();
                ret.put("saved", true);
                call.resolve(ret);
            } catch (IOException | RuntimeException e) {
                call.reject("Couldn't save the file: " + e.getMessage());
            }
        }).start();
    }

    /** The export written by Filesystem: a file:// URI (or a plain path) in the app's cache. */
    private InputStream openSource(String source) throws IOException {
        Uri uri = Uri.parse(source);
        if ("content".equals(uri.getScheme())) {
            InputStream in = getContext().getContentResolver().openInputStream(uri);
            if (in == null) throw new IOException("The export is gone.");
            return in;
        }
        String path = "file".equals(uri.getScheme()) ? uri.getPath() : source;
        return new FileInputStream(new File(path));
    }

    @PluginMethod
    public void pickFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // Project files have no registered type: any file can be picked (it's checked when read).
        intent.setType("*/*");
        try {
            startActivityForResult(call, intent, "afterPick");
        } catch (RuntimeException e) {
            call.reject("This device has no file picker.");
        }
    }

    @ActivityCallback
    private void afterPick(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() != null ? result.getData().getData() : null;
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        new Thread(() -> {
            try {
                call.resolve(read(uri));
            } catch (IOException | RuntimeException e) {
                call.reject("Couldn't read that file: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void takeOpened(PluginCall call) {
        final Uri uri = opened;
        opened = null;
        if (uri == null) {
            call.resolve(new JSObject());
            return;
        }
        new Thread(() -> {
            try {
                call.resolve(read(uri));
            } catch (IOException | RuntimeException e) {
                JSObject ret = new JSObject();
                ret.put("error", "Couldn't open that file: " + e.getMessage());
                call.resolve(ret);
            }
        }).start();
    }

    /** A file's display name and its text (UTF-8). */
    private JSObject read(Uri uri) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        String name = displayName(uri);
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) throw new IOException("it can't be opened");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[64 * 1024];
            int n;
            long total = 0;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > MAX_BYTES) throw new IOException("it's too big");
                out.write(buf, 0, n);
            }
            JSObject ret = new JSObject();
            ret.put("name", name);
            ret.put("text", new String(out.toByteArray(), StandardCharsets.UTF_8));
            return ret;
        }
    }

    private String displayName(Uri uri) {
        if ("content".equals(uri.getScheme())) {
            try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
            } catch (RuntimeException ignored) {
                // Some providers don't answer: fall back to the path.
            }
        }
        String last = uri.getLastPathSegment();
        return last != null ? last : "Imported";
    }
}
