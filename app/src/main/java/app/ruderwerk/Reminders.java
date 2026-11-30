package app.ruderwerk;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Calendar;
import java.util.Locale;

/** Trainings-Erinnerungen und Wochenrückblick (Sonntagabend) als Benachrichtigung. */
public final class Reminders {
    private Reminders() {}

    static final String ACT_TRAIN = "app.ruderwerk.TRAIN", ACT_REVIEW = "app.ruderwerk.REVIEW";

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("ruderwerk_rem", Context.MODE_PRIVATE); }

    /** Plant beide Erinnerungen neu (nach Einstellungs-Änderung, Neustart, Update). */
    static void schedule(Context c) {
        SharedPreferences p = prefs(c);
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent train = pi(c, ACT_TRAIN), review = pi(c, ACT_REVIEW);
        am.cancel(train);
        am.cancel(review);
        if (p.getBoolean("trainOn", false) && p.getInt("days", 0) != 0) {
            long t = nextTrain(p.getInt("days", 0), p.getInt("min", 18 * 60));
            if (t > 0) am.setWindow(AlarmManager.RTC_WAKEUP, t, 10 * 60 * 1000L, train);
        }
        if (p.getBoolean("reviewOn", true)) {
            Calendar k = Calendar.getInstance();
            k.set(Calendar.HOUR_OF_DAY, 19); k.set(Calendar.MINUTE, 0); k.set(Calendar.SECOND, 0); k.set(Calendar.MILLISECOND, 0);
            while (k.get(Calendar.DAY_OF_WEEK) != Calendar.SUNDAY || k.getTimeInMillis() <= System.currentTimeMillis() + 60000) k.add(Calendar.DAY_OF_MONTH, 1);
            am.setWindow(AlarmManager.RTC_WAKEUP, k.getTimeInMillis(), 15 * 60 * 1000L, review);
        }
    }

    /** days: Bit 0 = Montag … Bit 6 = Sonntag; min = Minuten nach Mitternacht. */
    static long nextTrain(int days, int min) {
        Calendar k = Calendar.getInstance();
        k.set(Calendar.HOUR_OF_DAY, min / 60); k.set(Calendar.MINUTE, min % 60); k.set(Calendar.SECOND, 0); k.set(Calendar.MILLISECOND, 0);
        for (int i = 0; i < 8; i++) {
            int dow = (k.get(Calendar.DAY_OF_WEEK) + 5) % 7; // Montag = 0
            if ((days & (1 << dow)) != 0 && k.getTimeInMillis() > System.currentTimeMillis() + 60000) return k.getTimeInMillis();
            k.add(Calendar.DAY_OF_MONTH, 1);
        }
        return -1;
    }

    private static PendingIntent pi(Context c, String act) {
        return PendingIntent.getBroadcast(c, act.hashCode(), new Intent(c, Receiver.class).setAction(act), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static JSONArray sessions(Context c) {
        try { return new JSONArray(new String(Files.readAllBytes(new File(c.getFilesDir(), "sessions.json").toPath()), StandardCharsets.UTF_8)); }
        catch (Exception e) { return new JSONArray(); }
    }

    private static long weekStart(long t) {
        Calendar k = Calendar.getInstance();
        k.setTimeInMillis(t);
        k.set(Calendar.HOUR_OF_DAY, 0); k.set(Calendar.MINUTE, 0); k.set(Calendar.SECOND, 0); k.set(Calendar.MILLISECOND, 0);
        while (k.get(Calendar.DAY_OF_WEEK) != Calendar.MONDAY) k.add(Calendar.DAY_OF_MONTH, -1);
        return k.getTimeInMillis();
    }

    static String km(double m) { return m >= 10000 ? String.format(Locale.GERMANY, "%.1f km", m / 1000) : String.format(Locale.GERMANY, "%,d m", Math.round(m)); }

    static void notify(Context c, int id, String title, String text, String open) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("training", "Training & Rückblick", NotificationManager.IMPORTANCE_DEFAULT));
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra("open", open);
        PendingIntent p = PendingIntent.getActivity(c, id, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(c, "training").setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(title).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
                .setContentIntent(p).setAutoCancel(true).build();
        try { nm.notify(id, n); } catch (Exception ignored) {}
    }

    public static class Receiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context c, Intent intent) {
            String a = intent.getAction();
            if (ACT_TRAIN.equals(a)) train(c);
            else if (ACT_REVIEW.equals(a)) review(c);
            schedule(c);
        }
    }

    static void train(Context c) {
        JSONArray s = sessions(c);
        Calendar k = Calendar.getInstance();
        k.set(Calendar.HOUR_OF_DAY, 0); k.set(Calendar.MINUTE, 0); k.set(Calendar.SECOND, 0);
        long today = k.getTimeInMillis();
        for (int i = 0; i < s.length(); i++) if (s.optJSONObject(i) != null && s.optJSONObject(i).optLong("start") >= today) return; // heute schon gerudert
        String t = prefs(c).getString("text", "");
        notify(c, 31, "Zeit zum Rudern", t.isEmpty() ? "Eine Runde auf dem Rudergerät wartet auf dich." : t, "row");
    }

    static void review(Context c) {
        JSONArray s = sessions(c);
        long w0 = weekStart(System.currentTimeMillis()), p0 = w0 - 7L * 24 * 3600 * 1000;
        int n = 0; double m = 0, pm = 0, kc = 0; long sec = 0;
        for (int i = 0; i < s.length(); i++) {
            JSONObject o = s.optJSONObject(i); if (o == null) continue;
            long t = o.optLong("start");
            if (t >= w0) { n++; m += o.optDouble("dist", 0); sec += o.optLong("dur", 0); kc += o.optDouble("kcal", 0); }
            else if (t >= p0) pm += o.optDouble("dist", 0);
        }
        String text;
        if (n == 0) text = "Diese Woche ist noch nichts gerudert worden. Nächste Woche wieder angreifen?";
        else {
            text = n + (n == 1 ? " Einheit · " : " Einheiten · ") + km(m) + " · " + (sec / 3600 > 0 ? sec / 3600 + " h " : "") + (sec % 3600) / 60 + " min · " + Math.round(kc) + " kcal";
            if (pm > 0) { long d = Math.round((m - pm) / pm * 100); text += "\n" + (d >= 0 ? "+" : "") + d + " % Meter zur Vorwoche"; }
            int goal = prefs(c).getInt("weekGoal", 0);
            if (goal > 0) text += m >= goal ? "\nWochenziel geschafft!" : "\nWochenziel: " + Math.round(m * 100 / goal) + " %";
        }
        notify(c, 32, "Dein Ruder-Wochenrückblick", text, "stats");
    }

    /** Neustart / Update: Erinnerungen wieder einplanen. */
    public static class Boot extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent i) { schedule(c); }
    }
}
