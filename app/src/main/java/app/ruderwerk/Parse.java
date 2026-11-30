package app.ruderwerk;

import org.json.JSONObject;

import java.util.UUID;

/** Dekodiert die Bluetooth-Datenpakete in einheitliche Werte. */
final class Parse {
    private Parse() {}

    private static int u8(byte[] b, int i) { return b[i] & 0xff; }
    private static int u16(byte[] b, int i) { return (b[i] & 0xff) | ((b[i + 1] & 0xff) << 8); }
    private static int s16(byte[] b, int i) { return (short) u16(b, i); }
    private static int u24(byte[] b, int i) { return u16(b, i) | ((b[i + 2] & 0xff) << 16); }

    static JSONObject parse(UUID u, byte[] b) {
        JSONObject o = new JSONObject();
        try {
            if (u.equals(Ble.ROWER)) ftms(b, o);
            else if (u.equals(Ble.HRM)) {
                int f = u8(b, 0);
                int hr = (f & 1) != 0 ? u16(b, 1) : u8(b, 1);
                if (hr > 0) o.put("hr", hr);
            } else if (u.equals(Ble.BAT)) o.put("bat", u8(b, 0));
            else if (u.equals(Ble.C2_GEN)) {
                o.put("time", u24(b, 0) / 100.0);
                o.put("dist", u24(b, 3) / 10.0);
                if (b.length > 18) o.put("drag", u8(b, 18));
            } else if (u.equals(Ble.C2_ADD1)) {
                int spm = u8(b, 5), hr = u8(b, 6), pace = u16(b, 7), avg = u16(b, 9);
                o.put("spm", spm);
                if (hr > 0 && hr < 255) o.put("hr", hr);
                o.put("pace", pace / 100.0);
                if (avg > 0) o.put("avgPace", avg / 100.0);
            } else if (u.equals(Ble.C2_ADD2)) {
                o.put("avgPower", u16(b, 4));
                o.put("kcal", u16(b, 6));
            } else if (u.equals(Ble.C2_STROKE)) {
                o.put("driveLen", u8(b, 6) / 100.0);
                o.put("peakForce", Math.round(u16(b, 12) / 10.0 * 0.4536 * 9.81)); // 0,1 lbs → N
                if (b.length > 19) o.put("strokes", u16(b, 18));
            } else if (u.equals(Ble.C2_STROKE2)) {
                o.put("power", u16(b, 3));
                o.put("strokes", u16(b, 7));
            }
        } catch (Exception ignored) {
            // unvollständiges Paket: bis dahin gelesene Werte behalten
        }
        return o;
    }

    /** FTMS Rower Data (Bluetooth SIG, 0x2AD1). */
    private static void ftms(byte[] b, JSONObject o) throws Exception {
        int f = u16(b, 0), i = 2;
        if ((f & 0x0001) == 0) { o.put("spm", u8(b, i) / 2.0); i += 1; o.put("strokes", u16(b, i)); i += 2; }
        if ((f & 0x0002) != 0) { o.put("avgSpm", u8(b, i) / 2.0); i += 1; }
        if ((f & 0x0004) != 0) { o.put("dist", u24(b, i)); i += 3; }
        if ((f & 0x0008) != 0) { o.put("pace", u16(b, i)); i += 2; }
        if ((f & 0x0010) != 0) { o.put("avgPace", u16(b, i)); i += 2; }
        if ((f & 0x0020) != 0) { o.put("power", s16(b, i)); i += 2; }
        if ((f & 0x0040) != 0) { o.put("avgPower", s16(b, i)); i += 2; }
        if ((f & 0x0080) != 0) { o.put("res", s16(b, i)); i += 2; }
        if ((f & 0x0100) != 0) { int k = u16(b, i); if (k != 0xFFFF) o.put("kcal", k); i += 5; }
        if ((f & 0x0200) != 0) { int hr = u8(b, i); if (hr > 0) o.put("hr", hr); i += 1; }
        if ((f & 0x0400) != 0) { i += 1; }
        if ((f & 0x0800) != 0) { o.put("time", u16(b, i)); i += 2; }
        if ((f & 0x1000) != 0) { o.put("remain", u16(b, i)); }
    }
}
