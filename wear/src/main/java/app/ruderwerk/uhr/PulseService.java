package app.ruderwerk.uhr;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;

import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/**
 * Misst den Puls und meldet sich per Bluetooth als ganz normaler Pulsgurt (Heart Rate Service 0x180D).
 * Zusätzlich ein eigener Dienst, über den RuderWerk am Handy die Live-Werte auf die Uhr schreibt.
 */
@SuppressLint("MissingPermission")
public class PulseService extends Service implements SensorEventListener {
    static UUID u16(int v) { return UUID.fromString(String.format("%08x-0000-1000-8000-00805f9b34fb", v)); }

    static final UUID HRS = u16(0x180D), HRM = u16(0x2A37), CCCD = u16(0x2902);
    static final UUID DISP_SVC = UUID.fromString("52570001-7275-6465-7277-65726b000001");
    static final UUID DISP_CHR = UUID.fromString("52570002-7275-6465-7277-65726b000001");

    /** Rückmeldung an die Anzeige. */
    interface Listener { void onUpdate(); }
    static Listener listener;
    static volatile boolean running = false;
    static volatile int hr = 0;
    static volatile String display = "";
    static volatile int clients = 0;
    static volatile String status = "";

    private final Handler h = new Handler(Looper.getMainLooper());
    private SensorManager sm;
    private BluetoothManager bm;
    private BluetoothGattServer server;
    private BluetoothLeAdvertiser adv;
    private BluetoothGattCharacteristic hrm;
    private final Set<BluetoothDevice> subs = new HashSet<>();
    private PowerManager.WakeLock wl;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (running) return START_STICKY;
        running = true;
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("puls", "Puls senden", NotificationManager.IMPORTANCE_LOW));
        PendingIntent pi = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, "puls")
                .setSmallIcon(R.drawable.ic_stat).setContentTitle("RuderWerk Uhr").setContentText("Puls wird gesendet")
                .setContentIntent(pi).setOngoing(true).build();
        int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH | ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
        try { startForeground(1, n, type); } catch (Exception e) { startForeground(1, n); }

        PowerManager pm = getSystemService(PowerManager.class);
        wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ruderwerk:puls");
        wl.acquire(4 * 60 * 60 * 1000L);

        sm = getSystemService(SensorManager.class);
        Sensor s = sm.getDefaultSensor(Sensor.TYPE_HEART_RATE);
        if (s != null) sm.registerListener(this, s, SensorManager.SENSOR_DELAY_FASTEST);
        else status = "Kein Pulssensor gefunden";

        startGatt();
        update();
        return START_STICKY;
    }

    private void startGatt() {
        bm = getSystemService(BluetoothManager.class);
        if (bm == null || bm.getAdapter() == null || !bm.getAdapter().isEnabled()) { status = "Bluetooth ist aus"; return; }
        server = bm.openGattServer(this, cb);
        if (server == null) { status = "Bluetooth nicht verfügbar"; return; }

        BluetoothGattService hs = new BluetoothGattService(HRS, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        hrm = new BluetoothGattCharacteristic(HRM, BluetoothGattCharacteristic.PROPERTY_NOTIFY, 0);
        hrm.addDescriptor(new BluetoothGattDescriptor(CCCD, BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE));
        hs.addCharacteristic(hrm);
        server.addService(hs);
        // Der zweite Dienst wird erst nach Bestätigung des ersten angelegt (siehe onServiceAdded)

        adv = bm.getAdapter().getBluetoothLeAdvertiser();
        AdvertiseSettings st = new AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
                .setConnectable(true).build();
        AdvertiseData data = new AdvertiseData.Builder().addServiceUuid(new ParcelUuid(HRS)).setIncludeDeviceName(false).build();
        AdvertiseData resp = new AdvertiseData.Builder().setIncludeDeviceName(true).build();
        if (adv != null) {
            try { adv.startAdvertising(st, data, resp, advCb); }
            catch (Exception e) { try { adv.startAdvertising(st, data, advCb); } catch (Exception ignored) { status = "Senden nicht möglich"; } }
        }
    }

    private final AdvertiseCallback advCb = new AdvertiseCallback() {
        @Override public void onStartSuccess(AdvertiseSettings s) { status = "Sichtbar für RuderWerk"; update(); }
        @Override public void onStartFailure(int code) { status = "Sichtbarkeit fehlgeschlagen (" + code + ")"; update(); }
    };

    private final BluetoothGattServerCallback cb = new BluetoothGattServerCallback() {
        @Override
        public void onServiceAdded(int st, BluetoothGattService service) {
            if (service.getUuid().equals(HRS)) {
                BluetoothGattService ds = new BluetoothGattService(DISP_SVC, BluetoothGattService.SERVICE_TYPE_PRIMARY);
                ds.addCharacteristic(new BluetoothGattCharacteristic(DISP_CHR,
                        BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
                        BluetoothGattCharacteristic.PERMISSION_WRITE));
                h.post(() -> { if (server != null) server.addService(ds); });
            }
        }

        @Override
        public void onConnectionStateChange(BluetoothDevice d, int st, int ns) {
            if (ns == BluetoothProfile.STATE_CONNECTED) clients++;
            else if (ns == BluetoothProfile.STATE_DISCONNECTED) { clients = Math.max(0, clients - 1); subs.remove(d); if (clients == 0) display = ""; }
            update();
        }

        @Override
        public void onDescriptorWriteRequest(BluetoothDevice d, int req, BluetoothGattDescriptor desc, boolean prep, boolean resp, int off, byte[] v) {
            if (desc.getUuid().equals(CCCD)) {
                if (v != null && v.length > 0 && (v[0] & 1) != 0) subs.add(d); else subs.remove(d);
            }
            if (resp) server.sendResponse(d, req, BluetoothGatt.GATT_SUCCESS, 0, v);
        }

        @Override
        public void onDescriptorReadRequest(BluetoothDevice d, int req, int off, BluetoothGattDescriptor desc) {
            server.sendResponse(d, req, BluetoothGatt.GATT_SUCCESS, 0, subs.contains(d) ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE);
        }

        @Override
        public void onCharacteristicWriteRequest(BluetoothDevice d, int req, BluetoothGattCharacteristic c, boolean prep, boolean resp, int off, byte[] v) {
            if (c.getUuid().equals(DISP_CHR) && v != null) {
                String t = new String(v, StandardCharsets.UTF_8);
                if (t.startsWith("!")) { t = t.substring(1); buzz(); }
                display = t;
                update();
            }
            if (resp) server.sendResponse(d, req, BluetoothGatt.GATT_SUCCESS, 0, null);
        }
    };

    private void buzz() {
        try { getSystemService(Vibrator.class).vibrate(VibrationEffect.createOneShot(350, VibrationEffect.DEFAULT_AMPLITUDE)); } catch (Exception ignored) {}
    }

    @SuppressWarnings("deprecation")
    private void notifyHr() {
        if (server == null || hrm == null || subs.isEmpty()) return;
        byte[] v = new byte[]{0x00, (byte) Math.min(255, hr)};
        for (BluetoothDevice d : subs) {
            try {
                if (Build.VERSION.SDK_INT >= 33) server.notifyCharacteristicChanged(d, hrm, false, v);
                else { hrm.setValue(v); server.notifyCharacteristicChanged(d, hrm, false); }
            } catch (Exception ignored) {}
        }
    }

    private long lastSent = 0;

    @Override
    public void onSensorChanged(SensorEvent e) {
        int v = Math.round(e.values[0]);
        if (v <= 0) return;
        hr = v;
        long now = System.currentTimeMillis();
        if (now - lastSent >= 900) { lastSent = now; notifyHr(); update(); }
    }

    @Override public void onAccuracyChanged(Sensor s, int a) {}

    private void update() { h.post(() -> { if (listener != null) listener.onUpdate(); }); }

    @Override
    public void onDestroy() {
        running = false;
        try { if (sm != null) sm.unregisterListener(this); } catch (Exception ignored) {}
        try { if (adv != null) adv.stopAdvertising(advCb); } catch (Exception ignored) {}
        try { if (server != null) server.close(); } catch (Exception ignored) {}
        try { if (wl != null && wl.isHeld()) wl.release(); } catch (Exception ignored) {}
        clients = 0; display = ""; hr = 0;
        update();
        super.onDestroy();
    }
}
