package app.ruderwerk.uhr;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/** Schlichte Uhr-Anzeige im Ruhepol-Stil: Puls groß, darunter die Live-Werte vom Handy. */
public class MainActivity extends Activity {
    private TextView title, big, unit, l1, l2, st, btn;
    private static final int GOLD = Color.parseColor("#D4AF37"), MU = Color.parseColor("#8A8A8A");

    private TextView tv(float sp, int color, boolean light) {
        TextView t = new TextView(this);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        t.setTypeface(Typeface.create("sans-serif" + (light ? "-light" : ""), Typeface.NORMAL));
        return t;
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.BLACK);
        int pad = (int) (getResources().getDisplayMetrics().widthPixels * 0.12);
        root.setPadding(pad, pad / 2, pad, pad / 2);

        String ver = "";
        try { ver = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception ignored) {}
        title = tv(12, Color.WHITE, true);
        title.setText(android.text.Html.fromHtml("RuderWerk Uhr <small><font color='#8A8A8A'>" + ver + "</font></small>", 0));
        big = tv(52, Color.WHITE, true);
        unit = tv(11, MU, false);
        l1 = tv(15, Color.WHITE, true);
        l2 = tv(12, MU, false);
        st = tv(10, MU, false);
        btn = tv(13, Color.BLACK, false);
        GradientDrawable g = new GradientDrawable();
        g.setColor(Color.WHITE);
        g.setCornerRadius(100);
        btn.setBackground(g);
        btn.setPadding(36, 14, 36, 14);
        btn.setOnClickListener(v -> toggle());

        root.addView(title);
        root.addView(big);
        root.addView(unit);
        root.addView(l1);
        root.addView(l2);
        root.addView(st);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = 12;
        lp.gravity = Gravity.CENTER_HORIZONTAL;
        root.addView(btn, lp);
        setContentView(root);
        PulseService.listener = this::render;
        render();
    }

    private String[] perms() {
        List<String> p = new ArrayList<>();
        p.add(Build.VERSION.SDK_INT >= 36 ? "android.permission.health.READ_HEART_RATE" : Manifest.permission.BODY_SENSORS);
        p.add(Manifest.permission.BLUETOOTH_ADVERTISE);
        p.add(Manifest.permission.BLUETOOTH_CONNECT);
        if (Build.VERSION.SDK_INT >= 33) p.add(Manifest.permission.POST_NOTIFICATIONS);
        return p.toArray(new String[0]);
    }

    private boolean allowed() {
        for (String p : perms()) {
            if (p.equals(Manifest.permission.POST_NOTIFICATIONS)) continue;
            if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }

    private void toggle() {
        if (PulseService.running) { stopService(new Intent(this, PulseService.class)); getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); render(); return; }
        if (!allowed()) { requestPermissions(perms(), 1); return; }
        startForegroundService(new Intent(this, PulseService.class));
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        render();
    }

    @Override
    public void onRequestPermissionsResult(int r, String[] p, int[] res) {
        super.onRequestPermissionsResult(r, p, res);
        if (allowed()) toggle(); else { st.setText("Bitte Puls- und Bluetooth-Zugriff erlauben"); }
    }

    private void render() {
        boolean on = PulseService.running;
        int hr = PulseService.hr;
        big.setText(on && hr > 0 ? String.valueOf(hr) : "–");
        big.setTextColor(on && hr > 0 ? Color.WHITE : MU);
        unit.setText("Puls");
        String d = PulseService.display;
        if (on && !d.isEmpty()) {
            // Format vom Handy: Pace|Zeit|Meter|Schlagzahl|Zusatz
            String[] p = d.split("\\|", -1);
            String pace = p.length > 0 ? p[0] : "", time = p.length > 1 ? p[1] : "", dist = p.length > 2 ? p[2] : "", spm = p.length > 3 ? p[3] : "", x = p.length > 4 ? p[4] : "";
            l1.setText(pace + "  /500 m");
            l2.setText(time + " · " + dist + " · " + spm + (x.isEmpty() ? "" : "\n" + x));
            l2.setTextColor(x.isEmpty() ? MU : GOLD);
        } else {
            l1.setText(on ? (PulseService.clients > 0 ? "Mit RuderWerk verbunden" : "Warte auf RuderWerk …") : "Puls an RuderWerk senden");
            l2.setText(on ? "" : "Am Handy: Geräte › Suche › deine Uhr wählen");
            l2.setTextColor(MU);
        }
        st.setText(on ? PulseService.status : "");
        btn.setText(on ? "Stopp" : "Start");
    }

    @Override protected void onResume() { super.onResume(); PulseService.listener = this::render; render(); }

    @Override protected void onDestroy() { if (PulseService.listener != null) PulseService.listener = null; super.onDestroy(); }
}
