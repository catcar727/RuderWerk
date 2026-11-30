package app.ruderwerk;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;

import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Bluetooth-LE: Suche nach Rudergeräten / Pulsgurten, Verbindung und Datenempfang.
 * Unterstützt FTMS (Fitness Machine Service, Rower Data 0x2AD1), Concept2 PM5 und
 * den Standard-Herzfrequenz-Dienst (0x180D).
 */
@SuppressLint("MissingPermission")
public class Ble {
    public interface Sink { void call(String fn, String jsonArg); }

    static UUID u16(int v) { return UUID.fromString(String.format("%08x-0000-1000-8000-00805f9b34fb", v)); }
    static UUID c2(int v) { return UUID.fromString(String.format("ce06%04x-43e5-11e4-916c-0800200c9a66", v)); }

    static final UUID FTMS = u16(0x1826), ROWER = u16(0x2AD1), HRS = u16(0x180D), HRM = u16(0x2A37),
            CCCD = u16(0x2902), BAS = u16(0x180F), BAT = u16(0x2A19),
            DISP_SVC = UUID.fromString("52570001-7275-6465-7277-65726b000001"),
            DISP_CHR = UUID.fromString("52570002-7275-6465-7277-65726b000001"),
            DIS = u16(0x180A), MANU = u16(0x2A29), MODEL = u16(0x2A24), FW = u16(0x2A26);
    static final UUID C2_DISC = c2(0x0000), C2_SVC = c2(0x0030), C2_GEN = c2(0x0031), C2_ADD1 = c2(0x0032),
            C2_ADD2 = c2(0x0033), C2_STROKE = c2(0x0035), C2_STROKE2 = c2(0x0036);

    private final Context ctx;
    private final Sink sink;
    private final Handler h = new Handler(Looper.getMainLooper());
    private final BluetoothAdapter ad;
    private BluetoothLeScanner sc;
    private boolean scanning;
    private final Map<String, Long> lastSent = new HashMap<>();
    private final Map<String, BluetoothDevice> seen = new HashMap<>();
    private final Map<String, Link> links = new HashMap<>();

    Ble(Context c, Sink s) {
        ctx = c.getApplicationContext();
        sink = s;
        BluetoothManager m = c.getSystemService(BluetoothManager.class);
        ad = m == null ? null : m.getAdapter();
    }

    String state() {
        if (ad == null) return "none";
        try { return ad.isEnabled() ? "ok" : "off"; } catch (Exception e) { return "off"; }
    }

    // ------------------------------------------------------------------ Suche
    void startScan() {
        if (!"ok".equals(state())) { sink.call("onScanState", "false"); return; }
        if (scanning) stopScan();
        sc = ad.getBluetoothLeScanner();
        if (sc == null) { sink.call("onScanState", "false"); return; }
        lastSent.clear();
        ScanSettings st = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        try {
            sc.startScan(null, st, cb);
            scanning = true;
            sink.call("onScanState", "true");
            h.removeCallbacks(autoStop);
            h.postDelayed(autoStop, 30000);
        } catch (Exception e) {
            scanning = false;
            sink.call("onScanState", "false");
        }
    }

    private final Runnable autoStop = this::stopScan;

    void stopScan() {
        h.removeCallbacks(autoStop);
        if (sc != null && scanning) { try { sc.stopScan(cb); } catch (Exception ignored) {} }
        scanning = false;
        sink.call("onScanState", "false");
    }

    private final ScanCallback cb = new ScanCallback() {
        @Override public void onScanResult(int t, ScanResult r) { handle(r); }
        @Override public void onBatchScanResults(List<ScanResult> l) { for (ScanResult r : l) handle(r); }
        @Override public void onScanFailed(int code) {
            scanning = false;
            sink.call("onScanState", "false");
            sink.call("onToast", JSONObject.quote("Suche fehlgeschlagen (Code " + code + ")"));
        }
    };

