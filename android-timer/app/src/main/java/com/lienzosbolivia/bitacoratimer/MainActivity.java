package com.lienzosbolivia.bitacoratimer;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.widget.*;
import org.json.*;
import java.util.*;

public final class MainActivity extends Activity {
    private String id, label;
    private int seconds;
    private boolean askedExact = false, askedNotifications = false, handled = false;
    private boolean isNotifSetupView = false;
    private boolean strict = false;
    private String cancelIdsParam = null;
    private String batchItemsParam = null;
    private TextView message;

    @Override public void onCreate(Bundle b) { super.onCreate(b); load(getIntent()); }
    @Override public void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); load(i); }

    private void load(Intent i) {
        NativeAlarms.maintainHistory(this);
        handled = false;
        askedExact = false;
        askedNotifications = false;
        isNotifSetupView = false;
        strict = false;
        cancelIdsParam = null;
        batchItemsParam = null;
        id = null;
        seconds = -1;

        Uri u = i == null ? null : i.getData();
        String host = u == null ? null : u.getHost();
        String scheme = u == null ? null : u.getScheme();

        if ("bitacora-alarm".equals(scheme) && "notifications".equals(host)) {
            handleNotificationsIntent(u);
            return;
        }

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(28, 48, 28, 28);
        message = new TextView(this);
        message.setTextSize(18);
        box.addView(message);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);
        setContentView(scroll);

        String op = u == null ? "status" : u.getQueryParameter("op");
        try {
            if (u != null && "bitacora-alarm".equals(scheme) && "timer".equals(host)) {
                id = u.getQueryParameter("id");
                label = u.getQueryParameter("label");
                String s = u.getQueryParameter("seconds");
                seconds = s == null ? -1 : Integer.parseInt(s);
                String st = u.getQueryParameter("strict");
                strict = "1".equals(st) || "true".equalsIgnoreCase(st);
                cancelIdsParam = u.getQueryParameter("cancel");
                if ("batch".equals(op)) batchItemsParam = u.getQueryParameter("items");
            }
        } catch (RuntimeException ignored) {}

        if (label == null || label.trim().isEmpty()) label = "Temporizador";
        if (label.length() > 120) label = label.substring(0, 120);

        if ("cancel".equals(op) && TimerRequest.validId(id)) {
            NativeAlarms.cancel(this, id);
            handled = true;
            back("alarm-cancelled=" + id);
            return;
        }

        if ("batch".equals(op) && batchItemsParam != null && !batchItemsParam.trim().isEmpty()) {
            message.setText("Activando alarmas estrictas…");
        } else if (!TimerRequest.validId(id) || seconds < 0 || seconds > 86400 || "status".equals(op)) {
            handled = true;
            isNotifSetupView = true;
            message.setText("Temporizadores");
            for (JSONObject v : NativeAlarms.all(this)) {
                String key = v.optString("id");
                long end = v.optLong("end");
                boolean isStrict = v.optBoolean("strict", false);
                if (end > 0 && end < System.currentTimeMillis() - 86400000L) continue;
                TextView t = new TextView(this);
                t.setText((isStrict ? "🚨 " : "") + v.optString("label") + " · " + (end == 0 ? "Sin límite" : new java.text.SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(new Date(end))));
                box.addView(t);
                if (isStrict) {
                    Button openBtn = new Button(this);
                    openBtn.setText("▶ Abrir Bitácora para ejecutar");
                    openBtn.setOnClickListener(view -> back(""));
                    box.addView(openBtn);
                } else {
                    Button cancel = new Button(this);
                    cancel.setText("Cancelar");
                    cancel.setOnClickListener(view -> {
                        NativeAlarms.cancel(this, key);
                        cancel.setEnabled(false);
                        back("alarm-cancelled=" + key);
                    });
                    box.addView(cancel);
                }
            }
            addNotificationsSection(box);
        } else {
            message.setText("Activando «" + label + "»…");
        }

        Button retry = new Button(this);
        retry.setText("Activar / permisos");
        retry.setOnClickListener(v -> { askedExact = false; askedNotifications = false; activate(); });
        box.addView(retry);
        Button backBtn = new Button(this);
        backBtn.setText("Volver a Bitácora");
        backBtn.setOnClickListener(v -> back(""));
        box.addView(backBtn);

        if (!handled) activate();
    }

    private void handleNotificationsIntent(Uri u) {
        String op = u.getQueryParameter("op");
        String ack = u.getQueryParameter("ack");
        int limit = 25;
        try {
            String rawLimit = u.getQueryParameter("limit");
            if (rawLimit != null) limit = Integer.parseInt(rawLimit);
        } catch (RuntimeException ignored) {}

        if (ack != null && !ack.trim().isEmpty()) {
            NotificationStore.acknowledgeIds(this, ack);
        }

        if ("sync".equals(op) && NotificationStore.isListenerEnabled(this)) {
            NotificationStore.SyncBatch batch = NotificationStore.buildSyncPayload(this, limit);
            handled = true;
            back("fin-notif=" + batch.encodedBase64Url);
            return;
        }

        renderNotificationsSetupScreen();
    }

    private void renderNotificationsSetupScreen() {
        handled = true;
        isNotifSetupView = true;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(28, 48, 28, 28);
        message = new TextView(this);
        message.setTextSize(19);
        message.setText("Notificaciones Bancarias (Finanzas)");
        box.addView(message);
        addNotificationsSection(box);

        Button backBtn = new Button(this);
        backBtn.setText("Volver a Bitácora");
        backBtn.setOnClickListener(v -> back(""));
        box.addView(backBtn);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);
        setContentView(scroll);
    }

    private void addNotificationsSection(LinearLayout box) {
        boolean enabled = NotificationStore.isListenerEnabled(this);
        int pending = NotificationStore.getPendingCount(this);

        TextView header = new TextView(this);
        header.setPadding(0, 32, 0, 8);
        header.setTextSize(16);
        header.setText("Finanzas · Lector de notificaciones\nEstado: " + (enabled ? "ACTIVO" : "PERMISO PENDIENTE") + " · En cola: " + pending);
        box.addView(header);

        TextView help = new TextView(this);
        help.setTextSize(13);
        help.setPadding(0, 0, 0, 12);
        help.setText("Guarda en segundo plano solo notificaciones bancarias o de las apps que marques, y las envía a Bitácora sin perder ninguna.");
        box.addView(help);

        Button permBtn = new Button(this);
        permBtn.setText(enabled ? "Abrir ajustes de acceso a notificaciones" : "Permitir acceso a notificaciones");
        permBtn.setOnClickListener(v -> {
            try {
                startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
            } catch (Exception e) {
                startActivity(new Intent(Settings.ACTION_SETTINGS));
            }
        });
        box.addView(permBtn);

        Button syncBtn = new Button(this);
        syncBtn.setText("Enviar notificaciones a Bitácora (" + pending + ")");
        syncBtn.setOnClickListener(v -> {
            NotificationStore.SyncBatch batch = NotificationStore.buildSyncPayload(this, 25);
            back("fin-notif=" + batch.encodedBase64Url);
        });
        box.addView(syncBtn);

        Button testBtn = new Button(this);
        testBtn.setText("Probar notificación de ejemplo (BNB)");
        testBtn.setOnClickListener(v -> {
            long now = System.currentTimeMillis();
            String sampleTitle = "BNB Móvil · Débito QR";
            String sampleBody = "Se realizó un débito de Bs 45,50 de tu cuenta ****4821. Glosa: Almuerzo prueba.";
            String sampleId = NotificationFilter.deterministicId("bo.com.bnb.movil", now, sampleTitle, sampleBody);
            NotificationStore.recordSeenApp(this, "bo.com.bnb.movil", "BNB Móvil", now);
            NotificationStore.appendIfNew(this, sampleId, "bo.com.bnb.movil", "BNB Móvil", sampleTitle, sampleBody, now);
            renderNotificationsSetupScreen();
        });
        box.addView(testBtn);

        CheckBox captureAll = new CheckBox(this);
        captureAll.setText("Capturar todas las apps (útil si tu banco usa un nombre poco común)");
        captureAll.setChecked(NotificationStore.isCaptureAll(this));
        captureAll.setOnCheckedChangeListener((btn, isChecked) -> NotificationStore.setCaptureAll(this, isChecked));
        box.addView(captureAll);

        JSONArray seen = NotificationStore.getSeenApps(this);
        if (seen.length() > 0) {
            TextView appsTitle = new TextView(this);
            appsTitle.setPadding(0, 16, 0, 4);
            appsTitle.setText("Apps detectadas (marca tus bancos para forzar captura):");
            box.addView(appsTitle);

            Set<String> allowed = NotificationStore.getAllowedPackages(this);
            List<JSONObject> sorted = new ArrayList<>();
            for (int i = 0; i < seen.length(); i++) {
                JSONObject o = seen.optJSONObject(i);
                if (o != null) sorted.add(o);
            }
            Collections.sort(sorted, (a, b) -> Long.compare(b.optLong("lastAt"), a.optLong("lastAt")));
            int maxShow = Math.min(25, sorted.size());
            for (int i = 0; i < maxShow; i++) {
                JSONObject o = sorted.get(i);
                String pkg = o.optString("pkg");
                String app = o.optString("app", pkg);
                int count = o.optInt("count", 1);
                CheckBox cb = new CheckBox(this);
                cb.setText(app + " (" + pkg + ") · " + count);
                cb.setChecked(allowed.contains(pkg));
                cb.setOnCheckedChangeListener((btn, checked) -> NotificationStore.setPackageAllowed(this, pkg, checked));
                box.addView(cb);
            }
        }
    }

    private void activate() {
        boolean isBatch = batchItemsParam != null && !batchItemsParam.trim().isEmpty();
        if (handled || (!isBatch && (!TimerRequest.validId(id) || seconds < 0 || seconds > 86400))) return;
        if (isBatch || seconds > 0) {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                message.setText("Permite notificaciones para poder ver y gestionar las alarmas.");
                if (!askedNotifications) { askedNotifications = true; requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 20); }
                return;
            }
            if (Build.VERSION.SDK_INT >= 24 && !getSystemService(NotificationManager.class).areNotificationsEnabled()) {
                message.setText("Activa las notificaciones de Bitácora en Ajustes.");
                if (!askedNotifications) { askedNotifications = true; startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())); }
                return;
            }
            if (Build.VERSION.SDK_INT >= 31 && !getSystemService(AlarmManager.class).canScheduleExactAlarms()) {
                message.setText("Permite alarmas exactas para activar el temporizador.");
                if (!askedExact) { askedExact = true; startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName()))); }
                return;
            }
        }
        try {
            NativeAlarms.channel(this);
            if (isBatch) {
                byte[] decoded = android.util.Base64.decode(batchItemsParam, android.util.Base64.URL_SAFE | android.util.Base64.NO_WRAP | android.util.Base64.NO_PADDING);
                JSONArray items = new JSONArray(new String(decoded, java.nio.charset.StandardCharsets.UTF_8));
                JSONArray acks = new JSONArray();
                int count = Math.min(items.length(), 40);
                for (int idx = 0; idx < count; idx++) {
                    JSONObject item = items.optJSONObject(idx);
                    if (item == null) continue;
                    String itemId = item.optString("id", "");
                    int itemSeconds = item.optInt("seconds", -1);
                    String itemLabel = item.optString("label", "Alarma estricta");
                    if (itemLabel.length() > 120) itemLabel = itemLabel.substring(0, 120);
                    boolean itemStrict = item.optBoolean("strict", true);
                    if (!TimerRequest.validId(itemId) || itemSeconds < 1 || itemSeconds > 86400) continue;
                    JSONObject armed = NativeAlarms.arm(this, itemId, itemSeconds, itemLabel, itemStrict);
                    acks.put(new JSONObject()
                        .put("id", itemId)
                        .put("started", armed.getLong("start"))
                        .put("ends", armed.getLong("end"))
                        .put("strict", itemStrict));
                }
                String encoded = android.util.Base64.encodeToString(
                    acks.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8),
                    android.util.Base64.URL_SAFE | android.util.Base64.NO_WRAP | android.util.Base64.NO_PADDING
                );
                handled = true;
                back("alarm-batch-ack=" + encoded);
                return;
            }
            JSONObject v = NativeAlarms.arm(this, id, seconds, label, strict);
            if (cancelIdsParam != null && !cancelIdsParam.trim().isEmpty()) {
                for (String cid : cancelIdsParam.split(",")) {
                    String cleanCid = cid.trim();
                    if (TimerRequest.validId(cleanCid) && !cleanCid.equals(id)) {
                        try { NativeAlarms.cancel(this, cleanCid); } catch (RuntimeException ignored) {}
                    }
                }
            }
            handled = true;
            back("alarm-ack=" + id + "&started=" + v.getLong("start") + "&ends=" + v.getLong("end"));
        } catch (Exception e) {
            message.setText("No se activó: " + e.getMessage());
        }
    }

    @Override public void onResume() {
        super.onResume();
        if (isNotifSetupView) {
            renderNotificationsSetupScreen();
            return;
        }
        if (message != null && !handled) activate();
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == 20 && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) activate();
    }

    private void back(String hash) {
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://lienzosbolivia.github.io/Habitos/" + (hash.isEmpty() ? "" : "#" + hash))));
        finish();
    }
}
