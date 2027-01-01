package com.lienzosbolivia.bitacoratimer;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

/**
 * Notificación fija e interactiva (estilo respuesta directa de WhatsApp) para
 * registrar códigos de 2-3 letras justo después de realizar un pago.
 */
public final class QuickCodeNotification {
    public static final String CHANNEL_ID = "bitacora_quick_code";
    public static final int NOTIF_ID = 7200;
    public static final String REMOTE_INPUT_KEY = "quick_code_text";
    public static final String ACTION_REPLY = "com.lienzosbolivia.bitacoratimer.ACTION_QUICK_CODE_REPLY";

    private QuickCodeNotification() {}

    public static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Clasificación rápida de pagos",
                NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Barra fija silenciosa para escribir códigos de 2–3 letras tras pagar.");
        ch.setSound(null, null);
        ch.enableVibration(false);
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    public static void show(Context c, String statusLine) {
        if (!QuickCodeStore.isEnabled(c)) {
            cancel(c);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) {
            return;
        }

        ensureChannel(c);
        int pending = QuickCodeStore.pendingCount(c);
        String text = statusLine != null && !statusLine.isEmpty()
                ? statusLine
                : "Escribe 2–3 letras tras pagar (" + pending + " pend.)";

        Intent openIntent = new Intent(c, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse("bitacora-alarm://codes?op=setup"));
        PendingIntent openPi = PendingIntent.getActivity(
                c, 7200, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(c, CHANNEL_ID)
                : new Notification.Builder(c);
        builder.setSmallIcon(android.R.drawable.ic_menu_edit)
                .setContentTitle("Bitácora · Clasificar pago")
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_STATUS)
                .setContentIntent(openPi);

        if (Build.VERSION.SDK_INT < 26) {
            builder.setPriority(Notification.PRIORITY_LOW);
        }

        if (Build.VERSION.SDK_INT >= 24) {
            RemoteInput remoteInput = new RemoteInput.Builder(REMOTE_INPUT_KEY)
                    .setLabel("Código (2–3 letras, ej. AL o ASU)")
                    .build();
            Intent replyIntent = new Intent(c, QuickCodeReceiver.class).setAction(ACTION_REPLY);
            int replyFlags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent replyPi = PendingIntent.getBroadcast(c, 7201, replyIntent, replyFlags);
            Notification.Action replyAction = new Notification.Action.Builder(
                    android.R.drawable.ic_menu_send,
                    "Clasificar",
                    replyPi
            ).addRemoteInput(remoteInput).build();
            builder.addAction(replyAction);
        }

        Intent syncIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("bitacora-alarm://codes?op=sync"), c, MainActivity.class);
        PendingIntent syncPi = PendingIntent.getActivity(
                c, 7202, syncIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        builder.addAction(new Notification.Action.Builder(
                android.R.drawable.ic_menu_upload,
                "Enviar (" + pending + ")",
                syncPi
        ).build());

        nm.notify(NOTIF_ID, builder.build());
    }

    public static void refresh(Context c) {
        show(c, null);
    }

    public static void cancel(Context c) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(NOTIF_ID);
    }
}
