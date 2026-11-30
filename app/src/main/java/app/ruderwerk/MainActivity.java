package app.ruderwerk;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.VibratorManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.InsertRecordsResponse;
import android.health.connect.datatypes.ActiveCaloriesBurnedRecord;
import android.health.connect.datatypes.DistanceRecord;
import android.health.connect.datatypes.ExerciseSessionRecord;
import android.health.connect.datatypes.ExerciseSessionType;
import android.health.connect.datatypes.HeartRateRecord;
import android.health.connect.datatypes.Metadata;
import android.health.connect.datatypes.Record;
import android.health.connect.datatypes.units.Energy;
import android.health.connect.datatypes.units.Length;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.OutcomeReceiver;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class MainActivity extends Activity {
    private static final int REQ_PERM = 21, REQ_BT = 22, REQ_IMPORT = 23, REQ_HC = 24;
    private static final String[] HC_PERMS = {"android.permission.health.WRITE_EXERCISE", "android.permission.health.WRITE_DISTANCE",
            "android.permission.health.WRITE_ACTIVE_CALORIES_BURNED", "android.permission.health.WRITE_HEART_RATE"};
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private final List<String[]> ttsPending = new ArrayList<>();
    private AudioFocusRequest focusReq;
    private int uttId = 0;
    private WebView web;
    private final Handler h = new Handler(Looper.getMainLooper());
    private boolean ready = false;
    private Ble ble;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        ble = new Ble(this, (fn, arg) -> js("window." + fn + "&&" + fn + "(" + arg + ")"));
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (u.startsWith("file:")) return false;
                openUrlNow(u);
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                ready = true;
                pushInsets(v.getRootWindowInsets());
                openFrom(getIntent());
            }
        });
        web.addJavascriptInterface(new Bridge(), "N");
        web.setOnApplyWindowInsetsListener((v, ins) -> { pushInsets(ins); return ins; });
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, new OnBackInvokedCallback() {
                        @Override public void onBackInvoked() { handleBack(); }
                    });
        }
    }

    private void openFrom(Intent i) {
        if (i == null) return;
        String o = i.getStringExtra("open");
        if (o != null) { i.removeExtra("open"); js("window.onOpen&&onOpen(" + q(o) + ")"); }
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (ready) openFrom(i);
    }

    private void pushInsets(WindowInsets ins) {
        if (ins == null || !ready) return;
        float d = getResources().getDisplayMetrics().density;
        android.graphics.Insets i = ins.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
        android.graphics.Insets ime = ins.getInsets(WindowInsets.Type.ime());
        int top = i.top, bot = Math.max(i.bottom, ime.bottom);
        js("var r=document.documentElement.style;r.setProperty('--sat','" + Math.round(top / d) + "px');"
                + "r.setProperty('--sab','" + Math.round(bot / d) + "px');"
                + "r.setProperty('--sal','" + Math.round(i.left / d) + "px');"
                + "r.setProperty('--sar','" + Math.round(i.right / d) + "px')");
    }

    private void js(final String code) {
        h.post(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    private static String q(String s) { return JSONObject.quote(s == null ? "" : s); }

    private void handleBack() {
        web.evaluateJavascript("window.onBack?onBack():false", v -> { if (!"true".equals(v)) moveTaskToBack(true); });
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() { handleBack(); }

    @Override
    protected void onResume() {
        super.onResume();
        if (ready) js("window.onResume&&onResume()");
    }

    @Override
    protected void onDestroy() {
        if (ble != null) ble.closeAll();
        if (tts != null) { try { tts.shutdown(); } catch (Exception ignored) {} }
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] p, int[] r) {
        super.onRequestPermissionsResult(req, p, r);
        js("window.onPerm&&onPerm()");
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_BT) js("window.onPerm&&onPerm()");
        if (req == REQ_IMPORT && res == RESULT_OK && data != null && data.getData() != null) {
            try (InputStream in = getContentResolver().openInputStream(data.getData());
                 BufferedReader br = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line).append('\n');
                js("window.onImport&&onImport(" + q(sb.toString()) + ")");
            } catch (Exception e) {
                js("window.onToast&&onToast(" + q("Datei konnte nicht gelesen werden") + ")");
            }
        }
    }

    private void openUrlNow(String u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
    }

    private boolean has(String p) { return checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED; }

    private File store() { return new File(getFilesDir(), "sessions.json"); }

    // ------------------------------------------------------------------ Sprachausgabe
    private void ttsInit() {
        if (tts != null) return;
        AudioManager am = getSystemService(AudioManager.class);
        AudioAttributes aa = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
        focusReq = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(aa).build();
        tts = new TextToSpeech(this, st -> {
            if (st != TextToSpeech.SUCCESS) return;
            try { tts.setLanguage(Locale.GERMANY); } catch (Exception ignored) {}
            tts.setAudioAttributes(aa);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { try { am.requestAudioFocus(focusReq); } catch (Exception ignored) {} }
                @Override public void onDone(String id) { if (!tts.isSpeaking()) try { am.abandonAudioFocusRequest(focusReq); } catch (Exception ignored) {} }
                @Override public void onError(String id) { try { am.abandonAudioFocusRequest(focusReq); } catch (Exception ignored) {} }
            });
            ttsReady = true;
            for (String[] p : ttsPending) speakNow(p[0], "1".equals(p[1]));
            ttsPending.clear();
        });
    }

    private void speakNow(String text, boolean flush) {
        if (!ttsReady) { ttsInit(); ttsPending.add(new String[]{text, flush ? "1" : "0"}); return; }
        tts.speak(text, flush ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, "rw" + (uttId++));
    }

    // ------------------------------------------------------------------ Health Connect (Samsung Health)
    private HealthConnectManager hcm() {
        if (Build.VERSION.SDK_INT < 34) return null;
        try { return getSystemService(HealthConnectManager.class); } catch (Throwable t) { return null; }
    }

    private boolean hcAllowed() {
        for (String p : HC_PERMS) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        return true;
    }

    private Metadata hcMeta(String id) {
        return new Metadata.Builder().setClientRecordId(id).setRecordingMethod(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED).build();
    }

    private void hcWriteNow(String json) {
        String sid = "";
        try {
            JSONObject o = new JSONObject(json);
            sid = o.getString("id");
            final String id = sid;
            HealthConnectManager m = hcm();
            if (m == null) throw new IllegalStateException("Health Connect nicht verfügbar");
            Instant st = Instant.ofEpochMilli(o.getLong("start"));
            Instant en = st.plusSeconds(Math.max(30, o.getLong("dur")));
            List<Record> recs = new ArrayList<>();
            recs.add(new ExerciseSessionRecord.Builder(hcMeta(id + "-ex"), st, en, ExerciseSessionType.EXERCISE_SESSION_TYPE_ROWING_MACHINE)
                    .setTitle(o.optString("title", "Rudern")).setNotes(o.optString("notes", "")).build());
            double dist = o.optDouble("dist", 0), kcal = o.optDouble("kcal", 0);
            if (dist > 0) recs.add(new DistanceRecord.Builder(hcMeta(id + "-d"), st, en, Length.fromMeters(dist)).build());
            if (kcal > 0) recs.add(new ActiveCaloriesBurnedRecord.Builder(hcMeta(id + "-k"), st, en, Energy.fromCalories(kcal * 1000.0)).build());
            JSONArray hr = o.optJSONArray("hr");
            if (hr != null && hr.length() > 0) {
                List<HeartRateRecord.HeartRateSample> l = new ArrayList<>();
                for (int i = 0; i < hr.length(); i++) {
                    JSONArray x = hr.getJSONArray(i);
                    Instant t = st.plusSeconds(x.getLong(0));
                    long bpm = x.getLong(1);
                    if (!t.isAfter(en) && bpm > 20 && bpm < 300) l.add(new HeartRateRecord.HeartRateSample(bpm, t));
                }
                if (!l.isEmpty()) recs.add(new HeartRateRecord.Builder(hcMeta(id + "-hr"), st, en, l).build());
            }
            m.insertRecords(recs, getMainExecutor(), new OutcomeReceiver<InsertRecordsResponse, HealthConnectException>() {
                @Override public void onResult(InsertRecordsResponse r) { js("window.onHc&&onHc(" + q(id) + ",true,'')"); }
                @Override public void onError(HealthConnectException e) { js("window.onHc&&onHc(" + q(id) + ",false," + q(String.valueOf(e.getMessage())) + ")"); }
            });
        } catch (Throwable e) {
            js("window.onHc&&onHc(" + q(sid) + ",false," + q(String.valueOf(e.getMessage())) + ")");
        }
    }

    // ------------------------------------------------------------------ Bridge
    private class Bridge {
        @JavascriptInterface public String version() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "?"; }
        }

        @JavascriptInterface public String deviceInfo() {
            return "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ") · " + Build.MANUFACTURER + " " + Build.MODEL;
        }

        @JavascriptInterface public String updatedTo() {
            String v = getSharedPreferences("ruderwerk", MODE_PRIVATE).getString("updatedTo", "");
            getSharedPreferences("ruderwerk", MODE_PRIVATE).edit().remove("updatedTo").apply();
            return v;
        }

        // ---- Berechtigungen & Bluetooth
        @JavascriptInterface public boolean permsOk() {
            return has(Manifest.permission.BLUETOOTH_SCAN) && has(Manifest.permission.BLUETOOTH_CONNECT);
        }

        @JavascriptInterface public boolean notifOk() {
            return Build.VERSION.SDK_INT < 33 || has(Manifest.permission.POST_NOTIFICATIONS);
        }

        @JavascriptInterface public void requestPerms() {
            h.post(() -> {
                if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{Manifest.permission.BLUETOOTH_SCAN,
                        Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.POST_NOTIFICATIONS}, REQ_PERM);
                else requestPermissions(new String[]{Manifest.permission.BLUETOOTH_SCAN,
                        Manifest.permission.BLUETOOTH_CONNECT}, REQ_PERM);
            });
        }

        @JavascriptInterface public void openAppInfo() {
            try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
        }

        @JavascriptInterface public String btState() { return ble.state(); }

        @SuppressLint("MissingPermission")
        @JavascriptInterface public void enableBt() {
            h.post(() -> {
                try { startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), REQ_BT); }
                catch (Exception e) { try { startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); } catch (Exception ignored) {} }
            });
        }

        @JavascriptInterface public void startScan() { h.post(() -> ble.startScan()); }
        @JavascriptInterface public void stopScan() { h.post(() -> ble.stopScan()); }
        @JavascriptInterface public void connect(String addr, String role, String name) { h.post(() -> ble.connect(addr, role, name)); }
        @JavascriptInterface public void disconnect(String role) { h.post(() -> ble.disconnect(role)); }

        // ---- Ausrichtung: auto | portrait | landscape
        @JavascriptInterface public void setOrientation(String o) {
            h.post(() -> setRequestedOrientation("portrait".equals(o) ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT
                    : "landscape".equals(o) ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE
                    : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_USER));
        }

        // ---- Uhr: Live-Werte anzeigen
        @JavascriptInterface public void watchSend(String text) { h.post(() -> ble.watch(text)); }

        // ---- Erinnerungen & Wochenrückblick
        @JavascriptInterface public void setReminders(String json) {
            try {
                JSONObject o = new JSONObject(json);
                Reminders.prefs(MainActivity.this).edit()
                        .putBoolean("trainOn", o.optBoolean("trainOn")).putInt("days", o.optInt("days"))
                        .putInt("min", o.optInt("min", 1080)).putString("text", o.optString("text"))
                        .putBoolean("reviewOn", o.optBoolean("reviewOn", true)).putInt("weekGoal", o.optInt("weekGoal")).apply();
                Reminders.schedule(MainActivity.this);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface public void testReview() { Reminders.review(MainActivity.this); }

        // ---- Sprachansagen
        @JavascriptInterface public void speak(String text, boolean flush) { h.post(() -> speakNow(text, flush)); }

        // ---- Health Connect / Samsung Health
        @JavascriptInterface public String hcState() {
            if (hcm() == null) return "none";
            return hcAllowed() ? "ok" : "noperm";
        }

        @JavascriptInterface public void hcRequest() { h.post(() -> requestPermissions(HC_PERMS, REQ_HC)); }

        @JavascriptInterface public void hcWrite(String json) { h.post(() -> { if (Build.VERSION.SDK_INT >= 34) hcWriteNow(json); }); }

        // ---- Bildschirm, Vibration
        @JavascriptInterface public void keepScreen(boolean on) {
            h.post(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface public void vibrate(int ms) {
            try {
                VibratorManager vm = getSystemService(VibratorManager.class);
                vm.getDefaultVibrator().vibrate(VibrationEffect.createOneShot(Math.max(10, ms), VibrationEffect.DEFAULT_AMPLITUDE));
            } catch (Exception ignored) {}
        }

        // ---- Daten
        @JavascriptInterface public String loadSessions() {
            try { return new String(Files.readAllBytes(store().toPath()), StandardCharsets.UTF_8); } catch (Exception e) { return "[]"; }
        }

        @JavascriptInterface public boolean saveSessions(String json) {
            try {
                File tmp = new File(getFilesDir(), "sessions.tmp");
                try (OutputStream o = new FileOutputStream(tmp)) { o.write(json.getBytes(StandardCharsets.UTF_8)); }
                return tmp.renameTo(store());
            } catch (Exception e) { return false; }
        }

        /** Speichert eine Datei in Downloads/RuderWerk und gibt den Pfad zurück ("" bei Fehler). */
        @JavascriptInterface public String saveDownload(String name, String text) {
            try {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                cv.put(MediaStore.MediaColumns.MIME_TYPE, name.endsWith(".txt") ? "text/plain" : "text/csv");
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/RuderWerk");
                ContentResolver cr = getContentResolver();
                Uri u = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (u == null) return "";
                try (OutputStream o = cr.openOutputStream(u)) {
                    o.write(new byte[]{(byte) 0xEF, (byte) 0xBB, (byte) 0xBF}); // UTF-8 BOM für Excel
                    o.write(text.getBytes(StandardCharsets.UTF_8));
                }
                return "Download/RuderWerk/" + name;
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface public void pickImport() {
            h.post(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"text/csv", "text/comma-separated-values", "text/plain", "application/vnd.ms-excel"});
                try { startActivityForResult(i, REQ_IMPORT); } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface public void share(String title, String text) {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_SUBJECT, title);
            i.putExtra(Intent.EXTRA_TEXT, text);
            startActivity(Intent.createChooser(i, title));
        }

        /** Legt ein PNG unter Bilder/RuderWerk ab und gibt die Uri zurück (null bei Fehler). */
        private Uri storeImage(String name, String b64) {
            try {
                byte[] data = Base64.decode(b64, Base64.DEFAULT);
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                cv.put(MediaStore.MediaColumns.MIME_TYPE, "image/png");
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/RuderWerk");
                ContentResolver cr = getContentResolver();
                Uri u = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                if (u == null) return null;
                try (OutputStream o = cr.openOutputStream(u)) { o.write(data); }
                return u;
            } catch (Exception e) { return null; }
        }

        @JavascriptInterface public String saveImage(String name, String b64) {
            return storeImage(name, b64) != null ? "Bilder/RuderWerk" : "";
        }

        @JavascriptInterface public void shareImage(String name, String b64, String title) {
            final Uri u = storeImage(name, b64);
            if (u == null) return;
            h.post(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("image/png");
                i.putExtra(Intent.EXTRA_STREAM, u);
                i.putExtra(Intent.EXTRA_TEXT, title);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try { startActivity(Intent.createChooser(i, title)); } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface public void openUrl(String u) { openUrlNow(u); }

        // ---- Updates
        @JavascriptInterface public boolean canOverlay() { return Settings.canDrawOverlays(MainActivity.this); }

        @JavascriptInterface public void allowOverlay() {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
        }

        @JavascriptInterface public boolean canInstall() { return getPackageManager().canRequestPackageInstalls(); }

        @JavascriptInterface public void allowInstall() {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
        }

        @JavascriptInterface public void installUpdate(final String url) {
            new Thread(() -> {
                try {
                    File f = new File(getCacheDir(), "update.apk");
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setInstanceFollowRedirects(true);
                    c.setConnectTimeout(10000);
                    c.setReadTimeout(30000);
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400) c = (HttpURLConnection) new URL(c.getHeaderField("Location")).openConnection();
                    long total = c.getContentLengthLong(), done = 0;
                    int last = -1;
                    try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n);
                            done += n;
                            if (total > 0) {
                                int pc = (int) (done * 100 / total);
                                if (pc != last) { last = pc; js("window.onUpdProgress&&onUpdProgress(" + pc + ")"); }
                            }
                        }
                    }
                    PackageInstaller pi = getPackageManager().getPackageInstaller();
                    PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                    sp.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                    int id = pi.createSession(sp);
                    try (PackageInstaller.Session s = pi.openSession(id)) {
                        try (InputStream in = new FileInputStream(f); OutputStream out = s.openWrite("ruderwerk.apk", 0, f.length())) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                            s.fsync(out);
                        }
                        PendingIntent pend = PendingIntent.getBroadcast(MainActivity.this, id,
                                new Intent(MainActivity.this, InstallReceiver.class),
                                PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
                        js("window.onUpdProgress&&onUpdProgress(101)");
                        s.commit(pend.getIntentSender());
                    }
                } catch (Exception e) {
                    js("window.onUpdError&&onUpdError(" + q(String.valueOf(e.getMessage())) + ")");
                }
            }).start();
        }
    }
}