    private void handle(ScanResult r) {
        BluetoothDevice d = r.getDevice();
        String a = d.getAddress();
        seen.put(a, d);
        long now = SystemClock.elapsedRealtime();
        Long l = lastSent.get(a);
        if (l != null && now - l < 900) return;
        lastSent.put(a, now);
        ScanRecord rec = r.getScanRecord();
        String name = rec != null ? rec.getDeviceName() : null;
        if (name == null) { try { name = d.getName(); } catch (Exception ignored) {} }
        boolean ftms = false, c2 = false, hrs = false;
        int machine = -1;
        List<ParcelUuid> uu = rec != null ? rec.getServiceUuids() : null;
        if (uu != null) for (ParcelUuid p : uu) {
            UUID x = p.getUuid();
            if (x.equals(FTMS)) ftms = true;
            else if (x.equals(C2_DISC) || x.equals(C2_SVC)) c2 = true;
            else if (x.equals(HRS)) hrs = true;
        }
        if (rec != null) {
            byte[] sd = rec.getServiceData(new ParcelUuid(FTMS));
            if (sd != null) {
                ftms = true;
                if (sd.length >= 3) machine = (sd[1] & 0xff) | ((sd[2] & 0xff) << 8);
            }
        }
        String kind;
        if (c2 || (name != null && name.toUpperCase().startsWith("PM5"))) kind = "c2";
        else if (ftms) kind = (machine < 0 || (machine & 0x10) != 0) ? "rower" : "ftms";
        else if (hrs) kind = "hr";
        else kind = "other";
        try {
            JSONObject o = new JSONObject();
            o.put("a", a);
            o.put("n", name == null ? "" : name);
            o.put("r", r.getRssi());
            o.put("k", kind);
            sink.call("onScan", o.toString());
        } catch (Exception ignored) {}
    }

    // ------------------------------------------------------------------ Verbindung
    void connect(String addr, String role, String name) {
        if (!"ok".equals(state())) { sink.call("onToast", JSONObject.quote("Bluetooth ist aus")); return; }
        if (scanning) stopScan();
        Link old = links.remove(role);
        if (old != null) old.close(false);
        Link k = new Link(role, addr, name);
        links.put(role, k);
        k.open(false);
    }

    void disconnect(String role) {
        Link k = links.remove(role);
        if (k != null) k.close(true);
    }

    void watch(String text) {
        Link k = links.get("hr");
        if (k != null) k.write(text);
    }

    void closeAll() {
        stopScan();
        for (Link k : links.values()) k.close(false);
        links.clear();
    }

    static String shortU(UUID u) {
        String s = u.toString();
        return s.endsWith("-0000-1000-8000-00805f9b34fb") && s.startsWith("0000") ? s.substring(4, 8) : s;
    }

