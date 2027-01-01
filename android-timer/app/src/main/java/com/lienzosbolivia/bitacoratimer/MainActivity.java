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
        strict = false;
        cancelIdsParam = null;
        batchItemsParam = null;
        id = null;
        seconds = -1;

        Uri u = i == null ? null : i.getData();
        String host = u == null ? null : u.getHost();
        String scheme = u == null ? null : u.getScheme();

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
        if (u != null && "bitacora-alarm".equals(scheme) && "codes".equals(host)) {
            if ("sync".equals(op)) {
                String ackParam = u.getQueryParameter("ack");
                if (ackParam != null && !ackParam.trim().isEmpty()) {
                    QuickCodeStore.acknowledgeIds(this, Arrays.asList(ackParam.split(",")));
                }
                QuickCodeNotification.refresh(this);
                handled = true;
                back("fin-codes=" + QuickCodeStore.buildSyncPayload(this, 60));
                return;
            }
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                askedNotifications = true;
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 20);
            } else {
                QuickCodeStore.setEnabled(this, true);
                QuickCodeNotification.refresh(this);
            }
        }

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
        } else if (!TimerRequest.validId(id) || seconds < 0 || seconds > 86400 || "status".equals(op) || "setup".equals(op)) {
            handled = true;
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
            addQuickCodeSection(box);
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

    private void addQuickCodeSection(LinearLayout box) {
        QuickCodeNotification.refresh(this);
        TextView heading = new TextView(this);
        heading.setText("Etiqueta rápida de pagos (Finanzas)");
        heading.setTextSize(17);
        heading.setPadding(0, 36, 0, 8);
        box.addView(heading);

        boolean enabled = QuickCodeStore.isEnabled(this);
        List<JSONObject> pending = QuickCodeStore.pending(this);
        TextView status = new TextView(this);
        status.setText((enabled ? "Barra fija: activa" : "Barra fija: oculta") + " · " + pending.size() + " código(s) pendiente(s)");
        box.addView(status);

        Button showBtn = new Button(this);
        showBtn.setText("Activar / mostrar barra fija");
        showBtn.setOnClickListener(v -> {
            QuickCodeStore.setEnabled(this, true);
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 20);
                return;
            }
            if (Build.VERSION.SDK_INT >= 24 && !getSystemService(NotificationManager.class).areNotificationsEnabled()) {
                startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                return;
            }
            QuickCodeNotification.refresh(this);
            status.setText("Barra fija: activa · " + QuickCodeStore.pendingCount(this) + " código(s) pendiente(s)");
        });
        box.addView(showBtn);

        Button hideBtn = new Button(this);
        hideBtn.setText("Ocultar barra fija");
        hideBtn.setOnClickListener(v -> {
            QuickCodeStore.setEnabled(this, false);
            QuickCodeNotification.cancel(this);
            status.setText("Barra fija: oculta · " + QuickCodeStore.pendingCount(this) + " código(s) pendiente(s)");
        });
        box.addView(hideBtn);

        Button sendBtn = new Button(this);
        sendBtn.setText("Enviar códigos a Bitácora (" + pending.size() + ")");
        sendBtn.setOnClickListener(v -> back("fin-codes=" + QuickCodeStore.buildSyncPayload(this, 60)));
        box.addView(sendBtn);

        int start = Math.max(0, pending.size() - 5);
        java.text.SimpleDateFormat fmt = new java.text.SimpleDateFormat("dd/MM HH:mm", Locale.getDefault());
        for (int idx = pending.size() - 1; idx >= start; idx--) {
            JSONObject qc = pending.get(idx);
            TextView row = new TextView(this);
            row.setText("• " + qc.optString("code") + " · " + fmt.format(new Date(qc.optLong("at"))));
            box.addView(row);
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
            QuickCodeNotification.refresh(this);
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
        if (message != null && !handled) activate();
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == 20 && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            QuickCodeNotification.refresh(this);
            activate();
        }
    }

    private void back(String hash) {
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://lienzosbolivia.github.io/Habitos/" + (hash.isEmpty() ? "" : "#" + hash))));
        finish();
    }
}