    static String props(int p) {
        StringBuilder b = new StringBuilder();
        if ((p & BluetoothGattCharacteristic.PROPERTY_READ) != 0) b.append('R');
        if ((p & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0) b.append('W');
        if ((p & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0) b.append('w');
        if ((p & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0) b.append('N');
        if ((p & BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0) b.append('I');
        return b.toString();
    }

    private class Link extends BluetoothGattCallback {
        final String role, addr;
        final String name;
        BluetoothGatt g;
        boolean wanted = true;
        int tries = 0;
        String proto = "";
        /** Warteschlange: BluetoothGattDescriptor = Benachrichtigung einschalten, BluetoothGattCharacteristic = lesen. */
        final ArrayDeque<Object> q = new ArrayDeque<>();
        BluetoothGattCharacteristic disp;

        @SuppressWarnings("deprecation")
        void write(String text) {
            if (g == null || disp == null || !q.isEmpty()) return;
            byte[] v = text.getBytes(java.nio.charset.StandardCharsets.UTF_8);
            if (v.length > 180) v = java.util.Arrays.copyOf(v, 180);
            try {
                if (Build.VERSION.SDK_INT >= 33) g.writeCharacteristic(disp, v, BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE);
                else { disp.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE); disp.setValue(v); g.writeCharacteristic(disp); }
            } catch (Exception ignored) {}
        }

        Link(String role, String addr, String name) { this.role = role; this.addr = addr; this.name = name; }

        void open(boolean auto) {
            try {
                BluetoothDevice d = seen.get(addr);
                if (d == null) d = ad.getRemoteDevice(addr);
                state(tries > 0 ? "reconnect" : "connecting");
                g = d.connectGatt(ctx, auto, this, BluetoothDevice.TRANSPORT_LE);
            } catch (Exception e) {
                state("off");
            }
        }

        void close(boolean report) {
            wanted = false;
            if (g != null) { try { g.disconnect(); g.close(); } catch (Exception ignored) {} g = null; }
            if (report) state("off");
        }

        void state(String s) {
            try {
                JSONObject o = new JSONObject();
                o.put("role", role); o.put("s", s); o.put("n", name == null ? "" : name);
                o.put("a", addr); o.put("p", proto);
                sink.call("onConn", o.toString());
            } catch (Exception ignored) {}
        }

        @Override
        public void onConnectionStateChange(BluetoothGatt gatt, int status, int ns) {
            if (!wanted) { try { gatt.close(); } catch (Exception ignored) {} return; }
            if (ns == BluetoothProfile.STATE_CONNECTED) {
                tries = 0;
                state("discover");
                h.post(() -> {
                    try { gatt.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH); } catch (Exception ignored) {}
                    if ("hr".equals(role)) { try { if (gatt.requestMtu(185)) return; } catch (Exception ignored) {} }
                    try { gatt.discoverServices(); } catch (Exception ignored) {}
                });
            } else if (ns == BluetoothProfile.STATE_DISCONNECTED) {
                try { gatt.close(); } catch (Exception ignored) {}
                if (g == gatt) g = null;
                if (wanted && tries < 8) {
                    tries++;
                    state("reconnect");
                    h.postDelayed(() -> { if (wanted && g == null) open(tries > 2); }, 1200L * tries);
                } else {
                    wanted = false;
                    state("off");
                }
            }
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt gatt, int status) {
            q.clear();
            if ("hr".equals(role)) {
                if (sub(gatt, HRS, HRM)) proto = "hr";
                BluetoothGattService ds = gatt.getService(DISP_SVC);
                if (ds != null) { disp = ds.getCharacteristic(DISP_CHR); if (disp != null) proto = "watch"; }
            } else {
                if (gatt.getService(C2_SVC) != null) {
                    proto = "c2";
                    sub(gatt, C2_SVC, C2_GEN);
                    sub(gatt, C2_SVC, C2_ADD1);
                    sub(gatt, C2_SVC, C2_ADD2);
                    sub(gatt, C2_SVC, C2_STROKE);
                    sub(gatt, C2_SVC, C2_STROKE2);
                } else if (sub(gatt, FTMS, ROWER)) {
                    proto = "ftms";
                }
                sub(gatt, HRS, HRM); // manche Geräte reichen den Puls durch
                if (proto.isEmpty()) {
                    // Unbekanntes Protokoll: alles abonnieren, was Daten sendet → Datenrekorder
                    proto = "raw";
                    for (BluetoothGattService sv : gatt.getServices()) {
                        UUID su = sv.getUuid();
                        if (su.equals(u16(0x1800)) || su.equals(u16(0x1801)) || su.equals(DIS) || su.equals(HRS)) continue;
                        for (BluetoothGattCharacteristic c : sv.getCharacteristics()) {
                            int pr = c.getProperties();
                            if ((pr & (BluetoothGattCharacteristic.PROPERTY_NOTIFY | BluetoothGattCharacteristic.PROPERTY_INDICATE)) != 0) {
                                try { gatt.setCharacteristicNotification(c, true); } catch (Exception ignored) {}
                                BluetoothGattDescriptor d = c.getDescriptor(CCCD);
                                if (d != null) q.add(d);
                            }
                            if ((pr & BluetoothGattCharacteristic.PROPERTY_READ) != 0) q.add(c); // Inhalte einmal auslesen
                        }
                    }
                }
                services(gatt);
                BluetoothGattService dis = gatt.getService(DIS);
                if (dis != null) for (UUID cu : new UUID[]{MANU, MODEL, FW}) { BluetoothGattCharacteristic c = dis.getCharacteristic(cu); if (c != null) q.add(c); }
            }
            if (proto.isEmpty()) {
                state("unsupported");
                wanted = false;
                try { gatt.disconnect(); } catch (Exception ignored) {}
                return;
            }
            BluetoothGattService bs = gatt.getService(BAS);
            if (bs != null && bs.getCharacteristic(BAT) != null) q.add(bs.getCharacteristic(BAT));
            state("on");
            next(gatt);
        }

        boolean sub(BluetoothGatt gatt, UUID svc, UUID ch) {
            BluetoothGattService s = gatt.getService(svc);
            if (s == null) return false;
            BluetoothGattCharacteristic c = s.getCharacteristic(ch);
            if (c == null) return false;
            try { gatt.setCharacteristicNotification(c, true); } catch (Exception ignored) {}
            BluetoothGattDescriptor d = c.getDescriptor(CCCD);
            if (d != null) q.add(d);
            return true;
        }

        void services(BluetoothGatt gatt) {
            try {
                org.json.JSONArray a = new org.json.JSONArray();
                for (BluetoothGattService sv : gatt.getServices()) {
                    StringBuilder sb = new StringBuilder(shortU(sv.getUuid())).append(':');
                    for (BluetoothGattCharacteristic c : sv.getCharacteristics()) sb.append(' ').append(shortU(c.getUuid())).append('[').append(props(c.getProperties())).append(']');
                    a.put(sb.toString());
                }
                JSONObject o = new JSONObject(); o.put("list", a);
                sink.call("onServices", o.toString());
            } catch (Exception ignored) {}
        }

        @SuppressWarnings("deprecation")
        void next(BluetoothGatt gatt) {
            Object op = q.poll();
            if (op == null) return;
            if (op instanceof BluetoothGattCharacteristic) {
                try { if (!gatt.readCharacteristic((BluetoothGattCharacteristic) op)) next(gatt); } catch (Exception e) { next(gatt); }
                return;
            }
            BluetoothGattDescriptor d = (BluetoothGattDescriptor) op;
            byte[] v = (d.getCharacteristic().getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0
                    ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE;
            try {
                if (Build.VERSION.SDK_INT >= 33) gatt.writeDescriptor(d, v);
                else { d.setValue(v); gatt.writeDescriptor(d); }
            } catch (Exception e) { next(gatt); }
        }

        @Override
        public void onMtuChanged(BluetoothGatt gatt, int mtu, int status) {
            if ("hr".equals(role)) h.post(() -> { try { gatt.discoverServices(); } catch (Exception ignored) {} });
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt gatt, BluetoothGattDescriptor d, int status) { next(gatt); }

        @Override
        public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic c, byte[] v) { data(c.getUuid(), v); }

        @SuppressWarnings("deprecation")
        @Override
        public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic c) {
            if (Build.VERSION.SDK_INT < 33) data(c.getUuid(), c.getValue());
        }

        @Override
        public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic c, byte[] v, int status) { read(c.getUuid(), v); next(gatt); }

        @SuppressWarnings("deprecation")
        @Override
        public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic c, int status) {
            if (Build.VERSION.SDK_INT < 33) { read(c.getUuid(), c.getValue()); next(gatt); }
        }

        void read(UUID u, byte[] v) {
            if ("raw".equals(proto) && !u.equals(MANU) && !u.equals(MODEL) && !u.equals(FW) && !u.equals(BAT)) { raw(u, v, true); return; }
            data(u, v);
        }

        void raw(UUID u, byte[] v, boolean isRead) {
            try {
                StringBuilder hx = new StringBuilder();
                if (v != null) for (byte x : v) hx.append(String.format("%02x ", x & 0xff));
                JSONObject o = new JSONObject();
                o.put("u", shortU(u)); o.put("h", hx.toString().trim()); if (isRead) o.put("r", 1);
                sink.call("onRaw", o.toString());
            } catch (Exception ignored) {}
        }

        void data(UUID u, byte[] v) {
            if (v == null || v.length == 0) return;
            if (u.equals(MANU) || u.equals(MODEL) || u.equals(FW)) {
                try {
                    JSONObject o = new JSONObject();
                    o.put("k", u.equals(MANU) ? "Hersteller" : u.equals(MODEL) ? "Modell" : "Firmware");
                    o.put("v", new String(v, java.nio.charset.StandardCharsets.UTF_8).trim());
                    sink.call("onInfo", o.toString());
                } catch (Exception ignored) {}
                return;
            }
            if ("raw".equals(proto) && !u.equals(HRM) && !u.equals(BAT)) {
                try {
                    StringBuilder hx = new StringBuilder();
                    for (byte x : v) hx.append(String.format("%02x ", x & 0xff));
                    JSONObject o = new JSONObject();
                    o.put("u", shortU(u)); o.put("h", hx.toString().trim());
                    sink.call("onRaw", o.toString());
                } catch (Exception ignored) {}
                return;
            }
            JSONObject o = Parse.parse(u, v);
            if (o == null || o.length() == 0) return;
            try { o.put("role", role); } catch (Exception ignored) {}
            sink.call("onData", o.toString());
        }
    }
}
